"""Isolated, two-person dev Dialog and My board acceptance check."""
import asyncio
from datetime import timedelta
import json
import os
from pathlib import Path
import subprocess
import tempfile
from uuid import uuid4


def exercise(root):
    import django
    from django.conf import settings
    settings.DATABASES['tc_personal'] = dict(ENGINE='django.db.backends.sqlite3', NAME=root/'personal.db',
                                            OPTIONS={'transaction_mode':'IMMEDIATE'})
    django.setup()
    from django.core.management import call_command
    from django.utils import timezone
    from starlette.testclient import TestClient
    from teamcomms.service.asgi import create_app
    from teamcomms.service.embedded import HostAuthentication
    from teamcomms.service.authentication import AuthenticationSession
    from teamcomms.service.access import authenticate, mint_credential, SCOPES
    from teamcomms.service.models import Membership, Participant
    from teamcomms.service.operations import bootstrap
    from teamcomms.comms.directory import register_session
    from teamcomms.comms.models import Session
    from teamcomms.comms.schemas import RegisterSession
    from teamcomms.dialog import personal
    from teamcomms.dialog.models import Event
    from teamcomms.connectors.dialog import Recorder
    from teamcomms.connectors.state import Store
    call_command('migrate', verbosity=0)
    personal.initialize()
    _, token = bootstrap('Test team', 'Alice')
    a = authenticate(token)

    def user(name, owner=None):
        p = Participant.objects.create(name=name, kind='ai' if owner else 'human',
                                       operator_id=owner.participant_id if owner else None)
        m = Membership.objects.create(team_id=a.team_id, participant=p, role='admin')
        return authenticate(mint_credential(m, SCOPES)[1])

    b, ai = user('Bob'), user('Alice AI', a)
    actors = {'a':a,'b':b,'ai':ai,'token':a}
    class Host(HostAuthentication):
        def __init__(self):
            pass
        async def authenticate(self, scope, body):
            name = dict(scope['headers']).get(b'fixture', b'a').decode()
            return AuthenticationSession(actors[name], None, name in ('a','b'))

    def session(person, name, age=0):
        sid = register_session(person, RegisterSession(native_id=str(uuid4()), client='codex',
                               name=name, host='test'))['session_id']
        if age:
            then = timezone.now()-timedelta(days=age)
            Session.objects.filter(pk=sid).update(last_seen=then, last_active_at=then, state='offline')
        return sid

    sid = session(ai, 'ec2-1')
    session(b, 'ec2-1')
    restart = session(ai, 'ec2-1', 1)
    session(ai, 'yesterday', 1)
    session(ai, 'expired', 50)

    with TestClient(create_app(host_auth=Host(), mount_path='/tc', browser_csrf_url='/tc/browser-csrf')) as http:
        def request(method, path, actor='a', data=None, status=200):
            r = http.request(method, '/tc/api/'+path, headers={'fixture':actor}, json=data)
            assert r.status_code == status, (r.status_code, path, r.text[:150])
            return r.json()
        def feed(query='', actor='a'):
            return request('GET', 'scroll'+query, actor)
        assert len(feed()['sessions']) == 2
        assert len(feed('?period=week')['sessions']) == 3
        grant = dict(session_id=sid, revision=0, record=True)
        for other, status in [('b',404),('ai',403),('token',403)]:
            request('POST','personal/choice',other,grant,status)
        policy_path = 'dialog/sharing?session_id='+sid
        assert request('GET', policy_path, 'ai')['private_since'] is None
        request('POST', 'personal/choice', data=grant)
        class Transport:
            async def request(self, method, path, body):
                if method == 'GET':
                    return request('GET', policy_path, 'ai')
                assert path == '/api/personal/events'
                return request('POST','personal/events','ai',body)
        path = root/'test.jsonl'
        def line(role, text):
            return json.dumps(dict(timestamp=timezone.now().isoformat(), type='response_item',
                payload=dict(type='message', role=role, id=str(uuid4()),
                    content=[dict(type='text', text=text)])))+'\n'
        path.write_text(line('assistant','No backfill'))
        store = Store(root/'state')
        recorder = Recorder(Transport(),store,sid,'codex',path,from_start=True)
        assert asyncio.run(recorder.once()) == 0
        with path.open('a') as f:
            f.write(line('user','private question')+line('assistant','private reply'))
        assert asyncio.run(recorder.once()) == 2
        store.close()
        turns = feed('?session='+restart)['turns']
        assert [t['text'] for t in turns] == ['private question','private reply']
        assert len(feed('?after='+turns[0]['id'])['turns']) == 1
        assert not Event.objects.exists()
        assert not any('turn' in p for p in feed()['people'])
        for other in ('b','ai','token'):
            assert not feed('?q=private&days=0',other)['turns']
            request('GET','scroll?turn='+turns[0]['id'],other,status=400)
        request('POST','personal/choice',data=dict(grant,revision=1,record=False))
        stale = dict(session_id=sid, grant=1, role='human', occurred_at=timezone.now().isoformat(),
                     source_id='stale', source_sequence=9, content='After stop')
        assert not request('POST','personal/events','ai',stale)['recorded']
        stale.pop('grant')
        request('POST','dialog/events','ai',stale,403)
        assert not request('GET','dialog')['events']
        note = request('POST','my-board',data=dict(id=str(uuid4()), action='create',
                       title='A private title', content='Only Alice'))
        key = note['id']
        assert not request('GET','my-board','b')['items']
        for actor, status in [('b',404),('ai',403),('token',403)]:
            request('GET','my-board?id='+key,actor,status=status)
            request('POST','my-board',actor,dict(id=key,action='delete',revision=1),status)
        assert not request('GET','entries?query=Alice')['entries']
        user('Casey')
        browser_check(http, key)
        overview = request('GET','people','b')
        assert 'private question' not in json.dumps(overview) and 'Only Alice' not in json.dumps(overview)
        alice = next(p for p in overview['people'] if p['name']=='Alice')
        assert alice['posts'][0]['title']=='Public' and not alice.get('recent')
        from unittest.mock import patch
        with patch.object(timezone, 'now', return_value=timezone.now()+timedelta(days=12)):
            assert 'Public' not in json.dumps(request('GET','people?days=7','b'))
            assert 'Public' in json.dumps(request('GET','people?days=30','b'))
        assert request('GET','my-board?id='+key)['content']=='Only Alice'
        assert len(request('GET','entries?tag=scroll-board','b')['entries'])==1
        print('PASS: private recording, session grouping, board ownership and reviewed Whiteboard copy')


def browser_check(http, key):
    from playwright.sync_api import sync_playwright, expect
    from urllib.parse import urlsplit
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.environ.get('CHROME_BIN'))
        page = browser.new_page()
        page.set_default_timeout(5000)
        errors = []
        page.on('pageerror',lambda error:errors.append(str(error)))
        def route(r):
            u = urlsplit(r.request.url)
            if u.path == '/tc/browser-csrf':
                return r.fulfill(json={'header_name':'X-CSRFToken','token':'fixture'})
            response = http.request(r.request.method,u.path+'?'+u.query,content=r.request.post_data_buffer)
            r.fulfill(status=response.status_code,body=response.content,headers=dict(response.headers))
        page.route('**/*',route)
        page.goto('https://testserver/tc/')
        expect(page.locator('h1')).to_have_text('Scroll')
        expect(page.locator('#turns')).to_contain_text('private reply')
        expect(page.locator('#members button')).to_have_count(3)
        page.locator('#members button',has_text='Casey').click()
        expect(page.locator('.person-name')).to_have_text('Casey')
        expect(page.locator('#member-list')).to_contain_text('No sessions online.')
        expect(page.locator('#member-list .person-session')).to_have_count(0)
        page.locator('#member-nav a',has_text='Bob').click()
        expect(page.locator('.person-name')).to_have_text('Bob')
        expect(page.locator('#member-list')).to_contain_text('Codex on test')
        expect(page.locator('#member-list')).to_contain_text('No dialog in the last 7 days.')
        page.fill('#people-days','30')
        page.press('#people-days','Enter')
        expect(page.locator('#member-list')).to_contain_text('No dialog in the last 30 days.')
        page.get_by_text('All people',exact=True).click()
        page.locator('#member-list a',has_text='Alice').click()
        expect(page.locator('.person-name')).to_have_text('Alice')
        expect(page.locator('#people-days')).to_have_value('30')
        expect(page.locator('#member-list')).not_to_contain_text('private reply')
        page.get_by_text('Back to Scroll',exact=True).click()
        expect(page.locator('#turns')).to_contain_text('private reply')
        page.select_option('#period','week')
        expect(page.locator('#sessions')).to_contain_text('yesterday')
        page.locator('.board-action').last.click()
        page.get_by_text('Save to My board…',exact=True).click()
        assert not errors, errors
        page.click('#board-save')
        expect(page.locator('#board-result')).to_contain_text('Saved')
        page.goto('https://testserver/tc/my-board/'+key)
        page.get_by_text('Copy to Whiteboard…',exact=True).click()
        page.fill('#board-text','Deliberate public copy')
        page.fill('#board-title','Public')
        page.click('#board-save')
        expect(page.locator('#board-item')).to_contain_text('Deliberate public copy')
        assert not errors, errors
        browser.close()


if __name__ == '__main__':
    bindir = Path(subprocess.check_output(['pg_config','--bindir'],text=True).strip())
    with tempfile.TemporaryDirectory(prefix='tc-private-') as directory:
        root = Path(directory)
        data = root/'pg'
        os.environ.update(TEAMCOMMS_DATABASE_URL=f'postgresql:///postgres?host={root}',
            TEAMCOMMS_SECRET_KEY='local-test-only', TEAMCOMMS_ALLOWED_HOSTS='testserver',
            DJANGO_SETTINGS_MODULE='teamcomms.service.settings')
        subprocess.run([bindir/'initdb','-D',data,'--auth=trust','--no-locale','--encoding=UTF8'],
                       check=True,stdout=subprocess.DEVNULL)
        ctl = [bindir/'pg_ctl','-D',data,'-w']
        subprocess.run([*ctl,'-l',root/'pg.log','-o',f"-k {root} -c listen_addresses=''","start"],check=True)
        try:
            exercise(root)
        finally:
            subprocess.run([*ctl,'-m','fast','stop'],check=True)
