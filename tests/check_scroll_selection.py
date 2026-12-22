"""A copied selection must survive live polling without delaying new turns."""
import os
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from teamcomms.ui import scroll


def check():
    def respond(route):
        path = urlsplit(route.request.url).path
        if path == '/scroll':
            route.fulfill(content_type='text/html', body=scroll.page(
                feed='/feed', assets='/assets', title='Scroll',
                head_html='<meta name="scroll-compose" data-csrf="test"><meta name="scroll-board">'))
        elif path.startswith('/assets/'):
            route.fulfill(path=scroll.ROOT / path.lstrip('/'))
        elif path == '/feed':
            poll = route.request.method == 'POST'
            text = 'New reply' if poll else 'Copied text'
            turn = dict(id='b' if poll else 'a', time=2 if poll else 1, modified=1,
                        session='example', role='assistant', phase='final', speaker='Observer',
                        text=text, html=f'<p>{text}</p>', tags=['Planning'])
            data = dict(turns=[turn], sessions={'example': {'name': 'Example'},
                                               '_myboard': {'name': 'My board', 'kind': 'board'}},
                        before=False, after=False)
            if poll:
                data['sync'] = dict(drop=[], tags={})
            route.fulfill(json=data)
        else:
            route.abort()

    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.environ.get('CHROMIUM'))
        page = browser.new_page(timezone_id='UTC')
        page.context.grant_permissions(['clipboard-read', 'clipboard-write'])
        page.set_default_timeout(2500)
        page.route('**/*', respond)
        page.on('pageerror', lambda error: print(error))
        page.clock.install()
        page.goto('https://scroll.test/scroll')
        page.locator('#turn-a .text').evaluate('el => getSelection().selectAllChildren(el)')
        page.clock.fast_forward(5100)
        expect(page.locator('#turn-b')).to_contain_text('New reply', timeout=2000)
        assert page.evaluate('getSelection().toString().trim()') == 'Copied text'
        page.evaluate('getSelection().removeAllRanges()')
        expect(page.locator('#turns article')).to_have_count(2)
        page.locator('#turn-b .board-action').click()
        first = page.locator('#board-menu button').first
        expect(first).to_have_text('To clipboard')
        first.click()
        expect(page.locator('#board-result')).to_have_text('Copied to clipboard')
        assert page.evaluate('navigator.clipboard.readText()') == (
            '**Observer** · Example · 1 Jan 1970 00:00 · Tags: Planning\n\nNew reply')
        page.locator('#turn-b .copy_text').click()
        expect(page.locator('#turn-b .copy_text')).to_have_text('Copied')
        assert page.evaluate('navigator.clipboard.readText()') == 'New reply'
        browser.close()


if __name__ == '__main__':
    check()
