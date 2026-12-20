/* Directory and recent opt-in dialog. Render all record fields as plain text. */
'use strict';
async function directory(api, showError) {
  const $ = id => document.getElementById(id);
  const add = (parent, tag, text, cls) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    node.textContent = text;
    parent.append(node);
    return node;
  };
  const join = parts => parts.filter(Boolean).join(' · ');
  const time = stamp => stamp && new Date(stamp).toLocaleString();
  if ($('recording-view')) {
    const {sessions} = await api('/api/personal/sessions');
    const list = $('recording-list');
    for (const session of sessions) {
      const row = add(list, 'a', join([session.name, session.host, session.client]), 'entry-row');
      row.href = location.pathname.replace(/recording$/, 'dialog/sharing/') + session.id;
      add(row, 'small', join([session.recording ? 'Enabled' : 'Off', session.online ? 'Online' : 'Offline']));
    }
    if (!sessions.length) add(list,'p','You have no online sessions or enabled recordings.');
    return;
  }
  if ($('people-view')) {
    const {people} = await api('/api/people');
    const count = people.filter(p => p.sessions.length).length;
    $('people-status').textContent = count + ' of ' + people.length + ' members have online sessions';
    for (const person of people) {
      const row = add($('member-list'), 'section', '', 'session');
      row.id = 'person-' + person.id;
      const heading = add(row, 'strong', person.name);
      if (!person.sessions.length) add(heading, 'small', 'No online sessions');
      for (const s of person.sessions) {
        const line = add(row, 'div', '', 'row');
        const link = add(line, 'a', s.name || s.client);
        link.href = location.pathname.replace(/people$/, 'sessions') + '#session-' + s.id;
        add(line, 'small', join([s.host, s.client, s.state]));
      }
    }
    $(location.hash.slice(1))?.scrollIntoView({block:'center'});
    return;
  }
  if ($('directory-view')) {
    const more = $('more-sessions'), refresh = $('refresh-sessions'), list = $('session-list');
    let next;
    async function sessions(offset) {
      refresh.disabled = more.disabled = true;
      try {
        const page = await api('/api/comms/sessions?limit=100&offset=' + offset);
        if (!offset) list.replaceChildren();
        for (const s of page.sessions) {
          const row = add(list, 'details', '', 'session');
          row.id = 'session-' + s.session_id;
          if (location.hash === '#' + row.id) {
            row.open = true;
            row.scrollIntoView({block:'center'});
          }
          const title = add(row, 'summary', join([s.name || s.participant_name, s.host, s.client, s.state]));
          add(title, 'small', join([s.operator_name, time(s.last_seen)]));
          add(row, 'p', join([s.participant_name, s.model, s.delivery_mode]));
          add(row, 'code', s.session_id);
          const copy = add(row, 'button', 'Copy session ID');
          copy.onclick = async () => {
            try { await navigator.clipboard.writeText(s.session_id); copy.textContent = 'Copied'; }
            catch { showError('Select and copy the session ID manually.'); }
          };
        }
        next = page.next_offset;
        more.hidden = next == null;
        $('session-count').textContent = list.childElementCount + (more.hidden ? '' : '+') + ' online';
      } finally { refresh.disabled = more.disabled = false; }
    }
    refresh.onclick = () => sessions(0).catch(e=>showError(e.message));
    more.onclick = () => sessions(next).catch(e=>showError(e.message));
    return sessions(0);
  }
  const host = $('dialog-form').elements.host;
  host.value = new URLSearchParams(location.search).get('host') || '';
  const params = new URLSearchParams({limit:40});
  if (host.value) params.set('host', host.value);
  const result = await api('/api/dialog?' + params);
  const list = $('dialog-list');
  for (const d of result.events || []) {
    const row = add(list, 'article', '', 'dialog-record');
    const role = d.role || d.actor_role;
    row.dataset.role = role;
    add(row, 'small', join([time(d.occurred_at), d.host, role, d.phase, d.truncated && 'Content truncated']));
    add(row, 'div', d.content || '', 'dialog-text');
    if (d.message_id || d.attribution) {
      const details = add(row, 'details', '');
      add(details, 'summary', 'Source');
      if (d.message_id) add(details, 'code', d.message_id);
      if (d.attribution) add(details, 'pre', JSON.stringify(d.attribution, null, 2));
    }
  }
  if (!list.childElementCount) add(list, 'p', 'No shared dialog matches this view.');
  add(list, 'small', (result.truncated ? 'More history is available through the Dialog API. ' : '') +
    (result.coverage?.detail || 'Only shared dialog is shown.'));
}
