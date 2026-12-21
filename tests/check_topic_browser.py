"""Exercise the personal topic plot against a synthetic feed."""
import os
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright
from teamcomms.ui import scroll


def check():
    items = [dict(id='1', name='Zenith', latest=900, parent=None, count=3),
             dict(id='2', name='Alpha', latest=200, parent=None, count=2)]
    artifacts = [dict(title='Test chart', url='https://example.org/chart', turn='a', stamp=700)]
    writes = []

    def respond(route):
        path = urlsplit(route.request.url).path
        if path == '/scroll':
            route.fulfill(content_type='text/html', body=scroll.page(
                feed='/feed', assets='/assets', title='Test',
                head_html='<meta name="scroll-topics" content="/topics" data-csrf="test">'
                          '<script defer src="/assets/topics.js"></script>'))
        elif path.startswith('/assets/'):
            route.fulfill(path=scroll.ROOT / 'assets' / Path(path).name)
        elif path == '/feed':
            timeline = dict(start=100, end=1000, lanes={}, artifacts=artifacts)
            route.fulfill(json=dict(turns=[], sessions={}, before=False, after=False,
                                    topics=dict(items=items, timeline=timeline)))
        elif path == '/topics':
            request = route.request
            body = request.post_data_json
            assert request.headers['x-csrftoken'] == 'test'
            assert body['id'] == '2' and body['expected_parent'] == items[1]['parent']
            writes.append(body['action'])
            if body['action'] == 'parent':
                items[1]['parent'] = body['parent']
            else:
                assert body['action'] == 'discard' and body['confirmed'] and body['expected_parent'] == '1'
                items.pop()
            route.fulfill(json={'id': '1'})
        else:
            route.abort()

    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.environ.get('CHROMIUM'))
        page = browser.new_page()
        page.set_default_timeout(4000)
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.route('**/*', respond)
        page.goto('https://scroll.test/scroll')
        page.get_by_text('Browse topics', exact=True).click()
        names = page.locator('.lane-name [data-topic]')
        expect(names).to_have_text(['Zenith', 'Alpha'])
        page.get_by_role('button', name='Sort topics alphabetically').click()
        expect(names).to_have_text(['Alpha', 'Zenith'])
        page.get_by_role('button', name='Most recent topics first').click()
        expect(names).to_have_text(['Zenith', 'Alpha'])
        expect(page.locator('.artifact-marker')).to_have_count(1)
        child, parent = page.locator('[data-topic="2"]'), page.locator('[data-topic="1"]')
        child.drag_to(parent)
        expect(page.locator('.subtopic [data-topic]')).to_have_text('Alpha')
        page.get_by_text('Undo move', exact=True).click()
        expect(page.locator('.subtopic')).to_have_count(0)
        child.drag_to(parent)
        expect(page.locator('.subtopic [data-topic]')).to_have_text('Alpha')
        remove = page.get_by_role('button', name='Delete topic Alpha')
        page.once('dialog', lambda d: d.dismiss())
        remove.click()
        assert writes == ['parent'] * 3
        page.once('dialog', lambda d: d.accept())
        remove.click()
        expect(names).to_have_text(['Zenith'])
        assert writes[-1] == 'discard' and not errors, errors
        browser.close()


if __name__ == '__main__':
    check()
