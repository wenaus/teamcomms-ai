"""Browser routes inside the existing authenticated application boundary."""

import difflib
from html import escape
import json
from pathlib import Path
from urllib.parse import urlsplit
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field
from starlette.responses import HTMLResponse, JSONResponse, Response
from starlette.routing import Mount, Route
from starlette.staticfiles import StaticFiles
from starlette.concurrency import run_in_threadpool

from teamcomms.entries.operations import read_entry
from teamcomms.entries.schemas import ReadEntry
from teamcomms.service.access import AccessError, current_authentication, current_principal
from teamcomms.service.operations import whoami
from teamcomms.service.dispatch import invoke
from .rendering import render_body
from . import scroll, shell
from teamcomms.dialog import personal

ROOT = Path(__file__).parent
SECURITY_HEADERS = {
    'Cache-Control': 'no-store',
    'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' https: data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'self'",
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
}


class Preview(BaseModel):
    model_config = ConfigDict(extra='forbid')
    content: str = Field(max_length=40000)


class Comparison(Preview):
    component: str = Field(default="entries", pattern="^(entries|inflight)$")
    entry_id: UUID
    revision: int = Field(ge=1)


def routes(browser_csrf_url=None):
    if browser_csrf_url is not None:
        parsed = urlsplit(browser_csrf_url)
        if (not browser_csrf_url.startswith('/') or browser_csrf_url.startswith('//')
                or parsed.scheme or parsed.netloc or parsed.query or parsed.fragment
                or any(c in browser_csrf_url for c in '\\%')
                or any(p in {'.', '..'} for p in browser_csrf_url.split('/'))):
            raise ValueError('browser_csrf_url must be a same-origin absolute path')

    def headers(private):
        if not private:
            return SECURITY_HEADERS
        return {**SECURITY_HEADERS, 'Content-Security-Policy':
                SECURITY_HEADERS['Content-Security-Policy'].replace("img-src 'self' https: data:", "img-src data:")}

    async def page(request):
        try:
            path = request.url.path.removeprefix(request.scope.get('root_path', ''))
            actor = current_principal.get()
            if path == '/' and not request.query_params.get('guide') and 'dialog:read' in actor.scopes:
                return await dialog_scroll(request)
            scope = {'capcom': 'capcom:read', 'inflight': 'inflight:read', 'dialog': 'dialog:read',
                     'people': 'directory:read', 'sessions': 'directory:read'}.get(path.strip('/').split('/')[0], 'entries:read')
            if path.startswith('/my-board') or path == '/recording':
                if not personal.interactive(actor):
                    raise AccessError('Open this page in your signed-in human account')
                if path == '/recording':
                    actor.require('dialog:read')
            else:
                actor.require(scope)
            prefix = request.scope.get('root_path', '').rstrip('/')
            settings = {'prefix': prefix, 'csrf_url': browser_csrf_url}
            if current_authentication.get(None) is not None:
                settings['identity'] = await invoke(whoami)
            config = escape(json.dumps(settings), quote=True)
            return HTMLResponse(shell.page(prefix, path, request.query_params, config), headers=headers(path.startswith('/my-board')))
        except AccessError as error:
            return JSONResponse({'error': str(error)}, status_code=error.status)

    async def scripts(request):
        name = request.path_params['name']
        if name not in shell.PACKS:
            return Response(status_code=404)
        return Response(shell.script(name), media_type='text/javascript', headers=SECURITY_HEADERS)

    async def dialog_scroll(request):
        try:
            actor = current_principal.get()
            actor.require("dialog:read")
            prefix = request.scope.get("root_path", "").rstrip("/")
            safe = escape(prefix, quote=True)
            controls = ('<select id="period" aria-label="Sessions to show"><option value="active">Active</option>'
                        '<option value="week">Past week</option></select>')
            links = f'<a href="{safe}/dialog">Recent events</a>'
            head = "<style>" + (ROOT / "assets/menu.css").read_text() + "</style>"
            if personal.interactive(actor):
                links += f' <a href="{safe}/recording">Private recording</a>'
                config = escape(json.dumps({'prefix': prefix, 'csrf_url': browser_csrf_url,
                                            'user': str(actor.participant_id)}), quote=True)
                head += f'<meta name="teamcomms-config" content="{config}">'
                head += shell.board_assets(safe)
            return HTMLResponse(scroll.page(feed=prefix + "/api/scroll", assets=prefix + "/assets",
                                           clients=prefix + "/clients" if actor.role == "admin" else None,
                                           title="TeamComms", tools_html=controls,
                                           navigation_html=shell.menu(prefix, "Scroll", controls=links),
                                           head_html=head), headers=headers(personal.enabled()))
        except AccessError as error:
            return JSONResponse({"error": str(error)}, status_code=error.status)

    async def people(request):
        try:
            days = request.query_params.get('days', '7')
            return JSONResponse(await invoke(scroll.people_overview, days), headers=SECURITY_HEADERS)
        except AccessError as error:
            return JSONResponse({'error': str(error)}, status_code=error.status)

    async def scroll_feed(request):
        try:
            result = await invoke(scroll.team_feed, request.query_params)
            return JSONResponse(result, headers=SECURITY_HEADERS)
        except ValueError:
            return JSONResponse({"error": "Invalid selection or turn unavailable"}, status_code=400)
        except AccessError as error:
            return JSONResponse({"error": str(error)}, status_code=error.status)

    async def sharing_page(request):
        try:
            from teamcomms.dialog.sharing import get_dialog_sharing
            from teamcomms.dialog.schemas import SharingQuery
            await invoke(get_dialog_sharing, SharingQuery(session_id=request.path_params['session_id']))
        except AccessError as error:
            return JSONResponse({'error': str(error)}, status_code=error.status)
        prefix = request.scope.get('root_path', '').rstrip('/')
        config = escape(json.dumps({'prefix': prefix, 'csrf_url': browser_csrf_url,
            'session_id': str(request.path_params['session_id'])}), quote=True)
        html = (ROOT / 'sharing.html').read_text().replace('__CONFIG__', config)
        html = html.replace('__PREFIX__', escape(prefix, quote=True))
        return HTMLResponse(html, headers=SECURITY_HEADERS)

    async def render(request):
        try:
            actor = current_principal.get()
            if not actor.scopes & {'entries:read', 'inflight:read'}:
                raise AccessError('Insufficient permission')
            data = Preview.model_validate(await request.json())
            html = await run_in_threadpool(render_body, data.content)
            return JSONResponse({'html': html}, headers=SECURITY_HEADERS)
        except ValueError:
            return JSONResponse({'error': 'Invalid preview request'}, status_code=400)
        except AccessError as error:
            return JSONResponse({'error': str(error)}, status_code=error.status)

    async def compare(request):
        try:
            data = Comparison.model_validate(await request.json())
            operation = read_entry
            if data.component == 'inflight':
                from teamcomms.inflight.operations import get_work
                operation = get_work
            saved = await invoke(operation, ReadEntry(entry_id=data.entry_id,
                revision=data.revision, max_content_length=40000))
            def difference():
                return ''.join(difflib.unified_diff(
                    saved['state']['content'].splitlines(keepends=True),
                    data.content.splitlines(keepends=True),
                    fromfile=f'revision-{data.revision}', tofile='your-draft'))
            return JSONResponse({'diff': await run_in_threadpool(difference)}, headers=SECURITY_HEADERS)
        except ValueError:
            return JSONResponse({'error': 'Invalid comparison request'}, status_code=400)
        except AccessError as error:
            return JSONResponse({'error': str(error)}, status_code=error.status)

    return [Route('/', page), Route('/entries', page), Route('/entries/{entry_id:uuid}', page), Route('/pouch', page),
            Route('/capcom', page), Route('/capcom/{topic_id:uuid}', page), Route('/inflight', page), Route('/inflight/{entry_id:uuid}', page), Route('/sessions', page), Route('/dialog', page),
            Route('/my-board', page), Route('/my-board/{note_id:uuid}', page),
            Route('/recording', page), Route('/people', page), Route('/api/people', people),
            Route('/scroll', dialog_scroll), Route('/api/scroll', scroll_feed),
            Route('/dialog/sharing/{session_id:uuid}', sharing_page),
            Route('/api/entries/render', render, methods=['POST']),
            Route('/api/entries/compare', compare, methods=['POST']),
            Route('/assets/section-{name}.js', scripts),
            Mount('/assets', StaticFiles(directory=ROOT / 'assets'))]
