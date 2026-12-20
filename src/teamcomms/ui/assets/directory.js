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
    const status = $('people-status'), list = $('member-list'), nav = $('member-nav');
    const base = location.pathname.replace(/\/people$/, '');
    const title = document.title;
    const field = $('people-days'), form = $('people-window');
    const key = 'teamcomms:' + base + ':people-days';
    let saved;
    try { saved = localStorage.getItem(key); } catch {}
    const initial = new URLSearchParams(location.search).get('days') || saved;
    if (/^[1-9]\d*$/.test(initial)) field.value = initial;
    let data, people, count, range, request = 0;
    async function load() {
      if (!form.reportValidity()) return;
      const days = field.valueAsNumber;
      const version = ++request;
      data = null;
      list.replaceChildren();
      nav.hidden = true;
      $('day-unit').textContent = days === 1 ? 'day' : 'days';
      status.textContent = 'Loading…';
      try {
        const result = await api('/api/people?days=' + days);
        if (version !== request) return;
        data = result;
        people = data.people;
        count = people.filter(p => p.sessions.length).length;
        range = 'in the last ' + days + (days === 1 ? ' day' : ' days');
        try { localStorage.setItem(key, String(days)); } catch {}
        const url = new URL(location.href);
        url.searchParams.set('days',days);
        history.replaceState(history.state,'',url);
        show();
      } catch(error) {
        if (version === request) status.textContent = error.message;
      }
    }
    form.onsubmit = e => { e.preventDefault(); field.blur(); };
    field.onchange = load;
    const stamp = seconds => new Date(seconds*1000).toLocaleString(undefined,
      {weekday:'short',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
    const sessions = p => p.sessions.length === 1 ? '1 session online' : p.sessions.length + ' sessions online';
    const href = p => '#person-' + p.id;
    const latest = p => Math.max(p.latest || 0, p.posts?.[0]?.latest || 0);
    const label = (p, viaAI) => viaAI ? p.name + '’s AI' : p.name;
    function overview() {
      status.textContent = count + ' of ' + people.length + ' members have online sessions';
      if (!people.length) add(list,'p','No team members to show.');
      const groups = [
        ['Online sessions', p => p.sessions.length],
        ['Active ' + range, p => !p.sessions.length && latest(p)],
        ['No online sessions or recent contributions', p => !p.sessions.length && !latest(p)]
      ];
      for (const [heading, match] of groups) {
        const group = people.filter(match).sort((a,b)=>latest(b)-latest(a));
        if (!group.length) continue;
        add(list,'h2',heading,'people-group');
        for (const p of group) {
          const row = add(list,'a',p.name,'entry-row');
          row.href = href(p);
          if (p.sessions.length) add(row,'small',sessions(p),'online-count');
          if (latest(p)) {
            const source = latest(p) === p.latest ? 'Dialog' : 'Whiteboard';
            add(row,'small',source + ' · ' + stamp(latest(p)));
          }
        }
      }
    }
    function profile(p) {
      document.title = p.name + ' · ' + title;
      status.textContent = '';
      nav.hidden = false;
      add(nav,'a','All people').href = '#all';
      for (const person of people) {
        const link = add(nav,'a',person.name);
        link.href = href(person);
        if (person === p) link.setAttribute('aria-current','page');
      }
      add(list,'h2',p.name,'person-name');
      if (!p.sessions.length && !p.recent?.length && !p.posts?.length) {
        add(list,'p',data.can_read_dialog
          ? 'No sessions online. No dialog or Whiteboard posts ' + range + '.'
          : 'No sessions online.');
        return;
      }
      if (p.sessions.length) {
        add(list,'h3',sessions(p),'online-count');
        for (const s of p.sessions) {
          const row = add(list,'div','','person-session');
          const client = {claude:'Claude',codex:'Codex'}[s.client] || s.client;
          add(row,'strong',s.name || client);
          add(row,'small',client && s.host ? client + ' on ' + s.host : client || s.host);
        }
      } else add(list,'p','No sessions online.');
      if (data.can_read_dialog) {
        add(list,'h3','Dialog','people-group');
        if (!p.recent?.length) add(list,'p','No dialog ' + range + '.');
        for (const item of p.recent || []) {
          const row = add(list,'a','','person-turn');
          row.href = base + '/scroll?turn=' + encodeURIComponent(item.turn);
          add(row,'small',join([label(p,item.via_ai),stamp(item.latest)]));
          if (item.preview) add(row,'div',item.preview);
          add(row,'span','Open in Dialog →');
        }
      }
      if (p.posts?.length) {
        add(list,'h3','Whiteboard','people-group');
        for (const post of p.posts) {
          const row = add(list,'a',post.title || 'Whiteboard item','entry-row');
          row.href = base + '/entries/' + post.id + '?board=tc';
          add(row,'small',join([label(p,post.via_ai),stamp(post.latest)]));
        }
      }
    }
    function show() {
      document.title = title;
      nav.replaceChildren();
      nav.hidden = true;
      list.replaceChildren();
      if (location.hash.startsWith('#person-')) {
        const person = people.find(p => href(p) === location.hash);
        if (person) profile(person);
        else {
          add(list,'p','This person is no longer listed.');
          add(list,'a','All people').href = '#all';
        }
      } else overview();
      $('workspace').scrollTop = 0;
    }
    window.addEventListener('hashchange', () => { if (data) show(); });
    await load();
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
