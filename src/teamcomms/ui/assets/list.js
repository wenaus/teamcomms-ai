/* Ordinary links preserve the search, page and selected row across navigation. */
'use strict';
async function listRecords(api, identity) {
  const $ = id => document.getElementById(id);
  const form = $('search-form');
  const work = location.pathname.endsWith('/inflight');
  if (work) {
    const kind = form.elements.kind, status = form.elements.status;
    kind.name = 'visibility';
    kind.setAttribute('aria-label', 'Visibility');
    kind.replaceChildren(new Option('Operator work','operator'), new Option('Include internal','all'), new Option('Internal only','internal'));
    status.name = 'view';
    status.replaceChildren(new Option('Live','live'), new Option('Done','done'), new Option('All work','all'));
  }
  const query = new URLSearchParams(location.search);
  for (const field of form.elements) {
    if (field.name && query.has(field.name)) field.value = query.get(field.name);
  }
  const filters = new URLSearchParams(new FormData(form));
  const limit = 25, offset = Math.max(0, parseInt(query.get('offset'), 10) || 0);
  filters.set('offset', offset);
  const suffix = location.search ? '?' + filters : '';
  $('new-entry').href = suffix ? suffix + '&new=1' : '?new=1';
  $('new-entry').hidden = !identity.scopes.includes(work ? 'inflight:write' : 'entries:write');
  const params = new URLSearchParams(filters);
  params.set('limit', limit);
  for (const [key, value] of filters) if (!value) params.delete(key);
  const page = await api((work ? '/api/inflight?' : '/api/entries?') + params);
  const list = $('entry-list');
  list.replaceChildren();
  for (const item of page.entries) {
    const row = document.createElement('a'), info = document.createElement('small');
    row.id = 'row-' + item.entry_id;
    row.href = location.pathname + '/' + item.entry_id + suffix;
    row.className = 'entry-row';
    row.textContent = item.title || item.slug || 'Untitled';
    info.textContent = [work ? item.state : item.kind, work ? item.owner_name : new Date(item.modified_at).toLocaleString(),
      'v' + item.revision, item.blockers].filter(Boolean).join(' · ');
    row.append(info);
    list.append(row);
  }
  if (!page.entries.length) list.textContent = 'No matching records.';
  function link(id, start) {
    if (start == null) return;
    filters.set('offset', start);
    $(id).href = '?' + filters;
    $(id).hidden = false;
  }
  link('previous', offset ? Math.max(0, offset - limit) : null);
  link('next', page.next_offset);
  const selected = $(location.hash.slice(1));
  if (selected && list.contains(selected)) {
    selected.setAttribute('aria-current', 'true');
    selected.focus({preventScroll:true});
    selected.scrollIntoView({block:'center'});
  }
}
