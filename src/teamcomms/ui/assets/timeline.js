'use strict';
// Topic activity uses the same clock, session selection and history as Scroll.
window.dialogTimeline = function ({node, button, chip, go, readingTime, productLink, artifactLabel}) {
  const ranges = [1, 3, 6, 12, 24, 48, 72, 168, 336, 720];
  const day = time => new Date(time * 1000).toLocaleDateString('en-GB', {day:'numeric', month:'short'});
  const minute = time => new Date(time * 1000).toLocaleTimeString('en-GB', {hour:'2-digit', minute:'2-digit'});
  const period = span => day(span.start) + ' ' + minute(span.start) + ' – ' +
    (day(span.end) === day(span.start) ? '' : day(span.end) + ' ') + minute(span.end);
  function elapsed(seconds) {
    const minutes = Math.round(seconds / 60);
    if (!minutes) return '<1m';
    const parts = [Math.floor(minutes/1440) + 'd', Math.floor(minutes/60)%24 + 'h', minutes%60 + 'm'];
    return parts.filter(p => parseInt(p)).join(' ');
  }
  let hours = 24, startAt = 0, until = 0, interval = '', active = null, collapsed = false;
  // Stable, well separated hues for neighboring identifiers, including after renames.
  const color = id => 'hsl(' + ((Number(id) * 137.508 + 202) % 360) + ' 73% 74%)';
  const boundary = id => active && (active.first === id || active.last === id);
  let axis = null, frame = 0;
  function track() {
    if (!axis || frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (!axis) return;
      const {tracks, start, end} = axis;
      const stamp = readingTime();
      const visible = stamp >= start && stamp < end;
      tracks.classList.toggle('has-position', visible);
      if (visible && stamp !== axis.stamp) {
        tracks.style.setProperty('--reading-position', 100*(stamp-start)/(end-start) + '%');
        axis.stamp = stamp;
      }
    });
  }
  if (readingTime) {
    const resize = new ResizeObserver(track);
    resize.observe(document.querySelector('main'));
    resize.observe(document.getElementById('turns'));
  }
  function restore(p) {
    axis = null;
    hours = ranges.includes(Number(p.get('hours'))) ? Number(p.get('hours')) : 24;
    until = Math.min(Math.ceil(Date.now()/60000)*60, Math.max(0, Number(p.get('until')) || 0));
    startAt = Number(p.get('start')) || 0;
    interval = p.get('interval') || '';
    active = null;
  }
  function parameters(p, save, feed = false) {
    if (feed || hours !== 24) p.set('hours', hours);
    if (startAt) p.set('start', startAt);
    if (until) p.set('until', until);
    else if (startAt && feed) {
      p.set('until', nowEnd());
      p.set('live', '1');
    }
    if (interval && save) p.set('interval', interval);
  }
  // A marker represents the references that fit at this point on the time axis.
  // Regroup on resize so close neighbors can separate in a narrower time window.
  let artifactResize, hideTimer, owner;
  const markerByRef = new Map();
  const referenceKey = ref => ref.turn + ' ' + ref.url;
  function bindReference(item, ref) {
    const key = referenceKey(ref);
    item.dataset.reference = key;
    const mark = on => markerByRef.get(key)?.classList.toggle('ref-match', on);
    item.onmouseenter = item.onfocusin = () => mark(true);
    item.onmouseleave = item.onfocusout = () => mark(false);
  }
  function markReferences(marker) {
    const list = document.getElementById('links');
    let first;
    for (const item of list.querySelectorAll('.product')) {
      const match = !!marker && markerByRef.get(item.dataset.reference) === marker;
      item.classList.toggle('ref-match', match);
      if (match && !first) first = item;
    }
    if (first) {
      const box = list.getBoundingClientRect(), target = first.getBoundingClientRect();
      if (target.top < box.top || target.bottom > box.bottom) list.scrollTop += target.top - box.top;
    }
  }
  const menu = node('div', undefined, 'time-artifacts');
  menu.id = 'time-artifacts';
  menu.popover = 'auto';
  document.body.append(menu);
  const browsing = () => menu.matches(':popover-open');
  function dismiss() {
    clearTimeout(hideTimer);
    if (browsing()) menu.hidePopover();
    markReferences(null);
    owner = null;
  }
  menu.onbeforetoggle = e => {
    if (e.newState === 'closed') markReferences(null);
  };
  function deferHide() {
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => {
      if (!menu.matches(':hover, :focus-within')) dismiss();
    }, 150);
  }
  menu.onmouseenter = () => clearTimeout(hideTimer);
  menu.onmouseleave = menu.onfocusout = deferHide;
  function preview(marker, group) {
    clearTimeout(hideTimer);
    markReferences(marker);
    if (owner === marker && browsing()) return;
    owner = marker;
    menu.replaceChildren();
    for (const ref of group) {
      const row = node('div');
      row.append(node('time', day(ref.stamp) + ' ' + minute(ref.stamp)), productLink(ref.url, ref.title));
      menu.append(row);
    }
    if (!browsing()) menu.showPopover({source:marker});
    const box = marker.getBoundingClientRect();
    menu.style.left = Math.max(4, Math.min(box.left, innerWidth-menu.offsetWidth-6)) + 'px';
    const below = Math.max(box.bottom, document.getElementById('links').getBoundingClientRect().bottom);
    menu.style.top = (below+menu.offsetHeight+5 <= innerHeight ? below+2 :
      Math.max(4, box.top-menu.offsetHeight-2)) + 'px';
    menu.scrollTop = 0;
  }
  let sort;
  try { sort = localStorage.getItem('scroll.topicSort'); } catch {}
  function setSort(order) {
    sort = order;
    try { localStorage.setItem('scroll.topicSort', sort); } catch {}
  }
  function artifactRow(tracks, refs, start, width, redraw, add, groups) {
    const row = node('div', undefined, 'time-lane artifact-lane');
    const line = node('div', undefined, 'time-line');
    const title = 'Artifacts';
    const tools = node('div', undefined, 'lane-tools');
    for (const [order, label] of [['recent', 'Most recent topics first'], ['alpha', 'Sort topics alphabetically'], ['manual', 'Manual topic order']]) {
      const control = button('A↓Z', () => {
        setSort(order);
        const band = tracks.parentElement;
        redraw();
        band.querySelector('.topic-sort[aria-pressed=true]')?.focus();
      }, label);
      control.className = 'topic-sort';
      control.setAttribute('aria-label', label);
      control.setAttribute('aria-pressed', order === sort);
      if (order === 'recent') control.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true">' +
        '<circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="2.4"/>' +
        '<path d="M12 6.5v5.8l4 2.4" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
      if (order === 'manual') control.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" ' +
        'stroke="currentColor" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
        '<path d="M5 3v18M2 6l3-3 3 3M2 18l3 3 3-3M12 5h10M12 12h10M12 19h10"/></svg>';
      tools.append(control);
    }
    add.className = 'topic-add';
    add.title = 'Add topic';
    add.setAttribute('aria-label', add.title);
    add.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" ' +
      'stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">' +
      '<path d="M2 5Q2 4 3 4H9L12 7H21Q22 7 22 8V19Q22 20 21 20H3Q2 20 2 19Z"/>' +
      '<path d="M12 10.5V16.5M9 13.5H15"/></svg>';
    tools.append(add);
    for (const show of [true, false]) {
      const label = show ? 'Expand all topics' : 'Collapse all topics';
      const control = button('', () => {
        if (show) groups.forEach(id => expanded.add(id));
        else expanded.clear();
        redraw();
      }, label);
      control.className = 'topic-fold';
      control.setAttribute('aria-label', label);
      control.disabled = !groups.some(id => expanded.has(id) !== show);
      const path = show ? 'M6 9l6-6 6 6M6 15l6 6 6-6' : 'M6 3l6 6 6-6M6 21l6-6 6 6';
      control.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" stroke="currentColor" ' +
        'stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" fill="none"><path d="' + path + '"/></svg>';
      tools.append(control);
    }
    tools.append((refs.length && artifactLabel?.(title)) || node('span', title));
    row.append(tools, line);
    tracks.append(row);
    let previousWidth = 0;
    function arrange() {
      const pixels = line.clientWidth;
      if (!pixels || pixels === previousWidth) return;
      previousWidth = pixels;
      dismiss();
      markerByRef.clear();
      const groups = [];
      for (const ref of refs) {
        const x = Math.max(9, Math.min(pixels-9, pixels*(ref.stamp-start)/width));
        if (!groups.length || x-groups.at(-1).x >= 18) groups.push({x, refs:[]});
        groups.at(-1).refs.push(ref);
      }
      line.replaceChildren();
      for (const {x, refs:group} of groups) {
        const single = group.length === 1;
        const marker = single ? productLink(group[0].url, '+') : node('button', '+');
        if (!marker) continue;
        for (const ref of group) markerByRef.set(referenceKey(ref), marker);
        marker.className = 'artifact-marker';
        marker.removeAttribute('title');
        marker.setAttribute('aria-label', group.map(r => r.title).join(' · '));
        marker.style.left = x + 'px';
        marker.onmouseenter = () => preview(marker, group);
        marker.onfocus = () => markReferences(marker);
        marker.onmouseleave = marker.onblur = deferHide;
        if (!single) {
          marker.setAttribute('aria-controls', menu.id);
          marker.onclick = () => {
            preview(marker, group);
            menu.querySelector('a').focus({preventScroll:true});
          };
        }
        line.append(marker);
      }
    }
    arrange();
    artifactResize = new ResizeObserver(arrange);
    artifactResize.observe(line);
  }
  const expanded = new Set();
  function plot({band, data, items, current, all, toggle, add, redraw, dropOnTopic, deleteButton}) {
    artifactResize?.disconnect();
    dismiss();
    markerByRef.clear();
    const {start, end, lanes, artifacts = []} = data.timeline;
    const width = end - start;
    const now = Math.ceil(Date.now()/60000)*60;
    const move = stamp => go({start:Math.min(now, stamp)-width, until:stamp >= now ? 0 : stamp});
    const bar = node('div', undefined, 'time-controls');
    const fold = button((collapsed ? '▸' : '▾') + ' Topics', () => { collapsed = !collapsed; redraw(); },
      collapsed ? 'Show timeline' : 'Collapse timeline');
    fold.setAttribute('aria-expanded', !collapsed);
    const earlier = button('‹', () => move(start), 'Earlier window');
    const later = button('›', () => move(end + width), 'Later window');
    later.disabled = end >= now;
    bar.append(fold, earlier, later);
    const relevant = items.filter(t => lanes[t.id] || t.id === current ||
      data.timeline.branches?.includes(t.id) || !t.parent && !t.count && !t.auto);
    const visible = all ? items : relevant;

    if (relevant.length < items.length || all)
      bar.append(button(all ? 'In range' : 'Browse topics', toggle,
        all ? 'Only topics in this window' : 'Browse all topics'));
    if (collapsed || (!visible.length && !artifacts.length)) bar.append(add);
    const labels = node('div', undefined, 'time-scale');
    const hint = node('span', '', 'time-hint');
    hint.setAttribute('role', 'status');
    bar.append(hint);
    const tracks = node('div', undefined, 'topic-lanes');
    axis = null;
    band.replaceChildren(bar);
    band.classList.add('with-time');
    band.hidden = false;
    if (collapsed) return;
    if (!visible.length && !artifacts.length) {
      hint.textContent = 'No highlights in this window';
      return;
    }
    const ticks = node('div', undefined, 'time-ticks');
    for (let i = 0; i <= 6; i++) {
      const t = start + width * i/6;
      const mark = node('span', width >= 3*86400 ? day(t) : minute(t));
      mark.style.left = (100*i/6) + '%';
      if (i === 0 || i === 6) mark.style.transform = i ? 'translateX(-100%)' : 'none';
      ticks.append(mark);
    }
    labels.append(node('span'), ticks);
    band.append(labels, tracks);
    const saved = data.order || {};
    sort ||= Object.keys(saved).length ? 'manual' : 'recent';
    const byName = new Intl.Collator(undefined, {sensitivity:'base', numeric:true});
    const latest = t => all ? t.latest : lanes[t.id]?.at(-1)?.end || t.latest;
    const rank = t => {
      const index = saved[t.parent || '']?.indexOf(t.id) ?? -1;
      return index < 0 ? Infinity : index;
    };
    const sorted = [...visible].sort((a, b) =>
      (sort === 'manual' && rank(a) - rank(b)) ||
      (sort !== 'alpha' && latest(b) - latest(a)) || byName.compare(a.name, b.name));
    const children = new Map();
    const ids = new Set(sorted.map(t => t.id));
    for (const t of sorted) {
      if (!t.parent || !ids.has(t.parent)) continue;
      if (!children.has(t.parent)) children.set(t.parent, []);
      children.get(t.parent).push(t);
    }
    artifactRow(tracks, artifacts, start, width, redraw, add, [...children.keys()]);
    const ordered = [];
    for (const t of sorted) {
      if (children.has(t.parent)) continue;
      ordered.push(t);
      if (expanded.has(t.id)) ordered.push(...(children.get(t.id) || []));
    }
    for (const t of ordered) {
      const row = node('div', undefined, 'time-lane');
      row.style.setProperty('--ink', color(t.id));
      const name = node('div', undefined, 'lane-name');
      if (children.has(t.id)) {
        const shown = expanded.has(t.id);
        const arrow = button(shown ? '▾' : '▸', () => {
          if (shown) expanded.delete(t.id); else expanded.add(t.id);
          redraw();
        }, (shown ? 'Hide' : 'Show') + ' subtopics of ' + t.name);
        arrow.setAttribute('aria-expanded', shown);
        arrow.setAttribute('aria-label', arrow.title);
        name.append(arrow);
      } else if (children.has(t.parent)) name.classList.add('subtopic');
      name.prepend(chip(t, t.id === current));
      if (deleteButton) name.append(deleteButton(t));
      // Target the row edges for ordering and the name itself for filing.
      dropOnTopic?.(name, t, row, ordered);
      const line = node('div', undefined, 'time-line');
      row.append(name, line);
      tracks.append(row);
      for (const segment of lanes[t.id] || []) {
        const text = segment.count + (segment.count === 1 ? ' turn' : ' turns') +
          (segment.title ? ' · ' + segment.title : '') + ' · ' + elapsed(segment.end-segment.start) + ' · ' + period(segment);
        const b = button('', () => go({topic:t.id, first:segment.first, turn:segment.first, hours, until:end}),
          t.name + ' · ' + text);
        b.className = 'time-segment';
        b.setAttribute('aria-label', b.title);
        b.setAttribute('aria-pressed', t.id === current && segment.first === active?.first);
        b.style.left = 100*(segment.start-start)/width + '%';
        b.style.width = 100*(segment.end-segment.start)/width + '%';
        b.onmouseenter = b.onfocus = () => { hint.textContent = text; };
        b.onmouseleave = b.onblur = () => { hint.textContent = ''; };
        line.append(b);
      }
    }
    if (active || startAt) {
      axis = {tracks, start, end};
      track();
    }
  }
  function title(summary, topics, id) {
    if (!active) return;
    const jump = (turn, label) => button(label, () => go({topic:id, first:active.first, turn, hours, until}),
      'Jump to ' + (turn === active.first ? 'first' : 'last') + ' turn');
    const group = node('div', undefined, 'time-period');
    group.append(jump(active.first, day(active.start) + ' ' + minute(active.start)), '–',
      jump(active.last, (day(active.end) !== day(active.start) ? day(active.end) + ' ' : '') + minute(active.end)));
    group.append(node('span', elapsed(active.end-active.start)));
    for (const other of active.topics) {
      if (other === id || !topics.has(other)) continue;
      const tag = node('span', topics.get(other).name);
      tag.style.color = color(other);
      group.append(tag);
    }
    summary.insertBefore(group, summary.children[1]);
  }
  function mark(article, top, row, id) {
    if (!boundary(row.id)) return;
    const first = row.id === active.first, last = row.id === active.last;
    article.style.setProperty('--ink', color(id));
    article.classList.add('time-edge');
    const tag = node('strong', first && last ? 'Start · End' : first ? 'Start' : 'End', 'time-flag');
    top.prepend(tag);
  }
  const el = id => document.getElementById(id);
  const dialog = el('time-picker');
  const from = el('time-from'), to = el('time-to');
  const rail = el('time-track'), bar = el('time-selection'), duration = el('time-duration');
  const scale = el('time-range').querySelector('.time-scale-ends');
  const local = t => {
    const d = new Date(t * 1000);
    return new Date(d.getTime() - d.getTimezoneOffset()*60000).toISOString().slice(0, 16);
  };
  const seconds = input => new Date(input.value).getTime()/1000;
  const nowEnd = () => (Math.floor(Date.now()/60000)+1)*60;
  const snap = t => Math.round(t / 60) * 60;
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  // One selection [a,b) on a separate, variable time scale. The fields
  // display the first and last included minutes, as does the dialog feed.
  let a, b, origin, span, live, drag, zoom;
  const stamp = t => span >= 31536000 ? local(t).slice(0, 10)
    : (span >= 86400 ? day(t) + ' ' : '') + minute(t);
  function paint() {
    const width = rail.clientWidth;
    const start = (a - origin) / span * width, end = (b - origin) / span * width;
    const size = Math.max(5, end - start);
    bar.style.left = clamp(drag?.edge === 'start' ? end-size : start, 0, width-size) + 'px';
    bar.style.width = size + 'px';
    el('time-total').textContent = duration.textContent = elapsed(b-a);
    duration.hidden = size < duration.textContent.length * 8 + 40;
    scale.firstChild.textContent = stamp(snap(origin));
    scale.lastChild.textContent = snap(origin + span) >= live ? 'Live' : stamp(snap(origin + span)-60);
  }
  function fit() {
    // Show equal room around past selections where possible. Live is the
    // right limit of the scale, so all spare room is then on the left.
    span = Math.min(live-60, 2*(b-a));
    origin = clamp((a+b-span)/2, 60, live-span);
    paint();
  }
  const liveButton = el('time-now');
  function showEnd(isLive) {
    to.hidden = isLive;
    liveButton.hidden = !isLive;
  }
  liveButton.onclick = () => {
    showEnd(false);
    to.focus();
  };
  to.onblur = () => showEnd(seconds(to)+60 === live);
  function writeFields() {
    from.value = local(a);
    to.value = local(b-60);
    showEnd(b === live);
    to.setCustomValidity('');
  }
  function showPicker() {
    live = nowEnd();
    b = active ? Math.floor(active.end/60)*60+60 : until || live;
    a = active ? Math.floor(active.start/60)*60 : startAt || b-hours*3600;
    from.min = to.min = local(60);
    from.max = to.max = local(live-60);
    writeFields();
    dialog.showModal();
    fit();
  }
  from.oninput = to.oninput = () => {
    to.setCustomValidity('');
    const low = seconds(from), high = seconds(to)+60;
    if (!(low >= 60 && low < high && high <= live)) return;
    a = low;
    b = high;
    fit();
  };

  function anchorScale(width) {
    span = width;
    const fixed = drag.edge === 'start' ? drag.high : drag.low;
    origin = clamp(fixed - drag.anchor * span, 60, live-span);
  }
  function resizeBar() {
    const {edge, position, initial, anchor, base, expanded, low, high} = drag;
    if (edge) {
      const left = edge === 'start';
      // Unwind the zoom on the way back. Returning to the grab point
      // restores the original times even after a long hold at the rail.
      const room = (left ? 0 : 1) - initial;
      const outward = room ? clamp((position-initial) / room, 0, 1) : 0;
      anchorScale(base * Math.pow(expanded/base, outward));
      // Trade travel for precision near the other end. Keep a third of
      // the rail for the selection as its duration approaches one minute.
      const distance = left ? anchor-position : position-anchor;
      const minWidth = 1/3;
      if (distance < minWidth) {
        const fraction = Math.max(0, distance) / minWidth;
        const length = Math.max(60, snap(base * minWidth * fraction * fraction));
        anchorScale(length / minWidth);
        if (left) a = high-length;
        else b = low+length;
      } else {
        const time = snap(origin + position * span);
        if (left) a = clamp(time, 60, b-60);
        else b = clamp(time, a+60, live);
      }
    } else {
      a = clamp(snap(origin + position * span), 60, live-(high-low));
      b = a + high-low;
    }
    writeFields();
    paint();
  }
  function expand(t) {
    zoom = 0;
    if (!drag) return;
    const {edge, position} = drag;
    const left = edge === 'start';
    const pressure = clamp(1 - 10*(left ? position : 1-position), 0, 1);
    if (!pressure || (left ? a <= 60 : b >= live)) return;
    const dt = clamp(t-drag.tick, 0, 64);
    drag.tick = t;
    drag.expanded = Math.min(live-60, drag.expanded * Math.pow(2, dt*pressure/750));
    resizeBar();
    if (drag.expanded < live-60 && (left || origin+span < live)) zoom = requestAnimationFrame(expand);
  }
  bar.onpointerdown = e => {
    if (drag || e.button !== 0 || !e.isPrimary) return;
    e.preventDefault();
    const edge = e.target.dataset.edge;
    const rect = rail.getBoundingClientRect();
    const position = ((edge === 'end' ? b : a)-origin)/span;
    drag = {id:e.pointerId, edge, low:a, high:b, x:e.clientX, width:rect.width,
      position, initial:position, base:span, expanded:span,
      anchor:((edge === 'start' ? b : a)-origin)/span};
    bar.setPointerCapture(e.pointerId);
  };
  bar.onpointermove = e => {
    if (!drag || e.pointerId !== drag.id) return;
    drag.position = clamp(drag.initial + (e.clientX-drag.x)/drag.width, 0, 1);
    resizeBar();
    if (drag.edge && !zoom) {
      drag.tick = performance.now();
      zoom = requestAnimationFrame(expand);
    }
  };
  function finish(e) {
    if (!drag || (e.pointerId != null && e.pointerId !== drag.id)) return;
    cancelAnimationFrame(zoom);
    zoom = 0;
    if (e.type === 'pointercancel') {
      a = drag.low;
      b = drag.high;
      writeFields();
    }
    drag = null;
    if (dialog.open) fit();
  }
  bar.onlostpointercapture = bar.onpointerup = bar.onpointercancel = dialog.onclose = finish;
  new ResizeObserver(() => { if (dialog.open && !drag) paint(); }).observe(rail);
  function choose(start, end) {
    dialog.close();
    go({start, until:end === live ? 0 : end});
  }
  for (const n of ranges) {
    const preset = node('button', n < 24 ? n + 'h' : n/24 + 'd');
    preset.type = 'button';
    preset.onclick = () => choose(nowEnd()-n*3600, 0);
    el('time-presets').append(preset);
  }
  el('time-form').onsubmit = e => {
    e.preventDefault();
    if (seconds(to) < seconds(from)) {
      to.setCustomValidity('End must be at or after the start.');
      to.reportValidity();
      return;
    }
    choose(seconds(from), seconds(to)+60);
  };
  el('time-close').onclick = () => dialog.close();
  el('time-live').onclick = () => choose(0, 0);
  function label(defaultText) {
    if (active) return period(active);
    if (startAt) return until ? period({start:startAt, end:until-60})
      : day(startAt) + ' ' + minute(startAt) + ' – Live';
    return defaultText + ' · ' + hours + 'h';
  }
  return {plot, setSort, expand: id => expanded.add(id), browsing, bindReference, track, color, boundary, mark, restore, parameters, title, showPicker, label,
    fixed:() => Boolean(interval || until),
    select(span) { active = span; }};
};
