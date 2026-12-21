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
    acknowledged:'Acknowledged', cancelled:'Cancelled', failed:'Delivery failed',
  };
  function receipt(row) {
    if (!last || row?.id !== last.id || row.state === last.state) return;
    last.state = row.state;
    const bad = ['failed','cancelled','uncertain'].includes(row.state);
    report((states[row.state] || 'Unknown state') + ' · ' + last.label + ' · ', bad);
    const link = document.createElement('a');
    link.href = '?turn=' + encodeURIComponent(row.id);
    link.textContent = 'View prompt';
    status.append(link);
    if (row.state === 'pending') {
      const b = document.createElement('button');
      b.textContent = 'Cancel delivery';
      b.onclick = () => cancelPrompt(row, b);
      status.append(' ', b);
    }
  }
  const health = document.createElement('button');
  health.type = 'button';
  health.textContent = 'Health';
  health.title = 'Recording, delivery and curation';
  $('refresh').after(health);
  const panel = document.createElement('dialog');
  panel.className = 'scroll-health';
  panel.setAttribute('aria-label', 'Recording and curation');
  document.body.append(panel);
  let queue = [], lastHealth;
  const date = stamp => stamp ? new Date(stamp*1000).toLocaleString() : '—';
  function indicator() {
    const count = queue.length;
    health.textContent = (lastHealth?.warning ? '⚠ ' : '') + 'Health' + (count ? ' · ' + count + ' queued' : '');
    health.classList.toggle('warning', !!lastHealth?.warning);
  }
  function section(tag, label) {
    const el = document.createElement(tag);
    el.textContent = label;
    panel.append(el);
    return el;
  }
  function table(head, records) {
    const el = section('table', '');
    for (const [i, values] of [head, ...records].entries()) {
      const tr = el.insertRow();
      for (const v of values) {
        const td = document.createElement(i ? 'td' : 'th');
        td.textContent = v;
        tr.append(td);
      }
    }
  }
  async function cancelPrompt(item, button) {
    button.disabled = true;
    try {
      const res = await fetch(config.content, {method:'POST', redirect:'error',
        headers:{'Content-Type':'application/json', 'X-CSRFToken':config.dataset.csrf},
        body:JSON.stringify({cancel:item.id})});
      if (!res.ok) throw new Error();
      const result = await res.json();
      receipt(result);
      button.textContent = result.state === 'cancelled' ? 'Cancelled' : 'Already claimed';
      queue = queue.filter(p => p.id !== item.id);
      indicator();
    } catch {
      button.textContent = 'Cancellation unconfirmed · Retry';
      button.disabled = false;
    }
  }
  function showHealth(h) {
    panel.replaceChildren();
    section('button', 'Close').onclick = () => panel.close();
    if (queue.length) section('h3', 'Queued prompts');
    for (const p of queue) {
      const row = section('p', p.session + ' · ' + p.host + (p.live ? ' ' : ' · unreachable '));
      const a = document.createElement('a');
      a.href = '?turn=' + encodeURIComponent(p.id);
      a.textContent = 'View prompt';
      const b = document.createElement('button');
      b.textContent = 'Cancel delivery';
      b.onclick = () => cancelPrompt(p,b);
      row.append(a,' ',b);
    }
    if (!h) return section('p','Health data unavailable.');
    section('h3','Recording');
    table(['Host','Last check','Pending','Oldest pending','Errors','Rejected'], h.hosts.map(r =>
      [r.host,date(r.seen),r.pending,date(r.oldest),r.errors,r.rejected]));
    section('h3','Curation · last run ' + date(h.last));
    const q = h.queue, u = h.usage;
    section('p', q.pending + ' pending · oldest ' + date(q.oldest) + ' · ' + q.partial + ' partial · ' + q.failed + ' failed');
    section('p', 'Last 24h · ' + u.exchanges + ' reviewed · ' + u.calls + ' calls · ' + u.failures + ' errors · ' + u.retries + ' retries');
    section('p', u.input_tokens + ' input + ' + u.cached_tokens + ' cached · ' + u.output_tokens + ' output tokens');
    const pricing = section('a','Estimated USD ' + u.low.toFixed(4) + '–' + (2*u.low).toFixed(4) + ' · Flash list prices for reported usage');
    pricing.href = 'https://api-docs.deepseek.com/quick_start/pricing/';
    pricing.target = '_blank';
    pricing.rel = 'noreferrer';
    section('h3','Last recorded dialog');
    table(['Session','Host','Dialog time','Last write'], h.sessions.map(s => [s.name,s.host,date(s.last),date(s.arrival)]));
  }
  async function checkHealth(detail = false) {
    try {
      const res = await fetch(config.dataset.health + (detail ? '?detail=1' : ''), {cache:'no-store',redirect:'error'});
      if (!res.ok) throw new Error();
      lastHealth = await res.json();
      if (detail) showHealth(lastHealth);
    } catch {
      lastHealth = {warning:true};
      if (detail) showHealth(null);
    }
    indicator();
  }
  health.onclick = () => {
    panel.replaceChildren();
    section('p','Checking…');
    panel.showModal();
    checkHealth(true);
  };
  if (config.dataset.health) {
    checkHealth();
    setInterval(() => { if (!document.hidden) checkHealth(); }, 60000);
  } else health.hidden = true;
  // Team messages never enter the private prompt broker. The human reviews
  // a fresh destination list on TeamComms before any publishing request.
  const teamId = id => id?.startsWith('team:');
  function teamChoices(directory) {
    if (!config.dataset.team || !directory?.owner) return [];
    const people = directory.people || [];
    const count = people.reduce((n, p) => n + p.count, 0);
    return [{id:'all', name:'All', count}, ...people].map(p => ({
      id:'team:' + p.id, name:'TeamComms · ' + p.name, owner:directory.owner, target:p.id,
      summary:directory.people ? p.count + ' online' : 'Check availability on TeamComms',
    }));
  }
  function openReview(chosen) {
    const url = new URL(config.dataset.team);
    url.hash = new URLSearchParams({draft:JSON.stringify({
      owner:chosen.owner, target:chosen.target, message_id:request, content:field.value,
    })}).toString();
    window.open(url.href, '_blank', 'noopener,noreferrer');
    report('Review and send in the TeamComms tab · Draft retained here');
  }
  function controls() {
    const chosen = choices.find(s => s.id === target);
    const value = chosen ? chosen.state || 'unknown' : 'offline';
    const activityLabel = {active:'Working', idle:'Idle', offline:'Unreachable', unresponsive:'Unresponsive'}[value] || 'State unknown';
    const team = teamId(target);
    const summary = target ? (chosen?.name || label) + ' · ' + (chosen?.summary || activityLabel) : '';
    send.textContent = team ? 'Review' : 'Send';
    field.placeholder = team ? 'Write a TeamComms message…' : 'Write a prompt…';
    field.setAttribute('aria-label', team ? 'TeamComms message' : 'Prompt');
    state.hidden = !summary;
    state.dataset.state = value;
    state.title = team ? 'Recipients are checked again on TeamComms.' : 'Last reported session activity. Updates can take about 15 seconds.';
    if (state.textContent !== summary) state.textContent = summary;
    send.disabled = pending || !chosen || chosen.state === 'unresponsive' || !field.value.trim();
    picker.disabled = pending;
    field.readOnly = pending;
    const hint = !chosen ? 'Choose a live session' : team ? 'Review as yourself in a new tab' : chosen.delivery === 'codex_app_server'
      ? 'Start a turn or steer the current turn' : chosen.delivery === 'claude_socket'
      ? 'Send at the next turn boundary' : 'Queue for the next input';
    picker.title = chosen ? label + ' · ' + hint : hint;
    send.title = (team ? 'Shift-Return to review · ' : 'Shift-Return to send · ') + picker.title;
  }
  function populate() {
    if (!manual && !pending && !(field.value && target)) {
      const matches = choices.filter(s => !teamId(s.id) && scope && (s.name === scope || s.native_id === scope));
      target = matches.length === 1 ? matches[0].id : '';
    }
    items = choices.map(s => {
      if (teamId(s.id)) return [s.id, s.name];
      const duplicate = choices.some(t => t.id !== s.id && t.name === s.name && t.host === s.host);
      return [s.id, [s.name, s.host, s.model || s.client, duplicate && s.native_id.slice(0,8),
                     ['codex_queue','pull'].includes(s.delivery) && 'queued'].filter(Boolean).join(' · ')];
    });
    const selected = items.find(([id]) => id === target);
    if (selected) {
      label = selected[1];
      if (!teamId(target)) remember(target);
    } else if (target) items.push([target, label + ' · offline']);
    else label = '';
    const title = target ? label + (selected ? '' : ' · offline') : 'Choose session';
    if (picker.textContent !== title) picker.textContent = title;
    try {
      if (target && !teamId(target)) sessionStorage.setItem(destinationKey, JSON.stringify({target, label}));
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
    const team = items.filter(([id]) => teamId(id));
    const sessions = items.filter(([id]) => !teamId(id)).sort(([a], [b]) => score(a) - score(b));
    for (const [id, title] of [...team, ...sessions]) {
      const option = document.createElement('button');
      option.type = 'button';
      option.setAttribute('role', 'menuitemradio');
      option.setAttribute('aria-checked', String(id === target));
      option.tabIndex = -1;
      option.textContent = title;
      if (teamId(id)) option.className = 'team-option';
      option.disabled = !choices.some(s => s.id === id);
      option.onclick = () => {
        closeMenu();
        if (!choices.some(s => s.id === id)) return;
        if (id !== target) {
          request = '';
          if (teamId(id) || teamId(target)) last = null;
        }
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
    const current = menu.querySelector('[aria-checked=true]:enabled');
    (current || [...menu.children].reverse().find(el => !el.disabled))?.focus();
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
    if (teamId(target)) {
      const chosen = choices.find(s => s.id === target);
      if (chosen) openReview(chosen);
      return;
    }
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
      if (response.status === 413) return report('The server cannot accept a request this large. Draft retained.', true);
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
    receipt: () => last && !['acknowledged','failed','cancelled'].includes(last.state) ? last.id : '',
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
    update(targets, result, sessions, queued, directory) {
      queue = queued || [];
      indicator();
      activity = sessions || {};
      choices = [...(targets || []), ...teamChoices(directory)];
      populate();
      receipt(result);
    },
  };
};
