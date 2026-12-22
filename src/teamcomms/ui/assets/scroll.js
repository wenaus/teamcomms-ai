'use strict';
(() => {
  const $ = id => document.getElementById(id);
  const main = document.querySelector('main');
  const feed = document.body.dataset.feed;
  const privateConfig = document.querySelector('meta[name=scroll-compose]');
  const pageTitle = document.title;
  history.scrollRestoration = 'manual';
  let step = history.state?.scrollStep || 0, lastStep = step, saveTimer;
  const stops = new Map();
  const oldURLs = new Map();
  let tabKey;
  // Visits from earlier Scroll versions have URLs but no saved labels.
  if (window.navigation?.currentEntry) {
    const first = navigation.currentEntry.index - step;
    for (const entry of navigation.entries()) {
      const index = entry.index - first;
      if (index < 0 || !entry.sameDocument || !entry.url) continue;
      const url = new URL(entry.url);
      if (url.pathname !== location.pathname) continue;
      const state = entry.getState();
      if (state?.scrollStep === index && state.scrollLabel) stops.set(index, state.scrollLabel);
      else oldURLs.set(index, url.searchParams);
      lastStep = Math.max(lastStep, index);
    }
  } else {
    // Browsers without the Navigation API cannot enumerate earlier URLs.
    // Retain just this tab's labels, never the dialog text.
    tabKey = history.state?.scrollTrail || 'scroll-' + Date.now();
    history.replaceState({...history.state, scrollTrail:tabKey}, '');
    try {
      for (const [index, label] of JSON.parse(sessionStorage.getItem(tabKey) || '[]')) {
        stops.set(index, label);
        lastStep = Math.max(lastStep, index);
      }
    } catch { /* Storage may be disabled. In-page navigation still works. */ }
  }
  let reading = null;
  let rows = [], selected = new Set(), names = new Map(), unfolded = new Set();
  let pinned = new Set();
  const composer = window.scrollComposer?.({
    noticeChanged: () => showTagRow(),
    refresh: () => load('poll'),
    resize: () => { if (follow && !after) main.scrollTop = main.scrollHeight; },
  });
  const sessionButtons = new Map();
  let sessionChoices = null;
  const markdown = new WeakMap();
  const shownCards = ':scope > article, :scope > details[open] > article';
  let expandAll = false, exceptions = new Set();
  const canCollapse = () => expandAll || exceptions.size > 0 || unfolded.size > 0;
  let before = false, after = false, follow = false, busy = false, epoch = 0, pending = 0;
  let latest = 0, watchFrom = '', opened = 0;
  const recovered = document.createElement('button');
  recovered.type = 'button';
  recovered.hidden = true;
  $('refresh').after(recovered);
  function earlierArrivals(items = []) {
    recovered.hidden = !items.length;
    if (!items.length) return;
    const [id, stamp] = items[0];
    recovered.textContent = items.length + ' earlier ' + (items.length === 1 ? 'update' : 'updates');
    recovered.title = 'Go to the earliest update · ' + new Date(stamp * 1000).toLocaleString();
    recovered.onclick = () => navigate(address(id, query));
  }
  let total = null;
  let distilled = true, query = '', days = 1, focus = '';
  let match = '';
  let searchAny = false;
  let returnTo = '';
  const node = (tag, text, cls) => {
    const n = document.createElement(tag);
    if (text !== undefined) n.textContent = text;
    if (cls) n.className = cls;
    return n;
  };
  const link = (title, url) => {
    const a = node('a', title);
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    return a;
  };
  let subject = '';
  function go({topic, first, turn, hours, start, until}) {
    const target = new URL(first ? address(turn, '', selected, false, {topic}) :
      address('', start ? query : ''), location.href);
    const p = target.searchParams;
    p.delete('interval');
    if (!first) {
      p.delete('start');
      p.delete('hours');
    }
    p.delete('until');
    if (hours) p.set('hours', hours);
    if (start) p.set('start', start);
    if (until) p.set('until', until);
    if (first) p.set('interval', first);
    navigate(target.pathname + (p.size ? '?' + p : ''));
  }
  const topicUI = window.scrollTopics?.({
    node, link, go, readingTime,
    refreshLinks: artifacts,
    resized() { if (follow) tail(); },
    open: id => {
      const streams = [...selected].filter(s => !['board', 'teamcomms'].includes(names.get(s)?.kind));
      navigate(address('', '', id ? streams : selected, false, {topic:id}));
    },
    reload(reset) {
      if (reset) history.replaceState(history.state, '', address('', query));
      else remember();
      restore();
    },
    report(message) { $('error').textContent = message; $('error').hidden = false; }
  });
  const timeline = topicUI?.timeline || window.dialogTimeline?.({node, go});
  let tag = '';
  const tagRow = node('div', undefined, 'band');
  tagRow.id = 'tag-row';
  tagRow.hidden = true;
  const tagButtons = node('div');
  const tagLabel = node('span', 'Tags');
  tagRow.append(tagLabel, tagButtons);
  if (composer?.notice) tagRow.append(composer.notice);
  function showTagRow() {
    tagLabel.hidden = tagButtons.hidden = !tagCounts;
    tagRow.hidden = !tagCounts && (!composer?.notice || composer.notice.hidden);
  }
  $('topic-row')?.after(tagRow);
  let tagSignature;
  function showCounts(counts) {
    tagCounts = counts;
    showTagRow();
    if (!counts) return;
    const signature = JSON.stringify([tag, counts]);
    if (tagSignature === signature) return;
    tagSignature = signature;
    const pills = counts.map(({tag:label, count}) => {
      const pill = node('button', label + ' · ' + count.toLocaleString(), 'turn-tag');
      pill.dataset.tag = label;
      pill.setAttribute('aria-pressed', label === tag);
      pill.title = label === tag ? 'Clear the tag filter' : 'Filter this view by ' + label;
      pill.onclick = () => filterTag(label);
      return pill;
    });
    tagButtons.replaceChildren(...(pills.length ? pills : [node('span', 'No tags in this selection')]));
    tagBusy();
  }
  const tagLine = node('div');
  tagLine.id = 'tag-line';
  tagLine.hidden = true;
  $('bands').append(tagLine);
  let tagHome, tagRequest, tagCounts, topicData;
  function tagBusy() {
    for (const pill of tagButtons.children) {
      if (tagRequest && pill.dataset.tag === (tagRequest.value || tag)) pill.setAttribute('aria-busy', 'true');
      else pill.removeAttribute('aria-busy');
    }
    if (tagRequest) main.setAttribute('aria-busy', 'true');
    else main.removeAttribute('aria-busy');
  }
  function cancelTag() {
    if (!tagRequest) return;
    tagRequest.controller.abort();
    tagRequest = null;
    tagBusy();
  }
  async function filterTag(value) {
    const next = value && value !== tag ? value : '';
    const repeated = tagRequest?.value === next;
    cancelTag();
    if (repeated) return;
    if (!next && tagHome) {
      // Keep one unfiltered view in this tab only, including the loaded
      // earlier pages, expansion state and precise reading position.
      navigate(tagHome.url);
      return;
    }
    // Change history and replace the current page only when the new one
    // arrives. A second click can cancel or supersede this request.
    const controller = new AbortController();
    tagRequest = {value:next, controller};
    tagBusy();
    try {
      const res = await fetch(feed + '?' + feedParams(next), {
        cache:'no-store', redirect:'error', signal:controller.signal,
      });
      if (!res.ok) throw Error();
      const data = await res.json();
      if (controller.signal.aborted) return;
      const url = address(focus, query, selected, true);
      if (!tag) tagHome = {url, page:{
        turns:rows, before, after, total, tagCounts, topics:topicData,
        sessions:Object.fromEntries(names), sessionChoices, restored:true,
      }};
      const p = new URLSearchParams(url.split('?')[1] || '');
      for (const k of ['at', 'offset', 'match', 'turn']) p.delete(k);
      if (next) p.set('tag', next); else p.delete('tag');
      navigate(location.pathname + (p.size ? '?' + p : ''), false, data);
    } catch {
      if (controller.signal.aborted) return;
      $('error').textContent = 'Could not change the tag filter. Try again.';
      $('error').hidden = false;
    } finally {
      if (tagRequest?.controller === controller) cancelTag();
    }
  }
  function showTag(value) {
    tag = value;
    tagLine.hidden = !tag;
    if (!tag) return;
    const clear = node('button', 'Clear');
    clear.title = 'Clear the tag filter';
    clear.onclick = () => filterTag('');
    tagLine.replaceChildren(node('span', 'Tag'), node('strong', tag), clear);
  }
  const openedNotes = new Set();
  function reportMissingTopic() {
    const clear = node('button', 'Show all dialog');
    clear.onclick = () => navigate(address('', '', [], false, {topic:''}));
    $('error').replaceChildren('Topic or turn unavailable. ', clear);
    $('error').hidden = false;
  }
  function pin(id) {
    if (id === null || !selected.has(id) || pinned.has(id)) return;
    pinned.add(id);
    saveStop(address(focus, query, selected, true));
    sessions();
  }
  function sessionButton(text, id, href = '') {
    // Keep the click target in place across the first click's feed refresh.
    let b = sessionButtons.get(id);
    if (!b) {
      b = node(href ? 'a' : 'button');
      if (href) {
        b.href = href;
        b.className = 'board-selector';
        b.onkeydown = e => {
          if (e.key === ' ') {
            e.preventDefault();
            if (!e.repeat) b.dispatchEvent(new MouseEvent('click', {cancelable:true, shiftKey:e.shiftKey}));
          }
        };
      }
      sessionButtons.set(id, b);
      b.onclick = e => {
        if (href) {
          if (e.metaKey || e.ctrlKey || e.altKey || e.button !== 0) return;
          e.preventDefault();
        }
        if (e.detail > 1) return;
        if (id === null) {
          if (selected.size) navigate(address('', query, []));
        } else if (pinned.has(id)) {
          navigate(address('', query, [...selected].filter(s => s !== id)));
        } else if (!selected.has(id) || selected.size > pinned.size + 1) {
          navigate(address('', query, [...pinned, id]));
        }
        if (e.shiftKey) pin(id);
      };
      b.ondblclick = e => { if (!href || !(e.metaKey || e.ctrlKey || e.altKey)) pin(id); };
    }
    b.textContent = text;
    b.setAttribute(href ? 'aria-current' : 'aria-pressed', id === null ? !selected.size : selected.has(id));
    b.classList.toggle('pinned', pinned.has(id));
    b.classList.toggle('unread', !!names.get(id)?.unread);
    return b;
  }
  const tail = () => { main.scrollTop = main.scrollHeight; };
  function syncFollow() {
    // scrollTop can be fractional, while the two heights are integers.
    follow = !query && !after && main.scrollHeight - main.clientHeight - main.scrollTop <= 1;
    if (follow) pending = 0;
  }
  function address(turn = '', q = '', sessions = selected, save = false, options = {}) {
    const {windowDays = days, any = searchAny, from = save ? returnTo : '', pins = pinned} = options;
    const p = new URLSearchParams();
    timeline?.parameters(p, save);
    const topic = options.topic ?? subject;
    if (tag && ![...sessions].some(s => ['board', 'teamcomms'].includes(names.get(s)?.kind)))
      p.set('tag', tag);
    if (topic && ![...sessions].some(s => ['board', 'teamcomms'].includes(names.get(s)?.kind)))
      p.set('topic', topic);
    if (period?.value === 'week') p.set('period', 'week');
    for (const s of sessions) p.append(pins.has(s) ? 'pin' : 'session', s);
    if (from) p.set('from', from);
    if (any && p.size && (q || save)) p.set('scope', 'any');
    if (q) p.set('q', q);
    if (windowDays !== null && (q || windowDays !== 1)) p.set('days', windowDays);
    if (turn) p.set('turn', turn);
    if (!distilled) p.set('view', 'all');
    if (expandAll) p.set('open', 'all');
    if (save) {
      if (q && match) p.set('match', match);
      const a = !follow && capture();
      if (a) {
        p.set('at', a.id.replace(/^turn-/, ''));
        const offset = Math.round(main.getBoundingClientRect().top - a.y);
        if (offset) p.set('offset', offset);
      }
      if (exceptions.size || (turn && !expandAll))
        p.set(expandAll ? 'closed' : 'open', [...exceptions].join(','));
      if (unfolded.size) p.set('groups', [...unfolded].join(','));
    }
    return location.pathname + (p.size ? '?' + p : '');
  }
  function searchDays(params) {
    if (privateConfig && !params.has('days')) return null;
    const value = Number(params.get('days') ?? 1);
    return Number.isSafeInteger(value) && value >= 0 ? value : 1;
  }
  function stopLabel(params) {
    const ids = [...params.getAll('pin'), ...params.getAll('session')];
    const sessions = [topicUI?.name(params.get('topic')), ...ids.map(id => names.get(id)?.name || id)]
      .filter(Boolean).join(', ') || 'All';
    const q = params.get('q');
    if (q) {
      const scope = params.get('scope') === 'any' ? 'Any' : sessions;
      const days = searchDays(params);
      return scope + ' · “' + q + '” · ' + (days === null ? 'selected range' : days ? days + 'd' : 'all days');
    }
    const turn = params.get('turn') || params.get('at');
    if (!turn) return sessions + ' · Live';
    const el = $('turn-' + turn) || (turn.startsWith('gap-') ? $(turn) : null);
    const stamp = (el?.closest('article') || el)?.querySelector('.meta time');
    return sessions + ' · ' + (stamp?.firstChild.textContent || 'Earlier dialog');
  }
  function saveStop(url) {
    if (location.pathname + location.search !== url)
      history.replaceState(history.state, '', url);
    const label = stopLabel(new URLSearchParams(location.search));
    document.title = pageTitle + ' · ' + label;
    if (stops.get(step) !== label) {
      stops.set(step, label);
      if (tabKey) {
        try { sessionStorage.setItem(tabKey, JSON.stringify([...stops])); } catch { /* In memory only. */ }
      }
    }
    if (window.navigation?.currentEntry && navigation.currentEntry.getState()?.scrollLabel !== label)
      navigation.updateCurrentEntry({state:{scrollStep:step, scrollLabel:label}});
  }
  function remember() {
    clearTimeout(saveTimer);
    if (!rows.length) return;
    saveStop(address(focus, query, selected, true));
  }
  function navigate(url, search = false, ready = null) {
    remember();
    if (location.pathname + location.search === url) return;
    history.pushState({scrollStep: ++step, search, scrollTrail:tabKey}, '', url);
    for (const index of stops.keys()) if (index >= step) stops.delete(index);
    for (const index of oldURLs.keys()) if (index >= step) oldURLs.delete(index);
    lastStep = step;
    restore(ready);
  }
  function liveStatus() {
    $('live').setAttribute('aria-pressed', follow && !timeline?.fixed());
    const label = follow || !latest ? 'Live' : ago(latest);
    $('live-label').textContent = timeline?.label(label) || label;
    $('pending').textContent = pending ? ' +' + pending : '';
    $('live').title = 'Choose time range or return to live dialog';
  }
  function status() {
    liveStatus();
    const more = before || after;
    const known = more && total > rows.length;
    const quantity = known ? rows.length + ' of ' + total.toLocaleString() : rows.length;
    const single = !more && rows.length === 1;
    $('count').textContent = !rows.length && busy ? 'Loading…' :
      quantity + (query ? (single ? ' match' : ' matches') : (single ? ' turn' : ' turns')) +
      (more && !known ? ' loaded' : '');
    $('count').title = query ? 'Matching turns loaded' : 'Loaded turns, including grouped and filtered turns';
    $('matches').hidden = !query || (rows.length < 2 && !before && !after);
    $('previous-match').disabled = !before && match === rows[0]?.id;
    $('next-match').disabled = !after && match === rows.at(-1)?.id;
    $('older').hidden = !before;
    $('newer').hidden = !after;
    $('resume').hidden = !focus || !history.state?.search;
    $('back').disabled = step === 0;
    $('forward').disabled = step >= lastStep;
    $('distilled').setAttribute('aria-pressed', distilled);
    $('collapse').textContent = canCollapse() ? 'Collapse' : 'Expand';
    $('collapse').setAttribute('aria-expanded', canCollapse());
    $('copy-all').disabled = !$('turns').querySelector(shownCards);
  }
  function ago(stamp) {
    const seconds = Math.floor(Date.now() / 1000 - stamp);
    if (seconds < 60) return 'now';
    if (seconds < 3600) return Math.floor(seconds / 60) + 'm ago';
    if (seconds < 86400) return Math.floor(seconds / 3600) + 'h ago';
    return Math.floor(seconds / 86400) + 'd ago';
  }
  function ageLabel(stamp, tag = 'span') {
    const el = node(tag, ago(stamp), 'age');
    el.dataset.stamp = stamp;
    return el;
  }
  function updateAges() {
    liveStatus();
    for (const el of document.querySelectorAll('#bands time.age, .meta time > .age')) {
      const label = ago(el.dataset.stamp);
      if (el.textContent !== label) el.textContent = label;
    }
  }
  function teamRow(id, all, people = []) {
    const stream = $('team-stream');
    // Keep the same button under the pointer throughout a double click.
    if (stream.firstChild !== all) stream.replaceChildren(all);
    $('people-label').hidden = !people.length;
    $('people').replaceChildren(...people.map(person => {
      const button = node(person.turn ? 'button' : 'span', person.name);
      const when = new Date(person.latest * 1000);
      if (person.online) {
        button.classList.add('online');
        button.append(' · ' + person.online);
        button.title = person.online + (person.online === 1 ? ' session online' : ' sessions online');
        button.setAttribute('aria-label', person.name + ' · ' + button.title);
      } else {
        const age = ageLabel(person.latest, 'time');
        age.dateTime = when.toISOString();
        button.append(' ', age);
        button.title = 'Last seen · ' + when.toLocaleString();
      }
      if (!person.turn) {
        button.title += '\nNo contribution this week';
        return button;
      }
      button.title += '\nGo to last contribution · ' + new Date((person.contributed || person.latest) * 1000).toLocaleString();
      button.onclick = () => {
        const streams = selected.has(id) ? selected : [...pinned, id];
        navigate(address(person.turn, '', streams), Boolean(query));
      };
      return button;
    }));
  }
  const boards = document.querySelector('meta[name="scroll-board"]');
  const tc = JSON.parse(document.querySelector('meta[name="teamcomms-config"]')?.content || 'null');
  async function boardAPI(path, data) {
    const csrf = await fetch(tc.csrf_url, {cache:'no-store', redirect:'error'});
    if (!csrf.ok) throw Error('Sign in again to save a copy.');
    const {header_name, token} = await csrf.json();
    if (!/^X-[A-Za-z0-9-]+$/.test(header_name) || typeof token !== 'string') throw Error('Browser verification failed.');
    const response = await fetch(tc.prefix + path, {
      method:'POST', redirect:'error', headers:{'Content-Type':'application/json',[header_name]:token},
      body:JSON.stringify(data)
    });
    const result = await response.json();
    if (!response.ok || result.error) throw Error(result.error || 'Unable to save copy.');
    return result;
  }
  function copyTurn(text, shared, source) {
    editBoardItem({
      heading:shared ? 'Copy to Whiteboard' : 'Save to My board',
      audience:shared ? 'Visible to the team' : 'Private',
      submit:shared ? 'Publish to team' : 'Save', content:text,
      draftKey:[tc.user, source, shared].join(':'),
      preview:async content => (await boardAPI('/api/entries/render', {content})).html,
      save:draft => shared ? createBoardItem(boardAPI, draft) :
        boardAPI('/api/my-board', {action:'create', id:draft.key, title:boardTitle(draft), content:draft.content}),
      saved:result => {
        const target = shared ? '/entries/' + result.entry_id + '?board=tc' : '/my-board/' + result.id;
        boardResult(shared ? 'Published to Whiteboard' : 'Saved to My board', link('Open',tc.prefix + target));
      }
    });
  }
  // Keep the highlight for this visit. Only acknowledge visible items after
  // the reader has had time to see them, even when several streams are pinned.
  const seenThisVisit = new Map();
  const visibleSince = new Map();
  let savingSeen = false;
  async function markVisible() {
    if (!boards?.dataset.seen || savingSeen) return;
    if (!document.hasFocus() || document.hidden || $('board-editor').open) {
      visibleSince.clear();
      return;
    }
    const box = main.getBoundingClientRect();
    const now = performance.now();
    const viewed = {};
    for (const row of rows) {
      if (!row.unread || seenThisVisit.get(row.id) === row.unread) continue;
      const rect = $('turn-' + row.id)?.getBoundingClientRect();
      if (!rect || !rect.height || rect.bottom < box.top + 12 || rect.top > box.bottom - 12) {
        visibleSince.delete(row.id);
        continue;
      }
      if (!visibleSince.has(row.id)) visibleSince.set(row.id, now);
      if (now - visibleSince.get(row.id) >= 800) viewed[row.id] = row.unread;
      if (Object.keys(viewed).length === 100) break;
    }
    if (!Object.keys(viewed).length) return;
    savingSeen = true;
    try {
      const response = await fetch(boards.dataset.seen, {method:'POST', credentials:'same-origin',
        redirect:'error', headers:{'X-CSRFToken':boards.dataset.csrf, 'Content-Type':'application/json'},
        body:JSON.stringify(viewed)});
      if (response.ok) {
        for (const [id, stamp] of Object.entries(viewed)) seenThisVisit.set(id, stamp);
      }
    } catch { /* Leave unseen until a later successful update. */ }
    finally { savingSeen = false; }
  }
  if (boards?.dataset.seen) setInterval(markVisible, 500);
  const destinations = () => Array.from(names).filter(([, s]) => s.kind === 'board');
  function boardButtons() {
    if (!boards) return;
    const list = $('boards');
    const options = destinations();
    $('board-label').hidden = list.hidden = !options.length;
    const active = [];
    for (const [index, [id, s]] of options.entries()) {
      const button = sessionButton(s.name, id, boardPath(id));
      if (s.latest) button.append(' ', ageLabel(s.latest, 'time'));
      if (list.children[index] !== button) list.insertBefore(button, list.children[index] || null);
      if (selected.has(id)) active.push(id);
    }
    const bar = $('board-summary');
    bar.hidden = !active.length;
    bar.replaceChildren();
    for (const id of active) {
      const s = names.get(id);
      const section = node('section');
      const title = node('a', s.name);
      title.title = 'Open the full board';
      title.href = boardPath(id);
      title.onclick = e => {
        if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        navigate(boardPath(id));
      };
      const add = node('button', 'New item', 'new-note');
      add.onclick = () => compose(id);
      section.append(title, add);
      if (s.count != null) section.append(node('span', s.count + (s.count === 1 ? ' entry' : ' entries')));
      if (s.lastEntry) {
        const last = node('span', 'Latest entry ');
        last.append(ageLabel(s.lastEntry, 'time'));
        section.append(last);
      }
      bar.append(section);
    }
  }
  function boardPath(id, turn) {
    const params = new URLSearchParams({session:id});
    if (turn) params.set('turn', turn);
    return location.pathname + '?' + params;
  }
  let boardTimer;
  function boardResult(message, ...actions) {
    const banner = $('board-result');
    banner.replaceChildren(message, ...actions);
    banner.style.top = main.getBoundingClientRect().top + 'px';
    banner.hidden = false;
    clearTimeout(boardTimer);
    boardTimer = setTimeout(() => { banner.hidden = true; }, 3000);
  }
  let boardOpener;
  function closeBoardMenu() {
    if (!boardOpener) return;
    const opener = boardOpener;
    boardOpener = null;
    $('board-menu').hidePopover();
    opener.setAttribute('aria-expanded', 'false');
    if (document.activeElement === opener) opener.blur();
  }
  document.addEventListener('pointerdown', e => {
    if (boardOpener && !boardOpener.contains(e.target) && !$('board-menu').contains(e.target))
      closeBoardMenu();
  });
  document.addEventListener('keydown', e => {
    if (boardOpener && e.key === 'Escape') {
      e.preventDefault();
      closeBoardMenu();
    }
  });
  main.addEventListener('scroll', closeBoardMenu);
  window.addEventListener('resize', closeBoardMenu);
  function boardMenu(button, source, text, parts, withMetadata) {
    const menu = $('board-menu');
    const same = boardOpener === button;
    closeBoardMenu();
    if (same) return;
    boardOpener = button;
    button.setAttribute('aria-expanded', 'true');
    menu.replaceChildren();
    const clipboard = node('button', 'To clipboard');
    clipboard.title = 'Copy turn with speaker, session, time and labels';
    bindCopy(clipboard, () => {
      closeBoardMenu();
      return withMetadata();
    }, () => boardResult('Copied to clipboard'));
    menu.append(clipboard);
    if (tc) {
      for (const [label, shared] of [['Save to My board…', false], ['Copy to Whiteboard…', true]]) {
        const action = node('button',label);
        action.onclick = () => { closeBoardMenu(); copyTurn(text, shared, source.id); };
        menu.append(action);
      }
    }
    for (const [id, s] of (tc ? [] : destinations())) {
      if (id === source?.session) continue;
      const item = node('button', source ? 'To ' + s.name : s.name);
      item.onclick = async () => {
        closeBoardMenu();
        if (source && id === '_myboard') {
          button.disabled = true;
          try {
            const saved = await saveNote({origin:source.id, parts:parts.map(p => p.id), title:source.boardTitle, text});
            const anchor = capture();
            for (const part of parts) {
              part.boardLinks ||= [];
              if (!part.boardLinks.some(link => link.id === saved.id))
                part.boardLinks.push({id:saved.id, board:id});
            }
            draw(anchor);
            const show = node('button', 'Show');
            show.onclick = () => navigate(address(saved.id, '', [id], false, {pins:new Set()}));
            boardResult('Added to My board', show);
          } catch (e) {
            $('error').textContent = e.message;
            $('error').hidden = false;
          } finally { button.disabled = false; }
        } else compose(id, text, null, source, parts);
      };
      menu.append(item);
    }
    if (source?.canDelete) {
      const remove = node('button', 'Delete', 'delete-note');
      remove.onclick = async () => {
        closeBoardMenu();
        if (source.session === '_tcboard') {
          // The team site confirms and enforces the signed-in user's rights.
          const url = new URL(source.boardUrl);
          url.searchParams.set('action', 'delete');
          window.open(url.href, '_blank', 'noopener,noreferrer');
          return;
        }
        const name = names.get(source.session).name;
        if (!confirm('Delete this item from ' + name + '? The source stays intact.')) return;
        try {
          await saveNote({action:'delete', confirmed:true, id:source.id, revision:source.revision});
          const next = address('', query);
          if (next === location.pathname + location.search) restore();
          else navigate(next);
          boardResult('Deleted from ' + name);
        } catch (e) {
          $('error').textContent = e.message;
          $('error').hidden = false;
        }
      };
      menu.append(remove);
    }
    const rect = button.getBoundingClientRect();
    menu.showPopover();
    menu.style.left = Math.max(4, Math.min(rect.left, innerWidth - menu.offsetWidth - 6)) + 'px';
    menu.style.top = (rect.bottom + menu.offsetHeight < innerHeight ? rect.bottom : rect.top - menu.offsetHeight) + 'px';
    menu.firstChild?.focus();
  }
  async function saveNote(body) {
    const response = await fetch(boards.content, {
      method:'POST', credentials:'same-origin', redirect:'error',
      headers:{'X-CSRFToken':boards.dataset.csrf, 'Content-Type':'application/json'},
      body:JSON.stringify(body)
    });
    const result = await response.json();
    if (!response.ok) throw Error(result.error || 'Could not save this item.');
    return result;
  }
  // The sites isolate their windows. Deliver the signed-in save receipt back
  // through a short-lived channel on this origin, without an opener.
  const receipt = new URLSearchParams(location.hash.slice(1));
  if (receipt.has('boardReceipt')) {
    history.replaceState(history.state, '', location.pathname + location.search);
    const channel = new BroadcastChannel('tc-board-' + receipt.get('boardReceipt'));
    channel.onmessage = () => { channel.close(); window.close(); };
    channel.postMessage({entry:receipt.get('entry')});
    setTimeout(() => channel.close(), 5000);
  }
  async function reviewOnTeam(draft, editing, source, parts, status, anchor = $('be-status')) {
    const url = new URL(boards.dataset.team);
    const popup = window.open('about:blank', '_blank', 'popup,width=830,height=760');
    if (!popup) throw Error('Allow the TeamComms window to open, then try again.');
    popup.opener = null;
    const nonce = crypto.randomUUID();
    const payload = new URLSearchParams({receipt:nonce, key:draft.key});
    if (draft.comment) {
      payload.set('comment', draft.comment);
      if (draft.comment === 'post') payload.set('draft', draft.content);
      else payload.set('commentRevision', draft.commentRevision);
    } else if (draft.remove) payload.set('delete', '1');
    else if (draft.restore) payload.set('restore', draft.restore);
    else if (draft.labelsOnly) payload.set('labelsOnly', '1');
    else {
      payload.set('draft', draft.content);
      payload.set('title', draft.title);
    }
    if (draft.labels && !draft.restore) payload.set('labels', JSON.stringify(draft.labels));
    if (editing) {
      payload.set('entry', editing.teamEntry);
      payload.set('revision', editing.boardVersion);
    }
    try {
      if (source) {
        const result = await saveNote({teamDraft:true, origin:source.id, parts:parts.map(p => p.id)});
        payload.set('ref', result.reference);
      }
    } catch (error) { popup.close(); throw error; }
    url.hash = payload.toString();
    const channel = new BroadcastChannel('tc-board-' + nonce);
    status('Awaiting team confirmation');
    return new Promise((resolve, reject) => {
      // COOP also makes popup.closed true during normal sign-in.
      const back = node('button', 'Resume editing');
      const finish = () => { channel.close(); back.remove(); };
      back.onclick = () => { finish(); reject(Error('')); };
      anchor.after(back);
      channel.onmessage = ({data}) => {
        channel.postMessage('received');
        finish();
        if (data?.entry && /^[0-9a-f-]{36}$/.test(data.entry)) resolve(data);
        else reject(Error(''));
      };
      popup.location.replace(url.href);
    });
  }
  function commentButton(row) {
    const button = node('button', 'Comments · ' + (row.commentCount || 0), 'board-link');
    const shared = row.session === '_tcboard';
    button.onclick = () => window.boardComments(row, {
      shared, user:boards.dataset.user,
      read:offset => saveNote({action:'comments', id:row.id, offset}),
      preview:async text => (await saveNote({action:'preview', text})).html,
      change:(body, info) => {
        if (!shared) return saveNote({...body, id:row.id, confirmed:true, revision:row.revision});
        return reviewOnTeam({key:body.key || crypto.randomUUID(), content:body.text,
          comment:body.comment || 'post', commentRevision:body.commentRevision},
          row, null, null, text => { info.textContent = text; }, info);
      },
      update:count => {
        row.commentCount = count;
        button.textContent = 'Comments · ' + count;
      }
    });
    return button;
  }
  function classification(id, item) {
    return {
      initial:item?.labels || {topic:'',tags:[]},
      team:id === '_tcboard',
      choices:() => saveNote({action:'label_choices', board:id})
    };
  }
  function labelRow(row, top) {
    const group = node('span');
    top.append(group);
    const config = classification(row.session, row);
    const shared = row.session === '_tcboard';
    window.boardLabels(group, config.initial, {...config,
      apply:async (labels, info) => {
        const result = shared ? await reviewOnTeam({key:crypto.randomUUID(), labels, labelsOnly:true},
          row, null, null, text => { info.textContent = text; }, info) :
          await saveNote({action:'labels', id:row.id, revision:row.revision, labels});
        row.labels = labels;
        row.boardVersion = result.version || row.boardVersion + 1;
        if (result.revision) row.revision = result.revision;
        draw(capture());
        boardResult('Saved · v' + row.boardVersion);
      }
    });
  }
  function compose(id, text = '', editing = null, source, parts, openHistory = false) {
    const shared = id === '_tcboard';
    const title = editing?.boardTitle || source?.boardTitle || '';
    const board = names.get(id).name;
    const revision = shared ? editing?.boardVersion : editing?.revision;
    editBoardItem({
      heading:board + (editing ? ' · Edit item' : ' · New item'),
      audience:shared ? 'Visible to the team' : 'Private',
      submit:shared ? (editing ? 'Review changes…' : 'Review & publish…') : 'Save',
      title, revision, limit:shared ? 40000 : null,
      classification:classification(id, editing),
      remove:editing?.canDelete ? {
        confirm:dirty => shared ? !dirty || confirm('Discard your draft if the team deletion is confirmed?') :
          confirm('Delete this item from My board?' + (dirty ? ' Your unsaved changes will also be discarded.' : '') +
            ' The source stays intact.'),
        run:status => shared ? reviewOnTeam({remove:true, key:crypto.randomUUID()}, editing, null, null, status) :
          saveNote({action:'delete', id:editing.id, revision, confirmed:true}),
        done:() => {
          const next = address('', query);
          if (next === location.pathname + location.search) restore();
          else navigate(next);
          boardResult('Deleted from ' + board);
        }
      } : null,
      versions:editing ? {
        number:editing.boardVersion, open:openHistory,
        confirmRestore:shared ? null : number => confirm('Restore v' + number + ' as v' +
          (editing.boardVersion + 1) + ' on My board? All versions will remain available.'),
        read:query => saveNote({...query, id:editing.id}),
        url:shared ? number => {
          const href = new URL(boards.dataset.team);
          href.pathname += '/' + editing.teamEntry;
          href.search = '?revision=' + number;
          return href.href;
        } : null
      } : null,
      content:text,
      draftKey:[boards.dataset.user, id, editing?.id || source?.id || 'new', revision].join(':'),
      preview:async value => (await saveNote({action:'preview', text:value})).html,
      save:(draft, status) => shared ? reviewOnTeam(draft, editing, source, parts, status) :
        saveNote(draft.restore ?
          {action:'restore', confirmed:true, number:draft.restore, id:editing.id, revision} :
          {text:draft.content, title:draft.title, labels:draft.labels, id:editing?.id, revision}),
      saved:result => {
        if (shared) {
          const href = new URL(boards.dataset.team);
          href.pathname += '/' + result.entry;
          href.search = '?board=tc';
          boardResult(editing ? 'Changes saved' : 'Published to TC board', link('Open', href.href));
          return;
        }
        const target = address(result.id, '', [id], false, {pins:new Set()});
        if (target === location.pathname + location.search) restore();
        else navigate(target);
        if (result.version) boardResult('Saved to My board · v' + result.version);
      }
    });
  }
  let sessionStates = new Map();
  function updateSessionStates(targets) {
    const states = new Map();
    for (const s of targets || []) {
      // A display name may span multiple native sessions. Any active one
      // means working. Grey the group only if none of them is responsive.
      for (const id of [s.name, s.native_id]) {
        if (!id) continue;
        const previous = states.get(id);
        if (previous === 'active') continue;
        if (s.state === 'unresponsive' && previous) continue;
        if (!previous || previous === 'unresponsive' || s.state === 'active') states.set(id, s.state || 'unknown');
        else if (previous !== s.state) states.set(id, 'unknown');
      }
    }
    const changed = states.size !== sessionStates.size ||
      [...states].some(([id, value]) => sessionStates.get(id) !== value);
    sessionStates = states;
    return changed;
  }
  let teamMembers;
  const period = $('period');
  if (period) period.onchange = () => {
    const next = address('', '', [], false, {pins:new Set()});
    // navigate remembers the current selection before pushing its successor.
    period.value = new URLSearchParams(location.search).get('period') === 'week' ? 'week' : 'active';
    navigate(next);
  };
  function peopleBand(data) {
    if (!data.people) return;
    const directory = feed.replace(/\/api\/scroll$/, '/people');
    $('directory-link').href = directory;
    $('member-row').hidden = false;
    $('team-coverage').hidden = true;
    const signature = JSON.stringify(data.people);
    if (signature === teamMembers) return;
    teamMembers = signature;
    const members = [...data.people].sort((a,b) => (b.latest || 0) - (a.latest || 0));
    $('members').replaceChildren(...members.map(person => {
      const button = node('button', person.name);
      const active = person.sessions.map(s => s.name + ' · ' + s.host);
      button.classList.toggle('online', !!active.length);
      button.title = 'View ' + person.name + ' in People · ' + (active.length ? active.join(', ') : 'No online sessions');
      button.onclick = () => { location.href = directory + '#person-' + person.id; };
      if (person.turn) {
        const age = ageLabel(person.latest, 'time');
        age.dateTime = new Date(person.latest * 1000).toISOString();
        button.append(' ', age);
        button.title += '\nLast contribution' + (person.via_ai ? ' via AI' : '');
      } else {
        button.title += '\nNo recent dialog';
      }
      return button;
    }));
  }
  function sessions() {
    searchScope();
    const items = [sessionButton('All', null)];
    let hasTeam = false;
    const ids = sessionChoices || [...new Set([...names.keys(), ...selected])];
    const last = id => names.get(id)?.latest || 0;
    for (const id of ids.sort((a,b) => last(b) - last(a))) {
      const s = names.get(id) || {name:id,host:''};
      if (s.kind === 'board') continue;
      const team = s.kind === 'teamcomms';
      let label = s.name || id.slice(0, 8);
      if (s.listed === false && !selected.has(id)) continue;
      if (s.owner) label = s.owner + ' · ' + (s.name || s.client);
      const b = sessionButton(team ? 'All' : label, id);
      b.classList.toggle('online', !!s.online);
      b.classList.toggle('agent', s.kind === 'agent');
      b.title = team ? 'All TeamComms' : [s.kind === 'agent' && 'Agent', s.owner && s.name, s.host, id].filter(Boolean).join(' · ');
      const state = team ? null : sessionStates.get(id);
      const status = {active:'Working', idle:'Idle', unresponsive:'Unresponsive'}[state];
      if (status) {
        b.dataset.state = state;
        b.title += ' · ' + status;
      } else delete b.dataset.state;
      b.title += pinned.has(id) ? '\nPinned · click to remove' : '\nDouble-click or Shift+Enter to pin';
      if (s.latest) {
        const age = ageLabel(s.latest, 'time');
        const when = new Date(s.latest * 1000);
        age.dateTime = when.toISOString();
        b.title += '\nLast dialog turn ' + when.toLocaleString();
        b.append(' ', age);
      }
      if (team) {
        hasTeam = true;
        b.setAttribute('aria-label', 'All TeamComms');
        teamRow(id, b, s.people);
      } else items.push(b);
    }
    boardButtons();
    if (!hasTeam) {
      $('people-label').hidden = true;
      $('people').replaceChildren();
    }
    $('team-row').hidden = !hasTeam && $('boards').hidden && !$('clients');
    document.querySelector('#team-row > span:first-child').hidden = !hasTeam && !$('clients');
    $('team-stream').hidden = !hasTeam;
    const list = $('sessions');
    items.forEach((b, index) => {
      if (list.children[index] !== b) list.insertBefore(b, list.children[index] || null);
    });
    while (list.childElementCount > items.length) list.lastElementChild.remove();
  }
  function prepare(row) {
    // Only the shared renderer's sanitized result enters the template.
    const template = document.createElement('template');
    if (row.html) template.innerHTML = row.html;
    else template.content.append(row.text);
    const content = template.content;
    // Never fetch a resource merely because someone mentioned it in dialog.
    for (const img of content.querySelectorAll('img')) img.replaceWith(img.alt || '');
    for (const el of content.querySelectorAll('[style],[class]')) {
      el.removeAttribute('style');
      el.removeAttribute('class');
    }
    const refs = [];
    for (const a of content.querySelectorAll('a')) {
      const href = a.getAttribute('href');
      let url;
      try { if (href) url = new URL(href, location.href); } catch { /* leave the words */ }
      if (!url || !['https:', 'http:'].includes(url.protocol) || url.username || url.password ||
          !/^(https?:\/\/|\/(?!\/))/i.test(href)) {
        a.replaceWith(...a.childNodes);
        continue;
      }
      a.href = url.href;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      // A reader can select an existing destination by URL. An author can
      // supply a descriptive title directly in the Markdown link.
      const selectedTitle = row.scroll_links?.[href] || row.scroll_links?.[url.href] || a.title;
      a.title = url.href;
      const title = a.textContent.trim();
      const part = url.pathname.split('/').filter(Boolean).pop();
      const label = title && title !== href ? title : url.searchParams.get('entry_id') || part || url.host;
      refs.push({url:url.href, label, selectedTitle});
    }
    if (query) {
      const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
      const nodes = [];
      while (walker.nextNode()) nodes.push(walker.currentNode);
      for (const text of nodes) {
        const highlighted = document.createDocumentFragment();
        textWithHits(highlighted, text.data);
        text.replaceWith(highlighted);
      }
    }
    return {...row, refs, content};
  }
  function preview(content) {
    // Clip rendered text, keeping links and emphasis around the visible words.
    const hit = content.querySelector('mark');
    const range = document.createRange();
    range.selectNodeContents(content);
    if (hit) range.setEndBefore(hit);
    const start = hit ? Math.max(0, range.toString().length - 48) : 0;
    function trim(count, prefix) {
      const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const text = walker.currentNode;
        if (count < text.length) {
          range.selectNodeContents(content);
          if (prefix) range.setEnd(text, count);
          else range.setStart(text, count);
          range.deleteContents();
          break;
        }
        count -= text.length;
      }
    }
    if (start) {
      trim(start, true);
      content.prepend('…');
    }
    trim(600, false);
    return content;
  }
  function artifacts() {
    if (subject || topicUI?.overview(distilled)) return topicUI.showReferences();
    $('sources').classList.remove('artifact-details');
    const found = new Map();
    for (let i = rows.length - 1; i >= 0; --i) {
      const row = rows[i];
      if (fold(row)) continue;
      for (const ref of row.refs) {
        if (found.has(ref.url) || (distilled && !ref.selectedTitle)) continue;
        const a = link(ref.selectedTitle || ref.label, ref.url);
        a.title = [row.speaker, names.get(row.session)?.name, new Date(row.time * 1000).toLocaleString()]
          .filter(Boolean).join(' · ') + '\n' + ref.url;
        found.set(ref.url, a);
      }
    }
    $('sources').hidden = !found.size;
    $('links-label').title = 'Links in the loaded turns. Turn off Distilled to see them all.';
    $('links-label').textContent = distilled ? 'Selected links' : 'All links';
    $('links').replaceChildren(...found.values());
  }
  function routineUpdate(r) {
    // A reply sent during work can be a substantive answer. The recorder's
    // commentary phase alone says nothing about what the message means.
    if (r.role !== 'assistant' || r.phase === 'final' || r.text.length >= 380) return false;
    const text = r.text.trim();
    if (r.refs.length || /[?\n]/.test(text)) return false;
    return /^(?:I[’']ll|Let me) (?:check|inspect|verify|trace|review|read|test|run|compare|search|deploy|take a look)\b/i.test(text) ||
      /^(?:I[’']m )?(?:checking|inspecting|verifying|testing|running|deploying)\b/i.test(text);
  }
  function fold(r) {
    if (!distilled || query || r.tags?.length || r.session === '_messages' || r.id === focus || timeline?.boundary(r.id)) return false;
    // In an explicitly selected TeamComms stream, AI messages are part of the conversation.
    if (selected.has(r.session) && names.get(r.session)?.kind === 'teamcomms') return false;
    if (['user','human','gap'].includes(r.role)) return false;
    return r.ai_peer || ['system','harness'].includes(r.role) || routineUpdate(r);
  }
  function textWithHits(el, value) {
    const term = query.replace(/^"|"$/g, '');
    if (!term) { el.append(value); return; }
    const re = new RegExp(term.replace(/[.*+?^$()|[\]\\{}]/g, '\\$&'), 'gi');
    let pos = 0;
    for (const m of value.matchAll(re)) {
      el.append(value.slice(pos, m.index), node('mark', m[0]));
      pos = m.index + m[0].length;
    }
    el.append(value.slice(pos));
  }
  function joins(previous, next) {
    return distilled && !query && next && ['user', 'human'].includes(previous.role)
      && !previous.tags?.length && !next.tags?.length
      && !timeline?.boundary(previous.id) && !timeline?.boundary(next.id)
      && previous.topicEligible === next.topicEligible
      && JSON.stringify(previous.subjects) === JSON.stringify(next.subjects)
      && previous.role === next.role && previous.session === next.session
      && previous.session !== '_other' && previous.speaker === next.speaker
      && Math.abs(next.time - previous.time) <= 300;
  }
  function bindCopy(b, value, copied) {
    const label = b.textContent;
    let reset;
    b.onclick = async () => {
      const text = value();
      try {
        await navigator.clipboard.writeText(text);
        if (copied) return copied();
        b.textContent = 'Copied';
        clearTimeout(reset);
        reset = setTimeout(() => { b.textContent = label; }, 1500);
      } catch {
        window.prompt(b.title, text);
      }
    };
  }
  function copyButton(label, title, value) {
    const b = node('button', label, 'copy ' + label);
    b.title = title;
    bindCopy(b, value);
    return b;
  }
  function card(row, parts = [row], filtered = 0) {
    const article = node('article');
    article.dataset.role = row.role;
    article.classList.toggle('unread', !!row.unread);
    article.id = 'turn-' + row.id;
    const top = node('div', undefined, 'meta');
    const toggle = node('button');
    const name = names.get(row.session);
    const stream = name?.owner && /^teamcomms-ai-[0-9a-f]+$/i.test(name.name)
      ? [name.client, name.host].filter(Boolean).join(' · ') : name?.name || row.client;
    const label = [stream, row.source !== stream && row.source, row.topic].filter(Boolean).join(' · ');
    const meta = node('span', label);
    meta.title = [name?.owner && name.name, name?.host, row.client, row.session].filter(Boolean).join(' · ');
    if (parts.length > 1) {
      meta.append(' · ' + parts.length + ' turns');
      meta.title += '\nTurn off Distilled for individual turns and links';
    }
    const date = new Date(row.time * 1000);
    const day = date.toLocaleDateString('en-GB', {day:'numeric',month:'short'});
    const clock = date.toLocaleTimeString('en-GB', {hour:'2-digit',minute:'2-digit'});
    const stamp = node('time', day + ' ' + clock);
    stamp.dateTime = date.toISOString();
    stamp.append(' (', ageLabel(row.time), ')');
    stamp.title = date.toString();
    top.append(toggle);
    if (tc || (boards && (row.canDelete || destinations().some(([id]) => id !== row.session)))) {
      const menu = node('button', '☰', 'board-action');
      menu.title = row.role === 'note' ? 'Board actions' : 'Add to board';
      menu.setAttribute('aria-label', menu.title);
      menu.setAttribute('aria-controls', 'board-menu');
      menu.setAttribute('aria-expanded', 'false');
      menu.onclick = () => boardMenu(menu, source, fullText(), parts, withMetadata);
      top.append(menu);
    }
    const speaker = node('button', row.speaker);
    speaker.onclick = () => toggle.click();
    top.append(speaker);
    if (row.audience) top.append(node('span', '→ ' + row.audience));
    if (row.boardTitle) top.append(node('strong', row.boardTitle, 'board-item-title'));
    top.append(meta);
    topicUI?.decorate(article, top, parts);
    if (filtered) {
      const id = 'joined-' + row.id;
      const visible = unfolded.has(id);
      const show = node('button', (visible ? '▾ ' : '▸ ') + filtered + ' filtered turn' +
        (filtered === 1 ? '' : 's'), 'filtered');
      show.setAttribute('aria-expanded', visible);
      show.title = visible ? 'Join the messages again' : 'Show the original turns in order';
      show.onclick = () => {
        const anchor = capture();
        if (visible) unfolded.delete(id); else unfolded.add(id);
        draw(anchor);
        remember();
      };
      top.append(show);
    }
    top.append(stamp);
    const source = parts.find(part => part.id === focus) || row;
    const which = parts.length > 1 ? (source === row ? 'first turn' : 'linked turn') : 'turn';
    if (row.session === '_myboard' || row.teamTitle != null) {
      const edit = node('button', 'Edit');
      edit.onclick = () => compose(row.session, row.text, row);
      const versions = node('button', 'History · v' + row.boardVersion, 'board-link');
      versions.onclick = () => compose(row.session, row.text, row, null, null, true);
      top.append(edit, versions, commentButton(row));
    }
    if (row.origin) {
        const original = node('button', 'Source');
        original.onclick = () => navigate(address(row.origin, '', row.originBoard ? [row.originBoard] : [], false, {pins:new Set()}));
        top.append(original);
    }
    const isBoard = name?.kind === 'board';
    if (isBoard) {
      const shared = row.session === '_tcboard';
      top.append(copyButton('copy_link', shared ? 'Copy team board item link' : 'Copy private board item link',
        () => new URL(shared ? source.boardUrl || source.href : boardPath(row.session, row.id), location.href).href));
    } else if (source.href) {
      top.append(copyButton('copy_link', 'Copy the entry URL for the ' + which,
        () => new URL(source.href, location.href).href));
    }
    const fullText = () => parts.map(part => part.text).join(' · ');
    const copyText = () => row.boardTitle && !row.text.startsWith(row.boardTitle)
      ? row.boardTitle + '\n\n' + fullText() : fullText();
    top.append(copyButton('copy_text', 'Copy full text including Markdown', copyText));
    const heading = ['**' + row.speaker + '**' + (row.audience ? ' → ' + row.audience : ''),
                     label, day + ' ' + date.getFullYear() + ' ' + clock].filter(Boolean).join(' · ');
    markdown.set(article, () => heading + '\n\n' + fullText());
    function withMetadata() {
      const topics = Array.from(top.querySelectorAll('.subject'), el => el.textContent);
      if (row.labels?.topic) topics.push(row.labels.topic);
      const tags = row.labels?.tags || row.tags || [];
      const header = [heading];
      if (parts.length > 1) header.push(parts.length + ' turns');
      if (row.boardVersion) header.push('v' + row.boardVersion);
      if (topics.length) header.push('Topics: ' + topics.join(', '));
      if (tags.length) header.push('Tags: ' + tags.join(', '));
      return header.join(' · ') + '\n\n' + copyText();
    }
    function scrollpoint() {
      if (isBoard) return boardPath(row.session, row.id);
      if (!query || (!searchAny && selected.size) || !source.session) return address(source.id);
      const home = new URLSearchParams();
      for (const s of selected) home.append(pinned.has(s) ? 'pin' : 'session', s);
      return address(source.id, '', [source.session], false, {from:home.toString() || 'all', pins:new Set()});
    }
    if (!isBoard) top.append(copyButton(period ? 'Copy link' : 'copy_scrollpoint', 'Copy a link to this point in the conversation',
      () => new URL(scrollpoint(), location.href).href));
    if (source.href && row.session !== '_myboard' && row.session !== '_tcboard') {
      const entry = link('Entry ↗', source.href);
      entry.title = 'Open the entry for the ' + which + ' in a new tab';
      top.append(entry);
    }
    if (query) {
      if (match === row.id) article.setAttribute('aria-current', 'true');
      const context = node('button','Go here');
      context.title = 'Go to this turn in the surrounding dialog';
      context.onclick = () => {
        selectMatch(row.id);
        navigate(scrollpoint(), true);
      };
      top.append(context);
    }
    const links = new Map();
    for (const part of parts) for (const ref of part.boardLinks || []) links.set(ref.id, ref.board);
    for (const [key, board] of links) {
      const target = node('button', 'In ' + names.get(board).name, 'board-link');
      target.onclick = () => navigate(address(key, '', [board], false, {pins:new Set()}));
      top.append(target);
    }
    for (const label of row.tags || []) {
      const pill = node('button', label, 'turn-tag');
      pill.title = label === tag ? 'Clear the tag filter' : 'Filter this view by ' + label;
      pill.setAttribute('aria-pressed', label === tag);
      pill.onclick = () => filterTag(label);
      top.append(pill);
    }
    if (row.boardVersion) labelRow(row, top);
    const body = node('div');
    article.append(top, body);
    if (row.handoff) {
      const notes = node('details', undefined, 'handoff');
      notes.open = openedNotes.has(row.id);
      notes.append(node('summary', 'Handoff notes'), node('div', row.handoff));
      notes.ontoggle = () => {
        if (notes.open) openedNotes.add(row.id); else openedNotes.delete(row.id);
      };
      notes.onclick = e => e.stopPropagation();
      article.append(notes);
    }
    function layout() {
      const open = expandAll !== parts.some(part => exceptions.has(part.id));
      toggle.textContent = open ? '▾' : '▸';
      toggle.setAttribute('aria-label', open ? 'Collapse turn' : 'Expand turn');
      toggle.setAttribute('aria-expanded', open);
      article.classList.toggle('expanded', open);
      body.className = open ? 'text' : 'text preview';
      const content = document.createDocumentFragment();
      for (const part of parts) {
        const fragment = part.content.cloneNode(true);
        if (part !== row) {
          content.append(' · ');
          if (fragment.firstElementChild) fragment.firstElementChild.id = 'turn-' + part.id;
        }
        content.append(fragment);
      }
      body.classList.toggle('joined', parts.length > 1);
      body.classList.toggle('short', parts.length > 1 && content.textContent.length <= 600);
      body.replaceChildren(open ? content : preview(content));
    }
    article.onclick = e => {
      if (e.target.closest('a') || (e.target.closest('button') && e.target !== toggle) ||
          (e.target !== toggle && !getSelection().isCollapsed)) return;
      if (query) selectMatch(row.id);
      if (parts.some(part => exceptions.has(part.id))) {
        for (const part of parts) exceptions.delete(part.id);
      } else exceptions.add(row.id);
      layout();
      if (article.getBoundingClientRect().top < main.getBoundingClientRect().top)
        article.scrollIntoView({block:'start'});
      syncFollow();
      status(); remember();
    };
    layout();
    return article;
  }
  function selectMatch(id) {
    $('turn-' + match)?.removeAttribute('aria-current');
    match = id;
    $('turn-' + id)?.setAttribute('aria-current', 'true');
  }
  async function stepMatch(delta) {
    const version = epoch;
    const adjacent = () => rows[rows.findIndex(row => row.id === match) + delta];
    if (!adjacent()) await load(delta < 0 ? 'before' : 'after');
    if (version !== epoch || !adjacent()) return;
    selectMatch(adjacent().id);
    $('turn-' + match).scrollIntoView({block:'center'});
    status();
    remember();
  }
  function capture() {
    const y = main.getBoundingClientRect().top;
    // At the very top the pointer can fall on the paging control.
    const el = document.elementFromPoint(main.getBoundingClientRect().left + 18, y + 2)?.closest('#turns article[id], #turns > details')
      || $('turns').firstElementChild;
    return el && {id:el.id, y:el.getBoundingClientRect().top};
  }
  function readingTime() {
    if (!rows.length) return;
    // Use the same leading turn as Back/Forward. At the end there may not
    // be enough content below a jump target to bring it to the top.
    const id = capture()?.id.replace(/^(turn|gap)-/, '');
    const atEnd = main.scrollHeight - main.clientHeight - main.scrollTop <= 1;
    if (atEnd && !after) {
      const target = focus && $('turn-' + focus);
      if (target && target.getBoundingClientRect().top >= main.getBoundingClientRect().top - 1)
        return rows.find(r => r.id === focus)?.time;
      return rows.at(-1).time;
    }
    return rows.find(r => r.id === id)?.time;
  }
  function restorePosition(anchor) {
    const el = anchor && $(anchor.id);
    if (el) main.scrollTop += el.getBoundingClientRect().top - anchor.y;
  }
  // A selection can outlive a copy by hours. Keep its DOM nodes in place
  // while appending new turns. Regroup and reconcile on deselection.
  let regroup = false;
  function selectingTurns() {
    const selection = getSelection();
    return selection && !selection.isCollapsed && selection.rangeCount &&
      selection.getRangeAt(0).intersectsNode($('turns'));
  }
  document.addEventListener('selectionchange', () => {
    if (regroup && !selectingTurns()) draw(capture());
  });
  function draw(anchor, appendFrom = null) {
    regroup = appendFrom !== null;
    const content = document.createDocumentFragment();
    let gap;
    for (let i = appendFrom ?? 0; i < rows.length; i++) {
      const row = rows[i];
      if (!fold(row)) {
        gap = null;
        const first = i;
        const parts = [row];
        while (i + 1 < rows.length) {
          let next = i + 1;
          while (next < rows.length && fold(rows[next])) next++;
          if (!joins(rows[i], rows[next])) break;
          parts.push(rows[next]);
          i = next;
        }
        const filtered = i - first + 1 - parts.length;
        if (filtered && unfolded.has('joined-' + row.id)) {
          content.append(card(row, [row], filtered));
          for (let j = first + 1; j <= i; j++) content.append(card(rows[j]));
        } else {
          content.append(card(row, parts, filtered));
        }
        continue;
      }
      if (!gap) {
        const group = node('details');
        group.id = 'gap-' + row.id;
        group.open = unfolded.has(group.id);
        group.ontoggle = () => {
          if (!group.isConnected) return;
          if (group.open) unfolded.add(group.id); else unfolded.delete(group.id);
          syncFollow(); status(); remember();
        };
        group.append(node('summary'));
        content.append(group);
        gap = group;
      }
      gap.append(card(row));
      const n = gap.childElementCount - 1;
      gap.firstChild.textContent = n + ' filtered turn' + (n === 1 ? '' : 's');
    }
    if (regroup) {
      $('turns').append(content);
    } else if (period && !rows.length) {
      const empty = node('section', '', 'empty-dialog');
      empty.append(node('strong', query ? 'No matching turns' : selected.size ? 'No visible dialog in this session' : 'No recent dialog'));
      empty.append(node('p', query ? 'Change the search or set days to 0 to search all history.' :
        'You see shared dialog, messages sent or received by your account and your own private recordings. Being online does not publish a transcript.'));
      $('turns').replaceChildren(empty);
    } else $('turns').replaceChildren(content);
    sessions(); artifacts(); status();
    if (follow) tail(); else restorePosition(anchor);
    timeline?.track();
  }
  function loadNearEdge() {
    if (busy || follow || !rows.length || main.scrollHeight <= main.clientHeight) return;
    if (before && main.scrollTop < 200) load('before');
    else if (after && main.scrollHeight - main.scrollTop - main.clientHeight < 200) load('after');
  }
  function feedParams(filter, watching = false) {
    const params = new URLSearchParams();
    if (period) {
      params.set('period', period.value);
      try {
        const base = feed.replace(/\/api\/scroll$/, '');
        const days = localStorage.getItem('teamcomms:' + base + ':people-days');
        if (/^[1-9]\d*$/.test(days)) params.set('people_days',days);
      } catch {}
    }
    if (composer?.receipt()) params.set('receipt', composer.receipt());
    if (subject) params.set('topic', subject);
    if (filter) params.set('tag', filter);
    timeline?.parameters(params, true, true);
    if (!query || !searchAny || watching) {
      for (const s of selected) params.append('session', s);
    }
    if (query && !watching) {
      params.set('q', query);
      if (days !== null) params.set('days', days);
    }
    return params;
  }
  async function load(dir = '', ready = null) {
    if (busy) return;
    const version = epoch;
    const poll = dir === 'poll';
    const watching = poll && (after || query);
    // A team deletion can remove even the first (or only) paging cursor.
    const wholeBoard = poll && !watching && !before && rows.length <= 12 &&
      rows.some(r => r.role === 'note');
    const params = feedParams(tag, watching);
    const reconcile = privateConfig && poll && !watching && rows.length && rows.every(r => r.modified != null)
      && ![...selected].some(id => names.get(id)?.kind === 'board');
    if (reconcile) {
      params.set('visible', JSON.stringify(Object.fromEntries(rows.map(r => [r.id, r.modified]))));
      if (opened) params.set('opened', opened);
      if (before) params.set('low', rows[0].time);
      params.set('high', rows.at(-1).time);
    } else if (watching) {
      // Keep new turns separate from a historical window or a search.
      if (watchFrom) params.set('after', watchFrom);
    } else if (dir === 'before') params.set('before', rows[0].id);
    else if (dir && rows.length && !wholeBoard) {
      // Re-read a small overlap. Different sessions can deliver turns out of order.
      const offset = poll && rows.length > 1 ? Math.min(12, rows.length - 1) : 0;
      params.set('after', rows[rows.length - 1 - offset].id);
      if (offset) for (const row of rows.slice(-offset)) params.append('known', row.id);
    }
    else if (!dir && (reading || focus)) params.set('turn', reading?.turn || focus);
    busy = true;
    if (!poll) status();
    if (dir === 'before') $('older').textContent = 'Loading earlier turns…';
    if (dir === 'after') $('newer').textContent = 'Loading later turns…';
    try {
      let data = ready;
      if (!data) {
        const post = privateConfig && (reconcile || params.toString().length > 4000);
        const res = await fetch(post ? feed : feed + '?' + params, {cache:'no-store', redirect:'error',
          ...(post ? {method:'POST', body:params, headers:{'X-CSRFToken':privateConfig.dataset.csrf}} : {})});
        if (version !== epoch) return;
        if (res.status === 400 && poll && (tag || subject || rows.some(r => r.role === 'note' && r.id === params.get('after')))) {
          history.replaceState(history.state, '', address('', query));
          restore();
          return;
        }
        if (res.status === 400 && subject && !dir) {
          reportMissingTopic();
          return;
        }
        if (!res.ok) throw Error(res.status === 400 ? 'Turn unavailable in this selection.' : 'Dialog unavailable (' + res.status + ').');
        data = await res.json();
      }
      if (version !== epoch) return;
      // The reader can move in either direction while a refresh is in flight.
      if (poll) syncFollow();
      $('error').hidden = true;
      if (!dir) opened = data.opened || 0;
      if (data.sync) earlierArrivals(data.sync.earlier);
      if (!data.restored) composer?.update(data.promptTargets, data.promptReceipt, data.sessions, data.queuedPrompts, data.teamTargets);
      topicData = data.topics;
      topicUI?.update(data.topics, subject);
      // A background check for newer dialog intentionally omits the search.
      if (!(watching && query)) {
        if (Number.isInteger(data.total)) total = data.total;
        showCounts(data.tagCounts);
      }
      const seen = new Map(rows.map(r => [r.id, r]));
      let revised = false;
      if (data.sync) {
        for (const id of data.sync.drop) seen.delete(id);
        revised = !!(data.sync.drop.length || data.turns.length);
        for (const row of seen.values()) {
          if (String(row.tags || []) !== String(data.sync.tags[row.id] || [])) {
            row.tags = data.sync.tags[row.id] || [];
            revised = true;
          }
        }
        before = data.before;
        after = data.after;
      } else if (poll && !watching && !data.after) {
        const returned = new Set(data.turns.map(item => item.id));
        const cursor = rows.findIndex(r => r.id === params.get('after'));
        const removed = rows.slice(cursor + 1).filter(r => (tag || subject || r.role === 'note') && !returned.has(r.id));
        if (removed.length) {
          revised = true;
          for (const row of removed) exceptions.delete(row.id);
          if (removed.some(r => r.id === focus)) {
            focus = '';
            saveStop(address('', query));
          }
        }
      }
      for (const item of data.turns) {
        const old = seen.get(item.id);
        if (old && (old.commentCount || 0) !== (item.commentCount || 0)) {
          old.commentCount = item.commentCount;
          revised = true;
        }
        if (old && (String(old.tags) !== String(item.tags) || old.handoff !== item.handoff)) {
          old.tags = item.tags;
          old.handoff = item.handoff;
          revised = true;
        }
        if (seen.has(item.id) && JSON.stringify(item.subjects) !== JSON.stringify(seen.get(item.id).subjects)) {
          seen.get(item.id).subjects = item.subjects;
          revised = true;
        }
        if (seen.has(item.id) && JSON.stringify(item.boardLinks) !== JSON.stringify(seen.get(item.id).boardLinks)) {
          seen.get(item.id).boardLinks = item.boardLinks;
          revised = true;
        }
        if (data.sync && old) Object.assign(old, prepare(item));
        if (item.revision && seen.has(item.id) && (seen.get(item.id).revision !== item.revision ||
            seen.get(item.id).canDelete !== item.canDelete)) {
          Object.assign(seen.get(item.id), prepare(item));
          revised = true;
        }
      }
      const incoming = data.turns.filter(r => !seen.has(r.id));
      if (poll && !watching && total !== null && data.total == null)
        total += incoming.length - (data.sync?.drop.length || 0);
      // A background activity poll omits the search. Keep its unrelated
      // sessions out of the visible search results.
      const choices = watching && query ? sessionChoices : data.sessionChoices || null;
      let changed = JSON.stringify(sessionChoices) !== JSON.stringify(choices);
      if (!data.restored && updateSessionStates(data.promptTargets)) changed = true;
      sessionChoices = choices;
      peopleBand(data);
      if (period && !(watching && query)) {
        for (const id of names.keys()) {
          if (!Object.hasOwn(data.sessions, id)) { names.delete(id); changed = true; }
        }
      }
      const prior = latest;
      for (const [id, s] of Object.entries(data.sessions)) {
        if ((!dir || poll) && (!selected.size || selected.has(id))) latest = Math.max(latest, s.latest || 0);
        if (watching && query && s.kind !== 'board') continue;
        const previous = names.get(id);
        if (dir && !period && previous && previous.latest > s.latest && s.kind !== 'board') continue;
        if (!previous || previous.latest !== s.latest || previous.count !== s.count || previous.lastEntry !== s.lastEntry || previous.name !== s.name || previous.kind !== s.kind || previous.listed !== s.listed || previous.online !== s.online || previous.unread !== s.unread ||
            JSON.stringify(previous.people) !== JSON.stringify(s.people)) changed = true;
        names.set(id, s);
      }
      if (watching) {
        pending += watchFrom ? data.turns.length : data.turns.filter(r => r.time > prior).length;
        if (data.turns.length) watchFrom = data.turns.at(-1).id;
        if (changed) sessions();
        return;
      }
      if (wholeBoard) latest = Math.max(0, ...[...selected].map(id => names.get(id)?.latest || 0));
      if (poll && !incoming.length && !revised) {
        if (changed) {
          sessions();
          if (follow) tail();
        }
        return;
      }
      const anchor = dir && capture();
      const previousTail = poll && selectingTurns() ? rows.at(-1)?.id : null;
      const batch = data.restored ? incoming : incoming.map(prepare);
      if (data.sync) {
        for (const r of batch) seen.set(r.id, r);
        rows = [...seen.values()].sort((a,b) => a.time-b.time || (a.id < b.id ? -1 : 1));
        if (!follow) pending += batch.length;
      } else if (dir === 'before') { rows.unshift(...batch); before = data.before; }
      else if (dir && rows.length) {
        if (poll) {
          const cursor = rows.findIndex(r => r.id === params.get('after'));
          if (wholeBoard) before = data.before;
          for (const row of batch) seen.set(row.id, row);
          rows.splice(cursor + 1, rows.length, ...data.turns.map(r => seen.get(r.id)));
        } else rows.push(...batch);
        after = data.after;
        if (poll && !follow) pending += batch.length;
      } else {
        rows = batch; before = data.before; after = data.after;
      }
      const kept = previousTail ? rows.findIndex(row => row.id === previousTail) : -1;
      if (kept < 0 && follow && rows.length > 300) { rows = rows.slice(-240); before = true; }
      if (!dir && query && !rows.some(r => r.id === match)) match = rows.at(-1)?.id || '';
      draw(anchor, kept < 0 ? null : kept + 1);
      if (!dir) {
        if (reading) {
          const el = $('turn-' + reading.turn);
          const target = el?.closest('details:not([open])') || el;
          if (target) restorePosition({id:target.id, y:main.getBoundingClientRect().top - reading.offset});
          reading = null;
        } else if (focus) $('turn-' + focus)?.closest('article')?.scrollIntoView({block:'start'});
        else if (!follow) tail();
      }
      syncFollow();
      if (!dir) saveStop(location.pathname + location.search);
    } catch (err) {
      if (version !== epoch) return;
      $('error').textContent = err.message + ' Reload to retry or sign in again.';
      $('error').hidden = false;
    } finally {
      if (version === epoch) {
        busy = false;
        $('older').textContent = 'Earlier turns';
        $('newer').textContent = 'Later turns';
        status();
        // A scroll event can arrive while the live refresh is in flight.
        if (poll && $('error').hidden) loadNearEdge();
      }
    }
  }
  function restore(ready = null) {
    cancelTag();
    // Both Clear and browser Back can return to the same unfiltered view.
    if (!ready && tagHome?.url === location.pathname + location.search) {
      ready = tagHome.page;
      tagHome = null;
    }
    if (!ready) tagHome = null;
    closeHistory();
    closeBoardMenu();
    visibleSince.clear(); seenThisVisit.clear();
    $('board-result').hidden = true;
    clearTimeout(saveTimer);
    step = history.state?.scrollStep || 0;
    lastStep = Math.max(step, lastStep);
    const p = new URLSearchParams(location.search);
    topicUI?.reset();
    tagRow.hidden = true;
    showTag(topicUI && p.get('tag') || '');
    timeline?.restore(p);
    $('sources').hidden = true;
    subject = topicUI && p.get('topic') || '';
    if (period) period.value = p.get('period') === 'week' ? 'week' : 'active';
    query = p.get('q') || '';
    match = query ? p.get('match') || '' : '';
    days = searchDays(p);
    focus = p.get('turn') || '';
    pinned = new Set(p.getAll('pin'));
    selected = new Set([...pinned, ...p.getAll('session')]);
    composer?.scope([...selected]);
    searchAny = selected.size > 0 && p.get('scope') === 'any';
    returnTo = focus ? p.get('from') || '' : '';
    distilled = p.get('view') !== 'all';
    expandAll = p.get('open') === 'all';
    const overrides = expandAll ? p.get('closed') : (p.get('open') ?? focus);
    exceptions = new Set((overrides || '').split(',').filter(Boolean));
    unfolded = new Set((p.get('groups') || '').split(',').filter(Boolean));
    reading = p.get('at') ? {turn:p.get('at').replace(/^gap-/, ''), offset:Number(p.get('offset')) || 0} : null;
    epoch++; busy = false; rows = []; pending = 0; before = after = false;
    latest = 0; watchFrom = ''; opened = 0; earlierArrivals(); total = null;
    follow = !query && !focus && !reading;
    $('q').value = query;
    $('days').value = days ?? '';
    if (privateConfig) { $('days').required = false; $('days').placeholder = '–'; }
    daysLabel();
    regroup = false;
    $('turns').replaceChildren();
    sessions(); artifacts();
    status();
    const loaded = load('', ready);
    if (ready?.restored) loaded.then(() => load('poll'));
    return loaded;
  }
  const historyList = $('history-list');
  let holdTimer, opener;
  function closeHistory() {
    clearTimeout(holdTimer);
    historyList.hidden = true;
    opener?.setAttribute('aria-expanded', 'false');
    opener = null;
  }
  function showHistory(button, delta) {
    if (button.disabled) return;
    closeHistory();
    opener = button;
    const items = [];
    for (let i = step + delta; i >= 0 && i <= lastStep; i += delta) {
      const n = Math.abs(i - step);
      const label = stops.get(i) || (oldURLs.has(i) && stopLabel(oldURLs.get(i)));
      const item = node('button', label || n + (delta < 0 ? ' back' : ' forward'));
      item.onclick = () => jump(i - step);
      items.push(item);
    }
    historyList.replaceChildren(...items);
    historyList.hidden = false;
    historyList.scrollTop = 0;
    const rect = button.getBoundingClientRect();
    historyList.style.left = Math.max(4, Math.min(rect.left, innerWidth - historyList.offsetWidth - 6)) + 'px';
    historyList.style.top = rect.bottom + 4 + 'px';
    button.setAttribute('aria-expanded', 'true');
    items[0]?.focus({preventScroll:true});
  }
  function jump(delta) {
    closeHistory();
    remember();
    history.go(delta);
  }
  for (const [button, delta] of [[$('back'), -1], [$('forward'), 1]]) {
    button.onpointerdown = e => {
      if (e.button === 0) holdTimer = setTimeout(() => showHistory(button, delta), 400);
    };
    button.onpointerup = button.onpointercancel = button.onpointerleave = () => clearTimeout(holdTimer);
    button.oncontextmenu = e => e.preventDefault();
    button.onclick = () => { if (opener !== button) jump(delta); };
    button.onkeydown = e => {
      if (e.key === 'ArrowDown') { e.preventDefault(); showHistory(button, delta); }
    };
  }
  historyList.onkeydown = e => {
    if (e.key === 'Escape') { opener.focus(); closeHistory(); }
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      (e.key === 'ArrowUp' ? e.target.previousElementSibling : e.target.nextElementSibling)?.focus();
    }
  };
  document.addEventListener('pointerdown', e => {
    if (opener && !historyList.contains(e.target) && !opener.contains(e.target)) closeHistory();
  });
  window.addEventListener('blur', closeHistory);
  window.addEventListener('resize', closeHistory);
  $('previous-match').onclick = () => stepMatch(-1);
  $('next-match').onclick = () => stepMatch(1);
  $('distilled').onclick = () => {
    const anchor = capture();
    distilled = !distilled;
    draw(anchor);
    remember();
  };
  $('older').onclick = () => { follow = false; load('before'); };
  $('newer').onclick = () => load('after');
  $('refresh').onclick = async () => {
    remember();
    const button = $('refresh');
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    try {
      await restore();
    } finally {
      button.disabled = false;
      button.removeAttribute('aria-busy');
    }
  };
  $('live').onclick = () => timeline ? timeline.showPicker() : navigate(address());
  $('resume').onclick = () => history.back();
  bindCopy($('copy-all'), () =>
    Array.from($('turns').querySelectorAll(shownCards), el => markdown.get(el)()).join('\n\n'));
  $('collapse').onclick = () => {
    const a = capture();
    expandAll = !canCollapse();
    exceptions.clear();
    unfolded.clear();
    draw(a);
    remember();
  };
  const narrow = matchMedia('(max-width: 1160px)');
  function placeScope() {
    if (narrow.matches) document.querySelector('.actions').prepend($('search-window'));
    else $('q').after($('search-window'));
  }
  narrow.addEventListener('change', placeScope);
  placeScope();
  function searchScope() {
    $('scope').hidden = !selected.size;
    const labels = [...selected].map(id => names.get(id)?.name || id);
    $('search-selected').textContent = labels.length === 1 ? labels[0] : 'Selected';
    $('search-selected').title = 'Search ' + labels.join(', ');
    $('search-selected').setAttribute('aria-pressed', !searchAny);
    $('search-any').setAttribute('aria-pressed', searchAny);
  }
  function setScope(any) {
    if (any === searchAny) return;
    if (query) {
      if ($('search').reportValidity())
        navigate(address('', $('q').value.trim(), selected, false, {windowDays:$('days').value === '' ? null : $('days').valueAsNumber, any}));
    } else {
      searchAny = any;
      searchScope();
      saveStop(address(focus, query, selected, true));
    }
  }
  $('search-selected').onclick = () => setScope(false);
  $('search-any').onclick = () => setScope(true);
  function daysLabel() {
    const value = $('days').valueAsNumber;
    $('days-back').hidden = value === 0 || Number.isNaN(value);
    $('days-label').textContent = Number.isNaN(value) ? 'range' : value === 1 ? 'day' : value === 0 ? 'all days' : 'days';
  }
  $('days').oninput = daysLabel;
  $('days').onchange = () => {
    if (!$('days').validity.valid || query) return;
    days = $('days').value === '' ? null : $('days').valueAsNumber;
    remember();
  };
  $('search').onsubmit = e => {
    e.preventDefault();
    navigate(address('', $('q').value.trim(), selected, false, {windowDays:$('days').value === '' ? null : $('days').valueAsNumber}));
  };
  $('clear').onclick = () => {
    $('q').value = '';
    if (!returnTo) return navigate(address());
    const home = new URLSearchParams(returnTo);
    const pins = new Set(home.getAll('pin'));
    navigate(address('', '', [...pins, ...home.getAll('session')], false, {pins}));
  };
  $('q').onsearch = () => { if (!$('q').value && query) navigate(address()); };
  main.addEventListener('scroll', () => {
    if (!rows.length) return;
    timeline?.track();
    const previous = follow;
    syncFollow();
    if (follow !== previous) status();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(remember, 120);
    loadNearEdge();
  });
  main.addEventListener('scrollend', remember);
  function poll() {
    if (!document.hidden && !document.querySelector('dialog[open], .board-picker') && !topicUI?.editing() &&
        !$('board-menu').matches(':popover-open')) load('poll');
  }
  document.addEventListener('visibilitychange', poll);
  window.addEventListener('popstate', () => restore());
  restore();
  setInterval(updateAges, 15000);
  setInterval(poll, 5000);
})();
