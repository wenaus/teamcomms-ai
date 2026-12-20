/* A board link belongs to the team. It never needs a personal Scroll login. */
'use strict';
async function teamBoard({api, prefix, identity, showError, render, itemId}) {
  const $ = id => document.getElementById(id);
  const url = (id = '') => prefix + '/entries' + (id ? '/' + id : '') + '?board=tc';
  const node = (tag, text) => {
    const el = document.createElement(tag);
    el.textContent = text;
    return el;
  };
  const link = (label, href) => Object.assign(node('a', label), {href});
  const query = new URLSearchParams(location.search);
  const incoming = new URLSearchParams(location.hash.slice(1));
  if (location.hash) history.replaceState(null, '', location.pathname + location.search);
  const write = identity.scopes.includes('entries:write');
  document.title = 'TC board · ' + identity.team_name;
  $('entries-view').hidden = true;
  const board = $('team-board');
  board.hidden = false;
  $('board-home').href = url();
  $('board-new').href = url() + '&new=1';
  $('board-new').hidden = !write;
  $('board-team').textContent = identity.team_name;
  if (itemId) {
    const item = await api('/api/entries/read?' + new URLSearchParams({entry_id:itemId, max_content_length:40000}));
    const {title, content, tags, status} = item.state;
    if (!tags.includes('scroll-board') || status !== 'active') {
      $('board-message').textContent = 'This item is no longer on the board.';
      return;
    }
    const heading = title || 'Board item';
    document.title = heading + ' · ' + document.title;
    const actions = $('board-actions');
    actions.append(node('time', new Date(item.created_at).toLocaleString()), ' · revision ' + item.revision);
    const copy = node('button', 'copy_link');
    copy.onclick = async () => {
      const target = new URL(url(itemId), location.href).href;
      try { await navigator.clipboard.writeText(target); copy.textContent = 'Copied'; }
      catch { prompt('Copy board link', target); }
    };
    actions.append(copy);
    if (write) actions.append(link('Edit', prefix + '/entries/' + itemId));
    if (write && (identity.role === 'admin' || identity.participant_id === item.creator_id)) {
      const menu = $('board-menu');
      menu.hidden = false;
      // A link may reveal the action. Only an explicit click and confirmation can write.
      menu.open = query.get('action') === 'delete';
      const remove = $('board-delete');
      remove.onclick = async () => {
        menu.open = false;
        if (!confirm('Delete this item from TC board for everyone? Its revision history and source will remain.')) return;
        remove.disabled = true;
        try {
          await api('/api/entries/update', {entry_id:itemId, expected_revision:item.revision, changes:{status:'archived'}});
          location.replace(url());
        } catch (e) {
          remove.disabled = false;
          showError(e.status === 409 ? 'The item changed. Reload to review it before deleting.' : e.message);
        }
      };
    }
    const article = $('board-item');
    if (title && !content.startsWith(title)) article.append(node('h2', title));
    const body = document.createElement('div');
    body.className = 'rendered';
    article.append(body);
    const text = content.replace(/\n\n<!-- scroll-ref:[0-9a-f-]{36} -->\s*$/, '');
    render(body, (await api('/api/entries/render', {content:text})).html);
    return;
  }
  if (query.has('new') && write) {
    $('board-new').hidden = true;
    const form = $('board-create');
    form.hidden = false;
    $('board-audience').textContent = 'Review before sharing with everyone on ' + identity.team_name + '.';
    const input = $('board-text');
    input.value = incoming.get('draft') || '';
    input.focus();
    const ref = incoming.get('ref');
    const metadata = /^[a-f0-9-]{36}$/.test(ref || '') ? {scroll_ref:ref} : {};
    const slug = 'board-' + crypto.randomUUID();
    form.onsubmit = async e => {
      e.preventDefault();
      const content = input.value;
      if (!content.trim() || $('board-save').disabled) return;
      $('board-save').disabled = true;
      try {
        const title = $('board-title').value.trim() || content.trim().split('\n')[0].slice(0,96);
        const saved = await api('/api/entries', {kind:'note', slug, state:{title, content, tags:['scroll-board'], metadata}});
        location.replace(url(saved.entry_id));
      } catch (e) { showError(e.message); $('board-save').disabled = false; }
    };
    return;
  }
  const more = $('board-more');
  let offset = 0;
  async function list() {
    more.disabled = true;
    try {
      const page = await api('/api/entries?tag=scroll-board&status=active&offset=' + offset);
      for (const item of page.entries) {
        const row = link(item.title || 'Untitled item', url(item.entry_id));
        row.className = 'entry-row';
        row.append(node('small', new Date(item.modified_at).toLocaleString()));
        $('board-list').append(row);
      }
      if (!offset && !page.entries.length) $('board-message').textContent = 'No items yet.';
      offset = page.next_offset;
      more.hidden = offset == null;
    } catch (e) { showError(e.message); }
    finally { more.disabled = false; }
  }
  more.onclick = list;
  await list();
}
