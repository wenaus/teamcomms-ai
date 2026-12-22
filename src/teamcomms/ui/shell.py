"""Select the section before first paint and group its installed assets for the relay."""
from functools import lru_cache
from html import escape
from pathlib import Path

ROOT = Path(__file__).parent
ASSETS = ROOT / 'assets'
EDITOR = ('vendor/codemirror/5.65.18/codemirror.min.js',
          'vendor/codemirror/5.65.18/mode/markdown/markdown.min.js',
          'vendor/turndown-7.2.0.js', 'editor.js', 'claims.js', 'inflight.js')
RENDER = ('vendor/prism/1.29.0/prism.min.js',
          'vendor/prism/1.29.0/components/prism-python.min.js',
          'vendor/prism/1.29.0/components/prism-bash.min.js',
          'vendor/prism/1.29.0/components/prism-json.min.js', 'vendor/katex/0.16.11/katex.min.js')
BOARD = EDITOR[:4] + ('board-editor.js', 'board-comments.js')
PACKS = {'editor': EDITOR + RENDER, 'item': BOARD + RENDER + ('board.js',), 'board': BOARD + RENDER + ('board.js',),
         'capcom': ('capcom.js',), 'directory': ('directory.js',), 'list': ('list.js',)}
SECTIONS = [('Scroll', '/scroll'), ('People', '/people'), ('My board', '/my-board'), ('Whiteboard', '/entries?board=tc'), ('Capcom', '/capcom'),
            ('Entries', '/entries'),
            ('Sessions', '/sessions'), ('Notify LLM', '/?guide=notify')]


def board_assets(prefix):
    """The embedded Scroll host supplies its own editor assets."""
    css = ('vendor/codemirror/5.65.18/codemirror.min.css',
           'vendor/codemirror/5.65.18/theme/material-darker.min.css', 'board-editor.css')
    return (''.join(f'<link rel="stylesheet" href="{prefix}/assets/{path}">' for path in css)
            + ''.join(f'<script defer src="{prefix}/assets/{path}"></script>' for path in BOARD))


@lru_cache(maxsize=len(PACKS))
def script(name):
    # Only the fixed manifest can select files. No request paths or user data.
    return b'\n;\n'.join((ASSETS / path).read_bytes() for path in (*PACKS[name], 'interface.js'))


@lru_cache(maxsize=len(PACKS))
def styles(name):
    css = []
    if name in {'editor', 'board', 'item'}:
        css += ['vendor/codemirror/5.65.18/codemirror.min.css',
                'vendor/codemirror/5.65.18/theme/material-darker.min.css']
    if name in {'editor', 'item', 'board'}:
        css.append('vendor/katex/0.16.11/katex.min.css')
    css += ['interface.css', 'menu.css']
    if name in {'board', 'item'}:
        css.append('board-editor.css')
    return '\n'.join((ASSETS / path).read_text() for path in css).replace(
        'url(fonts/', 'url(__PREFIX__/assets/vendor/katex/0.16.11/fonts/')


def menu(prefix, section, *, controls=''):
    prefix = escape(prefix, quote=True)
    links = []
    from django.conf import settings
    for label, path in SECTIONS:
        if label == 'My board' and (not settings.configured or 'tc_personal' not in settings.DATABASES):
            continue
        active = ' aria-current="page"' if label == section else ''
        links.append(f'<a href="{prefix}{path}"{active}>{label}</a>')
    return (f'<div id="tc-menu"><a href="{prefix}/" class="tc-brand">TeamComms</a>'
            f'<nav aria-label="Main">{"".join(links)}</nav>{controls}</div>')


def page(prefix, path, query, config):
    section = path.strip('/').partition('/')[0].capitalize()
    pack = 'editor'
    if section == 'Dialog':
        section = 'Recent events'
    if section == 'My-board':
        section = 'My board'
        pack = 'item' if path.startswith('/my-board/') else 'board'
    if section == 'Entries' and query.get('board') == 'tc':
        section, pack = 'Whiteboard', 'item' if path.startswith('/entries/') else 'board'
    elif path in {'/entries', '/inflight'} and 'new' not in query and 'source_entry' not in query:
        pack = 'list'
    elif section == 'Capcom':
        pack = 'capcom'
    elif section in {'Sessions', 'Recent events', 'People', 'Recording'}:
        pack = 'directory'
    elif not section:
        section, pack = 'Notify LLM', 'directory'
    controls = ('<span id="identity"></span><label>Theme '
                '<select id="theme"><option value="system">System</option>'
                '<option value="light">Light</option><option value="dark">Dark</option></select></label>')
    template = {'Whiteboard': 'board', 'Recent events': 'dialog', 'My board': 'board', 'Recording': 'recording', 'Sessions': 'directory', 'People': 'people',
                'Notify LLM': 'notify-llm', 'Capcom': None}.get(section, 'entries')
    if pack == 'list':
        template = 'list'
    workspace = (ROOT / (template + '.html')).read_text() if template else ''
    if section == 'Inflight':
        workspace = workspace.replace('Search entries', 'Search work')
    if template == 'board':
        root = '/my-board' if section == 'My board' else '/entries?board=tc'
        workspace = workspace.replace('__BOARD_ROOT__', '__PREFIX__' + root)
    html = (ROOT / 'index.html').read_text().replace('__WORKSPACE__', workspace)
    return (html.replace('__SECTION__', section).replace('__PACK__', pack)
            .replace('__STYLES__', styles(pack)).replace('__PREFIX__', escape(prefix, quote=True))
            .replace('__MENU__', menu(prefix, 'Scroll' if section in {'Recent events', 'Recording'} else section, controls=controls)).replace('__CONFIG__', config))
