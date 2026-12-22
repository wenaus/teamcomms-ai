"""Exercise the common dialog browser on synthetic turns without a live service."""
import os
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
from starlette.datastructures import QueryParams
from playwright.sync_api import expect, sync_playwright
from teamcomms.ui import scroll


def check():
    turns = [dict(id=str(i), text=t, href=f'/entry/{i}/', time=1700000100 + i*90,
                  phase='commentary' if i in (1, 2) else 'message',
                  speaker='Observer' if i % 2 else 'Researcher',
                  role='assistant' if i % 2 or i == 2 else 'human',
                  session='analysis' if i < 5 else 'ops') for i, t in enumerate([
        'How do the two samples compare? <script>throw 1</script>',
        'Yes. The total event counts agree. The question is whether they cover the same range.',
        'Checking the sample definitions.',
        'The **input momenta** differ. [Sample list](https://example.org/data)\nSee also the `**selection**` notes.',
        'Use the overlap for the comparison.\nKeep the original definition alongside the plot.',
        'The reconstruction task completed. [Scroll](https://scroll.test/scroll)'])]
    turns[3]['scroll_links'] = {'https://example.org/data': 'Sample momenta'}

    board = []
    def respond(route):
        url = urlsplit(route.request.url)
        if url.path == '/scroll':
            route.fulfill(content_type='text/html', body=scroll.page(
                feed='/feed', assets='/assets', home='/', title='TeamComms',
                head_html="""<meta name="scroll-board" content="/board" data-csrf="test" data-team="https://tc.test/board">
                <link rel="stylesheet" href="/assets/vendor/codemirror/5.65.18/codemirror.min.css">
                <link rel="stylesheet" href="/assets/board-editor.css">
                <script defer src="/assets/vendor/codemirror/5.65.18/codemirror.min.js"></script>
                <script defer src="/assets/vendor/codemirror/5.65.18/mode/markdown/markdown.min.js"></script>
                <script defer src="/assets/vendor/turndown-7.2.0.js"></script>
                <script defer src="/assets/editor.js"></script>
                <script defer src="/assets/board-comments.js"></script>
                <script defer src="/assets/board-labels.js"></script>
                <script defer src="/assets/board-history.js"></script>
                <script defer src="/assets/board-editor.js"></script>"""))
        elif url.path == '/board':
            body = route.request.post_data_json
            assert route.request.headers['x-csrftoken'] == 'test'
            if body.get('action') == 'label_choices':
                return route.fulfill(json={'topics':['Calibration'], 'tags':['Design']})
            if body.get('action') == 'comments':
                return route.fulfill(json={'count':0, 'items':[], 'more':False})
            if body.get('action') == 'history':
                return route.fulfill(json={'latest':2, 'revisions':[
                    dict(number=n, author='Observer', timestamp='2026-12-21T19:00:00Z') for n in [2,1]]})
            if body.get('action') == 'compare':
                return route.fulfill(json=dict(title='', content='Old item', changes=[['replace',0,1,0,1]]))
            if body.get('action') == 'delete':
                assert body['confirmed'] and body['id'] == 'note' and body['revision'] == 1700000100
                board.clear()
                return route.fulfill(json={'deleted': True})
            board.append(dict(id='note', canDelete=True, revision=1700000100, boardVersion=2, href='/entry/note/', time=turns[-1]['time']+1, session='_myboard', role='note',
                              speaker='Me', text=body['text'], origin=body.get('origin')))
            route.fulfill(json={'id':'note'})
        elif url.path.startswith('/assets/'):
            route.fulfill(path=scroll.ROOT / url.path.lstrip('/'))
        elif url.path == '/feed':
            args = parse_qs(url.query)
            values = [r for r in turns+board if r['session'] in args.get('session', ['ops','analysis','_teamcomms'])
                      and args.get('q',[''])[0] in r['text']]
            if 'turn' in args:
                at = next(i for i, r in enumerate(values) if r['id'] == args['turn'][0])
                start, end = max(0, at-30), at+31
            elif 'after' in args:
                start = next(i for i, r in enumerate(values) if r['id'] == args['after'][0]) + 1
                end = start+60
            else:
                end = next((i for i, r in enumerate(values) if r['id'] == args.get('before',[None])[0]), len(values))
                start = max(0, end-60)
            sessions = {s:{'name':s, 'latest':max(t['time'] for t in turns if t['session'] == s)}
                        for s in ['analysis','ops']}
            sessions['ops']['kind'] = 'agent'
            sessions['_myboard'] = dict(name='My board', kind='board', latest=0, count=len(board), lastEntry=board[0]['time'] if board else 0)
            sessions['_tcboard'] = dict(name='TC board', kind='board', latest=0, count=sum(r['session']=='_tcboard' for r in board))
            if turns[-1]['session'] == '_teamcomms':
                sessions['_teamcomms'] = dict(name='TeamComms', kind='teamcomms', latest=turns[-1]['time'],
                    people=[dict(name='Operator', online=0, turn='tc', latest=turns[-1]['time']),
                            dict(name='Reader', online=2, latest=turns[-1]['time'])])
            rendered = scroll.render_turns([dict(t) for t in values[start:end]], QueryParams(url.query))
            route.fulfill(json={'turns':rendered, 'sessions':sessions,
                                'promptTargets':[dict(name='analysis', native_id='a', state='unresponsive')],
                                'before':start > 0, 'after':end < len(values)})
        else:
            route.abort()

    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.environ.get('CHROMIUM'))
        page = browser.new_page(viewport={'width': 520, 'height': 770})
        page.context.grant_permissions(['clipboard-write', 'clipboard-read'])
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.route('**/*', respond)
        page.goto('https://scroll.test/scroll')
        expect(page.locator('article')).to_have_count(6)
        expect(page.locator('#count')).to_have_text('6 turns')
        unavailable = page.locator('#sessions button[data-state=unresponsive]')
        expect(unavailable).to_contain_text('analysis')
        expect(unavailable).to_be_enabled()
        expect(page.locator('#days')).to_have_value('1')
        for width in (1280, 420, 520):
            page.set_viewport_size({'width':width, 'height':770})
            selectors = ['h1', '#back', '#forward', '#q', '#collapse', '#copy-all']
            if width == 1280:
                selectors.extend(['#live', '#count'])
            boxes = [page.locator(s).bounding_box() for s in selectors]
            centers = [b['y'] + b['height']/2 for b in boxes]
            assert max(centers) - min(centers) < 2, boxes
            assert all(a['x'] < b['x'] for a,b in zip(boxes, boxes[1:])), boxes
            assert boxes[3]['width'] < 240 and boxes[-1]['x'] + boxes[-1]['width'] <= width, boxes
            assert page.locator('.actions > :last-child').get_attribute('id') == 'count'
        def copy_all():
            page.click('#copy-all')
            return page.evaluate('navigator.clipboard.readText()')
        copied = copy_all()
        assert copied.startswith('**Researcher** · analysis · ')
        assert turns[2]['text'] not in copied and turns[3]['text'] in copied
        assert copied.endswith(turns[5]['text'])
        page.click('#collapse')
        expect(page.locator('#collapse')).to_have_text('Collapse all')
        expect(page.locator('article.expanded')).to_have_count(6)
        assert 'open=all' in page.url
        page.click('#turn-0 .text')
        page.reload()
        expect(page.locator('article.expanded')).to_have_count(5)
        expect(page.locator('#turn-0 .preview')).to_be_visible()
        page.click('#collapse')
        expect(page.locator('#collapse')).to_have_text('Expand all')
        expect(page.locator('article.expanded')).to_have_count(0)
        expect(page.locator('#sessions button').nth(1)).to_contain_text('ops')
        expect(page.locator('#sessions .agent')).to_contain_text('ops')
        agent = page.locator('#sessions .agent')
        expect(agent).to_have_css('color', 'rgb(212, 198, 236)')
        expect(agent).to_have_css('background-color', 'rgb(41, 45, 50)')
        expect(page.locator('#sessions time').first).to_contain_text('ago')
        stamp = page.locator('#turn-3 .meta time').inner_text()
        assert ',' not in stamp and ' (' in stamp and stamp.endswith(' ago)'), stamp
        page.click('#turn-3 .copy_link')
        assert page.evaluate('navigator.clipboard.readText()') == 'https://scroll.test/entry/3/'
        page.click('#turn-3 .copy_text')
        assert page.evaluate('navigator.clipboard.readText()') == turns[3]['text']
        page.click('#turn-3 .copy_scrollpoint')
        expect(page.locator('#turn-3 .copy_scrollpoint')).to_have_text('Copied')
        assert 'turn=3' in page.evaluate('navigator.clipboard.readText()')
        assert not page.locator('#turn-3.expanded').count()
        expect(page.locator('details summary')).to_contain_text('1 filtered turn')
        expect(page.locator('#turn-1')).to_be_visible()
        expect(page.locator('#turn-1 .meta')).not_to_contain_text('progress')
        expect(page.locator('#turn-2')).to_be_hidden()
        page.click('#distilled')
        expect(page.locator('#distilled')).to_have_attribute('aria-pressed','false')
        expect(page.locator('#links a')).to_have_count(2)
        expect(page.locator('#turn-2')).to_be_visible()
        page.click('#distilled')
        expect(page.locator('#distilled')).to_have_attribute('aria-pressed','true')
        page.click('summary')
        expect(page.locator('#turn-2')).to_be_visible()
        expect(page.locator('#turn-3 .preview strong')).to_have_text('input momenta')
        expect(page.locator('#turn-3 .preview a')).to_have_text('Sample list')
        assert '](' not in page.locator('#turn-3 .preview').inner_text()
        page.context.route('https://example.org/**', lambda r: r.fulfill(body='Target'))
        with page.expect_popup() as popup:
            page.click('#turn-3 .preview a')
        expect(popup.value).to_have_url('https://example.org/data')
        popup.value.close()
        expect(page.locator('#turn-3 .preview')).to_be_visible()
        page.click('#turn-3 .preview strong')
        expect(page.locator('#turn-3.expanded .text code')).to_have_text('**selection**')
        expect(page.locator('#turn-3.expanded .text a')).to_have_text('Sample list')
        expect(page.locator('#turn-3 .text a')).to_have_attribute('href','https://example.org/data')
        expect(page.locator('#links a')).to_have_text('Sample momenta')
        assert 'Observer · analysis' in page.locator('#links a').get_attribute('title')
        page.locator('#sessions button').filter(has_text='analysis').click()
        expect(page.locator('article')).to_have_count(5)
        expect(page.locator('#sessions button').nth(1)).to_contain_text('ops')
        active = page.locator('#sessions button[aria-pressed=true]')
        page.locator('#sessions button').filter(has_text='ops').click()
        expect(page.locator('article')).to_have_count(1)
        expect(active).to_contain_text('ops')
        assert parse_qs(urlsplit(page.url).query)['session'] == ['ops']
        active.click()
        expect(active).to_contain_text('ops')
        history_list = page.locator('#history-list')
        page.click('#back', delay=500)
        expect(history_list).to_be_visible()
        expect(active).to_contain_text('ops')
        expect(history_list.locator('button')).to_have_text(['analysis · Live', 'All · Live'])
        history_list.locator('button').last.click()
        expect(active).to_have_text('All')
        page.reload()
        expect(active).to_have_text('All')
        page.click('#forward', delay=500)
        expect(history_list.locator('button')).to_have_text(['analysis · Live', 'ops · Live'])
        history_list.locator('button').last.click()
        expect(active).to_contain_text('ops')
        page.click('#back')
        expect(active).to_contain_text('analysis')
        page.locator('#sessions button').first.click()
        expect(active).to_have_text('All')
        expect(page.locator('article')).to_have_count(6)
        assert 'session' not in parse_qs(urlsplit(page.url).query)
        ops = page.locator('#sessions button').filter(has_text='ops')
        ops.dblclick(delay=60)
        expect(page.locator('#sessions .pinned')).to_contain_text('ops')
        page.locator('#sessions button').filter(has_text='analysis').click()
        expect(page.locator('article')).to_have_count(6)
        assert parse_qs(urlsplit(page.url).query) == {'pin':['ops'], 'session':['analysis']}
        page.reload()
        expect(active).to_have_count(2)
        expect(page.locator('#sessions .pinned')).to_contain_text('ops')
        ops.click()
        expect(active).to_contain_text('analysis')
        assert 'pin' not in parse_qs(urlsplit(page.url).query)
        ops.dblclick()
        expect(page.locator('#sessions .pinned')).to_contain_text('ops')
        page.locator('#sessions button').first.click()
        expect(active).to_have_text('All')
        expect(page.locator('#sessions .pinned')).to_have_count(0)
        expect(page.locator('#scope')).to_be_hidden()
        page.locator('#sessions button').filter(has_text='analysis').click()
        expect(page.locator('article')).to_have_count(5)
        expect(page.locator('#search-selected')).to_have_text('analysis')
        expect(page.locator('#scope span')).to_have_text(['in', 'or'])
        expect(page.locator('#days-back')).to_have_text('back')
        expect(page.locator('#days-label')).to_have_text('day')
        expect(page.locator('#q')).to_have_attribute('placeholder', 'Search in dialog')
        expect(page.locator('#search-window button[type=submit] + #clear')).to_be_visible()
        expect(page.locator('#search-selected')).to_have_attribute('aria-pressed', 'true')
        page.fill('#q', 'reconstruction')
        page.click('#search-any')
        expect(page.locator('#q')).to_have_value('reconstruction')
        page.click('#search-window button[type=submit]')
        expect(page.locator('#turn-5')).to_be_visible()
        assert 'scope=any' in page.url
        page.reload()
        expect(page.locator('#search-any')).to_have_attribute('aria-pressed', 'true')
        page.get_by_text('Go here', exact=True).click()
        expect(page.locator('#turn-5.expanded')).to_be_visible()
        expect(active).to_contain_text('ops')
        page.click('#resume')
        expect(page.locator('#turn-5')).to_be_visible()
        expect(active).to_contain_text('analysis')
        page.click('#search-selected')
        expect(page.locator('#count')).to_have_text('0 matches')
        page.click('#search-any')
        page.get_by_text('Go here', exact=True).click()
        expect(page.locator('#turn-5.expanded')).to_be_visible()
        page.reload()
        page.click('#clear')
        expect(active).to_contain_text('analysis')
        expect(page.locator('article')).to_have_count(5)
        page.fill('#q', 'momenta')
        page.press('#q','Enter')
        expect(page.locator('article')).to_have_count(1)
        assert parse_qs(urlsplit(page.url).query)['days'] == ['1']
        expect(page.locator('strong mark')).to_have_text('momenta')
        assert copy_all().split('\n\n', 1)[1] == turns[3]['text']
        expect(page.locator('#live-label')).to_contain_text('ago')
        page.get_by_text('Go here', exact=True).click()
        expect(page.locator('#turn-3.expanded')).to_be_visible()
        page.click('#resume')
        expect(page.locator('article')).to_have_count(1)
        page.fill('#days', '7')
        page.fill('#q', 'the')
        with page.expect_request(lambda r: '/feed?' in r.url and 'days=7' in r.url):
            page.press('#q','Enter')
        expect(page.locator('#turn-4')).to_have_attribute('aria-current', 'true')
        page.click('#previous-match')
        expect(page.locator('#turn-3')).to_have_attribute('aria-current', 'true')
        page.click('#next-match')
        expect(page.locator('#turn-4')).to_have_attribute('aria-current', 'true')
        page.reload()
        expect(page.locator('#days')).to_have_value('7')
        expect(page.locator('#days-label')).to_have_text('days')
        expect(page.locator('#turn-4')).to_have_attribute('aria-current', 'true')
        page.click('#live')
        expect(page.locator('article')).to_have_count(5)
        turns.append(dict(turns[0],id='6',time=turns[-1]['time']+10,text='More data'))
        page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
        expect(page.locator('#turn-6')).to_be_visible()
        expect(page.locator('#turn-4 .meta')).to_contain_text('2 turns')
        expect(page.locator('#turn-4 .text')).to_contain_text('alongside the plot. · More data')
        expect(page.locator('#sessions button').nth(1)).to_contain_text('analysis')
        turns.extend(dict(turns[1], id=str(i), time=turns[-1]['time']+1) for i in range(7,181))
        page.goto('https://scroll.test/scroll?turn=90')
        expect(page.locator('#turn-90.expanded')).to_be_visible()
        expect(page.locator('article')).to_have_count(61)
        y = page.evaluate('''() => {
            document.querySelector('main').scrollTop = 0;
            return document.querySelector('#turn-60').getBoundingClientRect().top;
        }''')
        expect(page.locator('#turn-0')).to_be_attached()
        assert abs(page.locator('#turn-60').bounding_box()['y'] - y) < 2
        page.locator('main').evaluate('el => el.scrollTop = el.scrollHeight - el.clientHeight - 100')
        expect(page.locator('#turn-180')).to_be_attached()
        expect(page.locator('article')).to_have_count(181)
        expect(page.locator('#turn-90.expanded')).to_be_attached()
        main = page.locator('main')
        distance = 'el => el.scrollHeight - el.clientHeight - el.scrollTop'
        main.evaluate('el => el.scrollTop = el.scrollHeight - el.clientHeight - 12')
        pos = main.evaluate('el => el.scrollTop')
        turns.append(dict(turns[-1], id='181', time=turns[-1]['time']+1))
        page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
        expect(page.locator('#turn-181')).to_be_attached()
        expect(page.locator('#live-label')).to_contain_text('ago')
        expect(page.locator('#pending')).to_have_text('+1')
        assert abs(main.evaluate('el => el.scrollTop') - pos) < 2
        assert main.evaluate(distance) > 12
        main.evaluate('el => el.scrollTop = el.scrollHeight')
        expect(page.locator('#live')).to_have_attribute('aria-pressed', 'true')
        expect(page.locator('#live')).to_have_text('Live')
        turns.append(dict(turns[-1], id='182', time=turns[-1]['time']+1))
        page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
        expect(page.locator('#turn-182')).to_be_attached()
        assert main.evaluate(distance) <= 1
        page.click('#distilled')
        page.locator('#turn-90').evaluate("el => el.scrollIntoView({block:'start'})")
        main.evaluate('el => el.scrollTop += 13')
        page.wait_for_function("""() => {
            const p = new URLSearchParams(location.search);
            return p.get('at') === '90' && Math.abs(Number(p.get('offset')) - 13) <= 1;
        }""")
        saved = page.url
        def check_reading_place():
            expect(page.locator('#turn-90.expanded')).to_be_attached()
            expect(page.locator('#sessions')).to_be_visible()
            expect(page.locator('#distilled')).to_have_attribute('aria-pressed', 'false')
            assert abs(main.bounding_box()['y'] - page.locator('#turn-90').bounding_box()['y'] - 13) < 2
        page.click('#live')
        expect(page.locator('#turn-182')).to_be_attached()
        expect(page.locator('#turn-90')).to_have_count(0)
        page.click('#back')
        check_reading_place()
        page.click('#forward')
        expect(page.locator('#turn-182')).to_be_attached()
        page.goto(saved)
        check_reading_place()
        turns.append(dict(turns[-1], id='extra1', time=turns[-1]['time']+1))
        page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
        expect(page.locator('#pending')).to_have_text('+1')
        turns.append(dict(turns[-1], id='extra2', time=turns[-1]['time']+1))
        page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
        expect(page.locator('#pending')).to_have_text('+2')
        check_reading_place()
        expect(page.locator('#turn-extra2')).to_have_count(0)
        page.click('#pending')
        expect(page.locator('#turn-extra2')).to_be_attached()
        expect(page.locator('#live')).to_have_text('Live')
        turns.extend([
            dict(turns[0], id='183', time=2000000000, text='First.'),
            dict(turns[2], id='184', time=2000000001),
            dict(turns[2], id='185', time=2000000002, role='peer', ai_peer=True, phase=None),
            dict(turns[0], id='186', time=2000000003, text='Second.'),
            dict(turns[0], id='187', time=2000000304, text='Later.'),
        ])
        page.goto('https://scroll.test/scroll?session=analysis')
        expect(page.locator('#turn-183 .text')).to_have_text('First. · Second.')
        expect(page.locator('#turn-183 .filtered')).to_have_text('▸ 2 filtered turns')
        expect(page.locator('article#turn-187')).to_be_attached()
        page.click('#turn-183 .copy_text')
        assert page.evaluate('navigator.clipboard.readText()') == 'First. · Second.'
        assert 'First. · Second.' in copy_all()
        page.click('#turn-183 .filtered')
        expect(page.locator('article#turn-185')).to_be_visible()
        assert turns[2]['text'] in copy_all()
        page.click('#turn-183 .filtered')
        expect(page.locator('article#turn-185')).to_have_count(0)
        page.goto('https://scroll.test/scroll?turn=185')
        expect(page.locator('#turn-185.expanded')).to_be_visible()
        # History created before named stops was deployed carries only URLs.
        page.goto('https://scroll.test/scroll?session=ops')
        expect(page.locator('#turn-5')).to_be_attached()
        page.evaluate("""() => {
            history.pushState({scrollStep:1}, '', '?session=ops&scope=any&q=momenta&days=7');
            history.pushState({scrollStep:2}, '', '?session=analysis&q=sample');
            history.pushState({scrollStep:3}, '', '?session=analysis');
        }""")
        page.reload()
        page.click('#back', delay=500)
        expect(history_list.locator('button')).to_have_text([
            'analysis · “sample” · 1d', 'Any · “momenta” · 7d', 'ops · Live'])

        # Browsers without the Navigation API can still retain new labels on reload.
        page.add_init_script("Object.defineProperty(window, 'navigation', {value:undefined})")
        page.goto('https://scroll.test/scroll?session=ops')
        expect(page.locator('#turn-5')).to_be_attached()
        page.locator('#sessions button').first.click()
        expect(active).to_have_text('All')
        page.reload()
        page.click('#back', delay=500)
        expect(history_list.locator('button')).to_have_text(['ops · Live'])
        turns.append(dict(turns[1], id='tc', session='_teamcomms', role='peer', ai_peer=True,
                          speaker='Operator', audience='Recipient', topic='Tracking', text='Calibration news',
                          source='TeamComms', time=turns[-1]['time']+1))
        page.goto('https://scroll.test/scroll')
        expect(page.locator('#turn-tc')).to_be_hidden()
        team = page.get_by_role('button', name='All TeamComms')
        expect(team).to_be_visible()
        expect(page.locator('#sessions')).not_to_contain_text('TeamComms')
        expect(page.locator('#team-stream time')).to_be_visible()
        expect(page.locator('#people-label')).to_have_text('Active this week')
        expect(page.locator('#people span.online')).to_have_text('Reader · 2')
        expect(page.locator('#people button time')).to_be_visible()
        page.locator('#sessions button').filter(has_text='ops').click()
        expect(page.locator('#turn-tc')).to_have_count(0)
        expect(page.locator('#people button')).to_be_visible()
        page.click('#people button')
        expect(page.locator('#turn-tc.expanded')).to_be_visible()
        page.click('#back')
        expect(active).to_contain_text('ops')
        team.dblclick()
        expect(page.locator('#team-stream .pinned')).to_be_visible()
        expect(page.locator('#turn-tc')).to_be_visible()
        expect(page.locator('#turn-tc .meta')).to_contain_text('→ Recipient')
        expect(page.locator('#turn-tc .meta')).to_contain_text('TeamComms · Tracking')
        expect(page.locator('#people button')).to_contain_text('Operator')
        expect(page.locator('#people button')).not_to_contain_text('via AI')
        expect(page.locator('#people time')).to_be_visible()
        assert page.locator('#turn-tc .meta time').evaluate("""el =>
            ['::before','::after'].every(p => getComputedStyle(el,p).content.includes('·'))""")
        page.locator('#sessions button').filter(has_text='ops').click()
        expect(page.locator('#turn-5')).to_be_visible()
        expect(page.locator('#turn-tc')).to_be_visible()
        assert 'Calibration news' in copy_all()
        page.click('#people button')
        expect(page.locator('#turn-tc.expanded')).to_be_visible()
        assert 'turn=tc' in page.url
        assert page.locator('#session-row').evaluate(
            'el => getComputedStyle(el).paddingBlock') == '4px'
        action = page.locator('#turn-tc .board-action')
        expect(page.locator('#turn-tc .meta > button').nth(1)).to_have_text('☰')
        action.click()
        expect(page.locator('#board-menu button')).to_have_text(['To clipboard', 'To My board', 'To TC board'])
        action.click()
        expect(page.locator('#board-menu')).to_be_hidden()
        action.click()
        page.keyboard.press('Escape')
        expect(page.locator('#board-menu')).to_be_hidden()
        expect(action).not_to_be_focused()
        action.click()
        page.get_by_role('button', name='To TC board', exact=True).click()
        expect(page.locator('#board-text')).to_have_value('Calibration news')
        page.click('#board-cancel')
        assert not board
        action.click()
        page.get_by_role('button', name='To My board', exact=True).click()
        expect(page.locator('#turn-tc .board-link')).to_have_text('In My board')
        expect(page.locator('#board-result')).to_be_visible()
        assert page.locator('#board-result').evaluate('''el => {
            const rect = el.getBoundingClientRect();
            return Math.abs(rect.top + rect.height/2 - document.querySelector('main').getBoundingClientRect().top) < 1 &&
                Math.abs(rect.left + rect.width/2 - innerWidth/2) < 1;
        }''')
        page.locator('#turn-tc .board-link').click()
        expect(page.locator('#turn-note')).to_contain_text('Calibration news')
        assert 'session=_myboard' in page.url and board[0]['origin'] == 'tc'
        page.get_by_role('button', name='Comments · 0').click()
        expect(page.locator('.bc-status')).to_have_text('No comments yet.')
        page.click('.board-comments header button')
        page.get_by_role('button', name='History · v2').click()
        expect(page.locator('.bh-content .del')).to_contain_text('Old item')
        expect(page.locator('.bh-actions button')).to_be_enabled()
        expect(page.locator('.bh-tools a')).to_be_hidden()
        page.keyboard.press('Escape')
        expect(page.get_by_placeholder('Add title')).to_be_visible()
        expect(page.locator('#board-delete-item')).to_be_visible()
        page.click('#be-labels .bl-topic')
        page.click('.bl-options button')
        expect(page.locator('#be-labels .bl-topic')).to_have_text('Calibration')
        page.once('dialog', lambda d: d.accept())
        page.click('#board-cancel')
        expect(page.locator('#board-summary')).to_contain_text('1 entry')
        expect(page.locator('#board-summary a')).to_have_attribute('href','/scroll?session=_myboard')
        expect(page.locator('#turn-note .copy_scrollpoint')).to_have_count(0)
        page.click('#turn-note .copy_link')
        url = page.evaluate('navigator.clipboard.readText()')
        assert url == 'https://scroll.test/scroll?session=_myboard&turn=note', url
        page.goto(url)
        expect(page.locator('#turn-note')).to_contain_text('Calibration news')
        page.click('.new-note')
        expect(page.locator('#board-text')).to_have_value('')
        page.click('#board-cancel')
        for accept in [False, True]:
            page.click('#turn-note .board-action')
            page.once('dialog', lambda d: d.accept() if accept else d.dismiss())
            page.click('#board-menu .delete-note')
            if not accept:
                assert board
        expect(page.locator('#board-summary')).to_contain_text('0 entries')
        expect(page.locator('#turn-note')).to_have_count(0)
        board.append(dict(id='shared', time=turns[-1]['time']+1, session='_tcboard', role='note',
                          revision=1, speaker='A', text='Shared item', href='https://tc.test/entries/x',
                          boardVersion=2, teamEntry='x', teamTitle='',
                          boardUrl='https://tc.test/entries/x?board=tc', canDelete=False))
        page.goto('https://scroll.test/scroll?session=_tcboard&turn=shared')
        page.click('button.new-note')
        expect(page.locator('#board-editor .CodeMirror')).to_be_visible()
        page.click('#board-cancel')
        page.get_by_role('button', name='Edit', exact=True).click()
        expect(page.locator('#board-delete-item')).to_be_hidden()
        page.click('#be-history')
        expect(page.locator('.bh-content .del')).to_contain_text('Old item')
        expect(page.locator('.bh-actions button')).to_be_enabled()
        page.click('#be-history')
        page.keyboard.press('Control+End')
        page.keyboard.insert_text(' draft')
        page.click('#be-history')
        expect(page.locator('.bh-content .add')).to_contain_text('Shared item draft')
        expect(page.locator('.bh-actions button')).to_be_disabled()
        page.keyboard.press('Escape')
        page.click('[data-edit=undo]')
        expect(page.locator('#board-save')).to_be_disabled()
        page.click('#board-cancel')
        page.click('#turn-shared .copy_link')
        assert page.evaluate('navigator.clipboard.readText()') == board[0]['boardUrl']
        page.click('#turn-shared .board-action')
        expect(page.locator('#board-menu button')).to_have_text(['To clipboard', 'To My board'])
        page.keyboard.press('Escape')
        board.clear()
        page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
        expect(page.locator('#turn-shared')).to_have_count(0)
        expect(page.locator('#board-summary')).to_contain_text('0 entries')
        assert not errors, errors
        assert page.evaluate('document.body.scrollWidth <= innerWidth')
        browser.close()
    print('PASS scroll filters, expansion, links, search, context, back, live updates')


if __name__ == '__main__':
    check()
