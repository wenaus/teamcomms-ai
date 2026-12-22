"""The page of connector releases in use, by person and machine."""

from html import escape
import json

from starlette.responses import HTMLResponse, JSONResponse
from starlette.routing import Route

from teamcomms.service.access import AccessError, current_principal
from .routes import ROOT, SECURITY_HEADERS


async def clients_page(request):
    try:
        current_principal.get().require("directory:read")
    except AccessError as error:
        return JSONResponse({"error": str(error)}, status_code=error.status)
    prefix = request.scope.get("root_path", "").rstrip("/")
    html = (ROOT / "clients.html").read_text().replace(
        "__CONFIG__", escape(json.dumps({"prefix": prefix}), quote=True))
    return HTMLResponse(html.replace("__PREFIX__", escape(prefix, quote=True)), headers=SECURITY_HEADERS)


routes = [Route("/clients", clients_page)]
