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
PACKS = {'editor': EDITOR + RENDER, 'item': RENDER + ('board.js',), 'board': ('board.js',),
         'capcom': ('capcom.js',), 'directory': ('directory.js',), 'list': ('list.js',)}
SECTIONS = [('Scroll', '/scroll'), ('People', '/people'), ('Whiteboard', '/entries?board=tc'), ('Capcom', '/capcom'),
            ('Entries', '/entries'),
            ('Sessions', '/sessions'), ('Dialog', '/dialog'), ('Notify LLM', '/?guide=notify')]


@lru_cache(maxsize=len(PACKS))
def script(name):
    # Only the fixed manifest can select files. No request paths or user data.
    return b'\n;\n'.join((ASSETS / path).read_bytes() for path in (*PACKS[name], 'interface.js'))


@lru_cache(maxsize=len(PACKS))
def styles(name):
    css = []
    if name == 'editor':
        css += ['vendor/codemirror/5.65.18/codemirror.min.css',
                'vendor/codemirror/5.65.18/theme/material-darker.min.css']
    if name in {'editor', 'item'}:
        css.append('vendor/katex/0.16.11/katex.min.css')
    css += ['interface.css', 'menu.css']
    return '\n'.join((ASSETS / path).read_text() for path in css).replace(
        'url(fonts/', 'url(__PREFIX__/assets/vendor/katex/0.16.11/fonts/')


def menu(prefix, section, *, controls=''):
    prefix = escape(prefix, quote=True)
    links = []
    for label, path in SECTIONS:
        active = ' aria-current="page"' if label == section else ''
        links.append(f'<a href="{prefix}{path}"{active}>{label}</a>')
    return (f'<div id="tc-menu"><a href="{prefix}/" class="tc-brand">TeamComms</a>'
            f'<nav aria-label="Main">{"".join(links)}</nav>{controls}</div>')


def page(prefix, path, query, config):
    section = path.strip('/').partition('/')[0].capitalize()
    pack = 'editor'
    if section == 'Entries' and query.get('board') == 'tc':
        section, pack = 'Whiteboard', 'item' if path.startswith('/entries/') else 'board'
    elif path in {'/entries', '/inflight'} and 'new' not in query and 'source_entry' not in query:
        pack = 'list'
    elif section == 'Capcom':
        pack = 'capcom'
    elif section in {'Sessions', 'Dialog', 'People'}:
        pack = 'directory'
    elif not section:
        section, pack = 'Notify LLM', 'directory'
    controls = ('<span id="identity"></span><label>Theme '
                '<select id="theme"><option value="system">System</option>'
                '<option value="light">Light</option><option value="dark">Dark</option></select></label>')
    template = {'Whiteboard': 'board', 'Dialog': 'dialog', 'Sessions': 'directory', 'People': 'people',
                'Notify LLM': 'notify-llm', 'Capcom': None}.get(section, 'entries')
    if pack == 'list':
        template = 'list'
    workspace = (ROOT / (template + '.html')).read_text() if template else ''
    if section == 'Inflight':
        workspace = workspace.replace('Search entries', 'Search work')
    html = (ROOT / 'index.html').read_text().replace('__WORKSPACE__', workspace)
    return (html.replace('__SECTION__', section).replace('__PACK__', pack)
            .replace('__STYLES__', styles(pack)).replace('__PREFIX__', escape(prefix, quote=True))
            .replace('__MENU__', menu(prefix, section, controls=controls)).replace('__CONFIG__', config))
