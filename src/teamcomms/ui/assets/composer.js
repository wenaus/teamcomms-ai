'use strict';
// Hosts opt in with an authenticated endpoint and a live directory in the feed.
window.scrollComposer = function ({refresh, resize}) {
  const config = document.querySelector('meta[name="scroll-compose"]');
  if (!config) return;
  const $ = id => document.getElementById(id);
  const picker = $('prompt-session'), field = $('prompt-text'), send = $('prompt-send');
  const status = $('prompt-status');
  const key = 'scroll-draft:' + location.pathname + ':' + config.dataset.user;
  const destinationKey = key + ':destination';
  const state = $('prompt-state');
  const menu = $('prompt-options'), wrapper = $('prompt-picker');
  const recentKey = 'scroll-recent:' + location.pathname + ':' + config.dataset.user;
  let target = '', label = '', manual = false, scope, choices = [], items = [];
  let recent = [], activity = {};
  try {
    const ids = JSON.parse(localStorage.getItem(recentKey));
    if (Array.isArray(ids)) recent = ids;
  } catch { /* Use this page's choices when storage is unavailable. */ }

  function remember(id) {
    if (!id || recent[0] === id) return;
    recent = [id, ...recent.filter(other => other !== id)].slice(0, 40);
    try { localStorage.setItem(recentKey, JSON.stringify(recent)); } catch {}
  }
  let request = '', pending = false, last = null;
  try {
    const draft = JSON.parse(sessionStorage.getItem(key));
    if (draft?.text) {
      field.value = draft.text;
      ({target, label, request} = draft);
      manual = true;
    }
  } catch { /* An in-memory draft still works without tab storage. */ }

  function save() {
    try {
      if (!field.value) sessionStorage.removeItem(key);
      else sessionStorage.setItem(key, JSON.stringify({text:field.value, target, label, request}));
    } catch { /* Never block editing on storage. */ }
  }
  function fit() {
    const scroll = field.scrollTop;
    field.style.height = 'auto';
    field.style.height = (field.scrollHeight + field.offsetHeight - field.clientHeight) + 'px';
    field.scrollTop = scroll;
  }
  function report(message, warning = false) {
    status.hidden = !message;
    status.classList.toggle('warning', warning);
    status.textContent = message;
  }
  const states = {
    pending:'Waiting for receiver', uncertain:'Delivery unconfirmed', written_to_transport:'Sent to socket',
    accepted_by_client:'Accepted by client', queued_in_client:'Queued in client',
    acknowledged:'Acknowledged', expired:'Expired before delivery', failed:'Delivery failed',
  };
  function receipt(row) {
    if (!last || row?.id !== last.id || row.state === last.state) return;
    last.state = row.state;
    const bad = ['failed','expired','uncertain'].includes(row.state);
    report((states[row.state] || 'Unknown state') + ' · ' + last.label + ' · ', bad);
    const link = document.createElement('a');
    link.href = '?turn=' + encodeURIComponent(row.id);
    link.textContent = 'View prompt';
    status.append(link);
  }
  function controls() {
    const chosen = choices.find(s => s.id === target);
    const value = chosen ? chosen.state || 'unknown' : 'offline';
    const activityLabel = {active:'Working', idle:'Idle', offline:'Offline'}[value] || 'State unknown';
    const summary = target ? (chosen?.name || label) + ' · ' + activityLabel : '';
    state.hidden = !summary;
    state.dataset.state = value;
    state.title = 'Last reported session activity. Updates can take about 15 seconds.';
    if (state.textContent !== summary) state.textContent = summary;
    send.disabled = pending || !chosen || !field.value.trim();
    picker.disabled = pending;
    field.readOnly = pending;
    const hint = !chosen ? 'Choose a live session' : chosen.delivery === 'codex_app_server'
      ? 'Start a turn or steer the current turn' : chosen.delivery === 'claude_socket'
      ? 'Send at the next turn boundary' : 'Queue for the next input';
    picker.title = chosen ? label + ' · ' + hint : hint;
    send.title = 'Shift-Return to send · ' + picker.title;
  }
  function populate() {
    if (!manual && !pending && !(field.value && target)) {
      const matches = choices.filter(s => scope && (s.name === scope || s.native_id === scope));
      target = matches.length === 1 ? matches[0].id : '';
    }
    items = choices.map(s => {
      const duplicate = choices.some(t => t.id !== s.id && t.name === s.name && t.host === s.host);
      return [s.id, [s.name, s.host, s.model || s.client, duplicate && s.native_id.slice(0,8),
                     ['codex_queue','pull'].includes(s.delivery) && 'queued'].filter(Boolean).join(' · ')];
    });
    const selected = items.find(([id]) => id === target);
    if (selected) {
      label = selected[1];
      remember(target);
    } else if (target) items.push([target, label + ' · offline']);
    else label = '';
    const title = target ? label + (selected ? '' : ' · offline') : 'Choose session';
    if (picker.textContent !== title) picker.textContent = title;
    try {
      if (target) sessionStorage.setItem(destinationKey, JSON.stringify({target, label}));
      else sessionStorage.removeItem(destinationKey);
    } catch { /* The picker also works without tab storage. */ }
    controls();
  }
  function closeMenu() {
    menu.hidden = true;
    picker.setAttribute('aria-expanded', 'false');
  }
  function sizeMenu() {
    if (menu.hidden) return;
    menu.style.maxHeight = Math.max(0, picker.getBoundingClientRect().top - 12) + 'px';
  }
  function openMenu() {
    // Keep the order still under the pointer until the next open. Recent
    // selections outrank dialog activity, which seeds the first visit.
    const score = id => {
      if (id === target) return Infinity;
      const rank = recent.indexOf(id);
      if (rank >= 0) return Number.MAX_SAFE_INTEGER - rank;
      const session = choices.find(s => s.id === id);
      return activity[session?.name]?.latest || activity[session?.native_id]?.latest || 0;
    };
    menu.replaceChildren();
    for (const [id, title] of [...items].sort(([a], [b]) => score(a) - score(b))) {
      const option = document.createElement('button');
      option.type = 'button';
      option.setAttribute('role', 'menuitemradio');
      option.setAttribute('aria-checked', String(id === target));
      option.tabIndex = -1;
      option.textContent = title;
      option.disabled = !choices.some(s => s.id === id);
      option.onclick = () => {
        closeMenu();
        if (!choices.some(s => s.id === id)) return;
        if (id !== target) request = '';
        manual = true;
        target = id;
        populate();
        save();
        if (!last) report('');
        field.focus();
      };
      menu.append(option);
    }
    if (!items.length) menu.textContent = 'No live sessions';
    menu.hidden = false;
    picker.setAttribute('aria-expanded', 'true');
    sizeMenu();
    menu.scrollTop = menu.scrollHeight;
    [...menu.children].reverse().find(el => !el.disabled)?.focus({preventScroll:true});
  }
  picker.onclick = () => menu.hidden ? openMenu() : closeMenu();
  wrapper.onkeydown = e => {
    if (e.key === 'Escape' && !menu.hidden) {
      e.preventDefault();
      closeMenu();
      picker.focus();
    } else if (['ArrowUp','ArrowDown','Home','End'].includes(e.key)) {
      e.preventDefault();
      if (menu.hidden) openMenu();
      const options = [...menu.children].filter(el => !el.disabled);
      const i = options.indexOf(document.activeElement);
      const index = e.key === 'Home' ? 0 : e.key === 'End' ? options.length - 1 :
        i + (e.key === 'ArrowUp' ? -1 : 1);
      options[index]?.focus();
    }
  };
  for (const event of ['pointerdown','focusin']) {
    document.addEventListener(event, e => {
      if (!menu.hidden && !wrapper.contains(e.target)) closeMenu();
    });
  }
  window.addEventListener('resize', sizeMenu);
  // Leave plain Return and composition to the textarea.
  field.onkeydown = e => {
    if (e.key !== 'Enter' || !e.shiftKey || e.altKey || e.ctrlKey || e.metaKey ||
        e.isComposing || e.keyCode === 229 || e.defaultPrevented) return;
    e.preventDefault();
    if (!e.repeat) send.click();
  };
  field.oninput = () => {
    request = '';
    if (!last) report('');
    save();
    controls();
    fit();
  };
  let width;
  new ResizeObserver(() => {
    document.body.style.setProperty('--composer-height', $('composer').offsetHeight + 'px');
    sizeMenu();
    resize();
  }).observe($('composer'));
  new ResizeObserver(() => {
    if (width !== field.clientWidth) { width = field.clientWidth; fit(); }
  }).observe(field);
  send.onclick = async () => {
    if (send.disabled || pending) return;
    request ||= crypto.randomUUID();
    save();
    pending = true;
    last = null;
    controls();
    report('Sending to ' + label + '…');
    try {
      const response = await fetch(config.content, {
        method:'POST', mode:'same-origin', redirect:'error', cache:'no-store',
        headers:{'Content-Type':'application/json', 'X-CSRFToken':config.dataset.csrf},
        body:JSON.stringify({target, text:field.value, request}), signal:AbortSignal.timeout(25000),
      });
      if (response.status === 403) return report('Sign in again and reload to send. Draft retained.', true);
      const result = await response.json();
      if (!response.ok) return report(result.error || 'Could not send. Draft retained.', true);
      if (!result.id || result.target !== target) throw new Error();
      last = {id:result.id, label};
      field.value = request = '';
      save();
      receipt(result);
      refresh();
    } catch {
      report('Send unconfirmed. Retry unchanged to check the same request.', true);
    } finally {
      pending = false;
      populate();
      fit();
      field.focus();
    }
  };
  $('composer').hidden = false;
  return {
    receipt: () => last && !['acknowledged','failed','expired'].includes(last.state) ? last.id : '',
    scope(ids) {
      const next = ids.length === 1 ? ids[0] : '';
      if (next !== scope && !field.value && !pending) manual = false;
      // Only a reload reopens an empty composer on its previous destination.
      // Following a new Scroll link still defaults to that link's session.
      if (scope === undefined && !field.value &&
          performance.getEntriesByType('navigation')[0]?.type === 'reload') {
        try {
          const saved = JSON.parse(sessionStorage.getItem(destinationKey));
          if (saved?.target) {
            ({target, label} = saved);
            manual = true;
          }
        } catch { /* Fall back to the selected stream. */ }
      }
      scope = next;
      populate();
    },
    update(targets, result, sessions) {
      activity = sessions || {};
      choices = targets || [];
      populate();
      receipt(result);
    },
  };
};
