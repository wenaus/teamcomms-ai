/* The same anchored control edits a saved item or a draft. */
'use strict';
window.boardLabels = (() => {
  const icons = {
    topic:'M3 5a2 2 0 0 1 2-2h4l3 3h7a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z',
    tag:'M3 4a1 1 0 0 1 1-1h8l9 9-9 9-9-9ZM8 8h.01',
    add:'M12 5v14M5 12h14', check:'M4 12l5 5L20 6',
    remove:'M6 6l12 12M6 18L18 6', search:'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 6 6'
  };
  function icon(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(svg.namespaceURI, 'path');
    path.setAttribute('d', icons[name]);
    svg.append(path);
    return svg;
  }
  function element(tag, text = '', cls = '') {
    const el = document.createElement(tag);
    el.className = cls;
    el.textContent = text;
    return el;
  }
  function button(symbol, text, run, cls) {
    const b = element('button', '', cls);
    b.type = 'button';
    b.append(icon(symbol), element('span', text));
    b.onclick = run;
    return b;
  }
  let active;
  function controls(container, labels, options) {
    const make = (kind, value) => {
      const b = button(value ? kind : 'add', value || 'Add ' + kind,
        () => picker(b, kind, value, labels, options), 'bl-' + kind + (value ? ' assigned' : ''));
      b.title = value ? 'Change or remove ' + kind + ' · ' + value : 'Add ' + kind;
      b.setAttribute('aria-haspopup', 'dialog');
      b.setAttribute('aria-expanded', 'false');
      return b;
    };
    container.classList.add('board-labels');
    container.replaceChildren(make('topic', labels.topic), ...labels.tags.map(t => make('tag', t)), make('tag', ''));
  }
  function picker(anchor, kind, value, initial, options) {
    if (active) {
      const same = active.anchor === anchor;
      if (!active.close() || same) return;
    }
    const topic = kind === 'topic', multi = !topic && !value;
    const panel = element('div', '', 'board-picker bl-' + kind);
    panel.popover = 'manual';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', value ? 'Change ' + kind : 'Add ' + kind);
    const search = element('div', '', 'bl-search'), field = element('input');
    field.type = 'text';
    field.autocomplete = 'off';
    field.maxLength = 80;
    field.placeholder = topic ? 'Find or create a topic' : 'Find or create a tag';
    field.setAttribute('aria-label', field.placeholder);
    search.append(icon('search'), field);
    const list = element('div', '', 'bl-options'), info = element('div', '', 'bl-info');
    const actions = element('div', '', 'bl-actions');
    info.setAttribute('role', 'status');
    panel.append(search, list, info, actions);
    const owner = anchor.closest('dialog') || document.body;
    owner.append(panel);
    const events = new AbortController();
    const selected = new Set();
    const key = text => text.toLowerCase();
    const used = new Set((topic ? [] : initial.tags).map(key));
    let busy = false, choices = [], parents = {}, loaded = false;
    function place() {
      if (!panel.isConnected) return;
      const rect = anchor.getBoundingClientRect(), view = window.visualViewport;
      const top = view?.offsetTop || 0, left = view?.offsetLeft || 0;
      const bottom = top + (view?.height || innerHeight), right = left + (view?.width || innerWidth);
      const below = bottom - rect.bottom, above = rect.top - top;
      const up = below < 300 && above > below;
      panel.style.maxHeight = Math.max(120, (up ? above : below) - 14) + 'px';
      panel.style.left = Math.max(left + 8, Math.min(rect.right, right - 8) - panel.offsetWidth) + 'px';
      panel.style.top = Math.max(top + 6, Math.min(bottom - panel.offsetHeight - 6,
        up ? rect.top - panel.offsetHeight - 6 : rect.bottom + 6)) + 'px';
    }
    const resize = new ResizeObserver(place);
    function close(focus = false) {
      if (busy) return false;
      events.abort();
      resize.disconnect();
      anchor.setAttribute('aria-expanded', 'false');
      panel.remove();
      active = null;
      if (focus && anchor.isConnected) anchor.focus({preventScroll:true});
      return true;
    }
    active = {anchor, close};
    anchor.setAttribute('aria-expanded', 'true');
    const on = (target, name, fn) => target?.addEventListener(name, fn, {signal:events.signal, capture:true});
    on(document, 'pointerdown', e => {
      if (panel.contains(e.target) || anchor.contains(e.target)) return;
      if (!close()) { e.preventDefault(); e.stopPropagation(); }
    });
    on(document, 'focusin', e => { if (!panel.contains(e.target) && e.target !== anchor) close(); });
    on(document, 'scroll', e => { if (!panel.contains(e.target)) place(); });
    on(window, 'resize', place);
    on(window.visualViewport, 'resize', place);
    on(window.visualViewport, 'scroll', place);
    on(owner, 'close', () => close());
    async function apply(names) {
      if (busy) return;
      const labels = {
        topic:topic ? names[0] || '' : initial.topic,
        tags:topic ? initial.tags : value ? initial.tags.flatMap(t => t === value ? names : [t]) :
          [...initial.tags, ...names]
      };
      if (labels.tags.length > 49) { info.textContent = 'Up to 49 tags per item.'; return; }
      busy = true;
      search.inert = list.inert = actions.inert = true;
      info.textContent = 'Saving…';
      try {
        await options.apply(labels, info);
        busy = false;
        close(true);
      } catch (error) {
        busy = false;
        search.inert = list.inert = actions.inert = false;
        info.textContent = error.message || 'No changes saved.';
        field.focus();
      }
    }
    function choose(name) {
      if (!multi) return apply([name]);
      if (selected.has(name)) selected.delete(name); else selected.add(name);
      field.value = '';
      render();
      field.focus();
    }
    function render() {
      if (busy || !panel.isConnected) return;
      const query = field.value.trim(), term = key(query);
      const reserved = !topic && ['scroll-board', 'scroll-comment'].includes(term);
      const names = [...new Set([...selected, ...choices])];
      const rank = name => key(name) === term ? 0 : key(name).startsWith(term) ? 1 : 2;
      const matches = names.filter(name => !used.has(key(name)) && name !== value &&
        (key(name).includes(term) || (Object.hasOwn(parents, name) && key(parents[name]).includes(term))));
      if (term) matches.sort((a,b) => rank(a) - rank(b));
      list.replaceChildren();
      actions.replaceChildren();
      info.textContent = '';
      for (const name of matches) {
        const b = button(selected.has(name) ? 'check' : kind, name, () => choose(name));
        if (multi) b.setAttribute('aria-pressed', selected.has(name));
        if (topic && Object.hasOwn(parents, name)) b.append(element('small', parents[name]));
        list.append(b);
      }
      const exists = names.some(name => key(name) === term);
      if (query && !reserved && !exists && !used.has(term) && key(value) !== term) {
        list.append(button('add', 'Create “' + query + '”', () => choose(query), 'bl-create'));
      }
      if (value) actions.append(button('remove', 'Remove “' + value + '”', () => apply([]), 'bl-remove'));
      if (selected.size) {
        const verb = options.team && !options.draft ? 'Review' : 'Add';
        actions.append(button('check', verb + ' ' + selected.size + (selected.size === 1 ? ' tag' : ' tags'),
          () => apply([...selected]), 'bl-apply'));
      }
      if (reserved) info.textContent = 'Reserved for Scroll.';
      else if (term && (used.has(term) || key(value) === term)) info.textContent = 'Already on this item.';
      else if (!list.children.length) info.textContent = loaded ? 'Type a name to create a ' + kind + '.' : 'Loading…';
      list.scrollTop = 0;
      place();
    }
    panel.onkeydown = event => {
      event.stopPropagation();
      if (event.isComposing) return;
      if (event.key === 'Escape') { event.preventDefault(); close(true); return; }
      const items = [...panel.querySelectorAll('input,button')];
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        items[(items.indexOf(event.target) + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus();
      }
      if (event.key === 'Enter' && event.target === field) {
        event.preventDefault();
        if (!field.value.trim()) actions.querySelector('.bl-apply')?.click();
        else (list.querySelector('.bl-create') || list.firstChild)?.click();
      }
    };
    field.oninput = render;
    panel.showPopover();
    resize.observe(panel);
    render();
    field.focus({preventScroll:true});
    options.choices().then(data => {
      choices = topic ? data.topics : data.tags;
      parents = topic ? data.parents || {} : {};
      loaded = true;
      render();
    }).catch(() => { info.textContent = 'Scroll choices unavailable. You can still enter a name.'; });
  }
  return controls;
})();
