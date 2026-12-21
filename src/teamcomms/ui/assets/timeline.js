'use strict';
// Topic activity uses the same clock, session selection and history as Scroll.
window.dialogTimeline = function ({node, button, chip, go, readingTime}) {
  const ranges = [1, 3, 6, 12, 24, 48, 72, 168, 336, 720];
  const day = time => new Date(time * 1000).toLocaleDateString('en-GB', {day:'numeric', month:'short'});
  const minute = time => new Date(time * 1000).toLocaleTimeString('en-GB', {hour:'2-digit', minute:'2-digit'});
  const period = span => day(span.start) + ' ' + minute(span.start) + ' – ' +
    (day(span.end) === day(span.start) ? '' : day(span.end) + ' ') + minute(span.end);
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
    if (interval && save) p.set('interval', interval);
  }
  function plot({band, data, items, current, all, toggle, add, redraw}) {
    const {start, end, lanes} = data.timeline;
    const width = end - start;
    const now = Math.ceil(Date.now()/60000)*60;
    const move = stamp => go({start:Math.min(now, stamp)-width, until:Math.min(now, stamp)});
    const bar = node('div', undefined, 'time-controls');
    const fold = button((collapsed ? '▸' : '▾') + ' Topics', () => { collapsed = !collapsed; redraw(); },
      collapsed ? 'Show timeline' : 'Collapse timeline');
    fold.setAttribute('aria-expanded', !collapsed);
    const earlier = button('‹', () => move(start), 'Earlier window');
    const later = button('›', () => move(end + width), 'Later window');
    later.disabled = end >= now;
    bar.append(fold, earlier, later);
    const relevant = items.filter(t => lanes[t.id] || t.id === current || !t.count && !t.auto);
    const visible = all ? items : relevant;

    if (relevant.length < items.length || all)
      bar.append(button(all ? 'In range' : 'Browse topics', toggle,
        all ? 'Only topics in this window' : 'Browse all topics, including unreviewed matches'));
    bar.append(add);
    const labels = node('div', undefined, 'time-scale');
    const hint = node('span', '', 'time-hint');
    hint.setAttribute('role', 'status');
    bar.append(hint);
    const tracks = node('div', undefined, 'topic-lanes');
    const previous = band.querySelector('.topic-lanes')?.scrollTop || 0;
    axis = null;
    band.replaceChildren(bar);
    band.classList.add('with-time');
    band.hidden = false;
    if (collapsed) return;
    if (!visible.length) {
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
    const ordered = [...visible].sort((a, b) =>
      Number(b.id === current) - Number(a.id === current) ||
      (lanes[b.id]?.at(-1).end || 0) - (lanes[a.id]?.at(-1).end || 0));
    for (const t of ordered) {
      const row = node('div', undefined, 'time-lane');
      row.style.setProperty('--ink', color(t.id));
      const name = chip(t, t.id === current);
      const line = node('div', undefined, 'time-line');
      row.append(name, line);
      tracks.append(row);
      for (const segment of lanes[t.id] || []) {
        const text = (segment.title ? segment.title + ' · ' : '') + period(segment) + ' · ' + segment.count + (segment.count === 1 ? ' turn' : ' turns');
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
    tracks.scrollTop = previous;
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
    for (const other of active.topics) {
      if (other === id || !topics.has(other)) continue;
      const tag = node('span', topics.get(other).name);
      tag.style.color = color(other);
      group.append(tag);
    }
    if (active.title) group.append(node('span', active.title));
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
  const left = el('time-start-slider'), right = el('time-end-slider');
  const local = t => {
    const d = new Date(t * 1000);
    return new Date(d.getTime() - d.getTimezoneOffset()*60000).toISOString().slice(0, 16);
  };
  const seconds = input => new Date(input.value).getTime()/1000;
  const nowEnd = () => (Math.floor(Date.now()/60000)+1)*60;
  function paintRange() {
    const min = Number(left.min), max = Number(left.max);
    const pct = value => 100 * value / Math.max(60, max - min) + '%';
    const rail = el('time-range');
    rail.style.setProperty('--low', pct(left.valueAsNumber - min));
    rail.style.setProperty('--high', pct(max - right.valueAsNumber));
    left.setAttribute('aria-valuetext', from.value.replace('T', ' '));
    right.setAttribute('aria-valuetext', to.value.replace('T', ' '));
  }
  function values(low, high) {
    left.value = low;
    right.value = high;
    from.value = local(low);
    to.value = local(high);
    paintRange();
    to.setCustomValidity('');
  }
  function showPicker() {
    const end = until || nowEnd();
    const low = startAt || end - hours*3600;
    for (const slider of [left, right]) {
      slider.min = Math.min(low, end - 3600);
      slider.max = end - 60;
    }
    from.max = to.max = local(nowEnd()-60);
    values(active ? Math.floor(active.start/60)*60 : low, active ? Math.floor(active.end/60)*60 : end-60);
    dialog.showModal();
  }
  left.oninput = () => values(Math.min(left.valueAsNumber, right.valueAsNumber), right.valueAsNumber);
  right.oninput = () => values(left.valueAsNumber, Math.max(left.valueAsNumber, right.valueAsNumber));
  from.oninput = to.oninput = () => {
    to.setCustomValidity('');
    const a = seconds(from), b = seconds(to);
    if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return;
    for (const slider of [left, right]) {
      slider.min = Math.min(Number(slider.min), a, b);
      slider.max = Math.max(Number(slider.max), a, b);
    }
    left.value = a;
    right.value = b;
    paintRange();
  };
  function choose(start, end) {
    dialog.close();
    go({start, until:end});
  }
  for (const n of ranges) {
    const preset = node('button', n < 24 ? n + 'h' : n/24 + 'd');
    preset.type = 'button';
    preset.onclick = () => choose(nowEnd()-n*3600, nowEnd());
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
    if (startAt && until) return period({start:startAt, end:until-60});
    return defaultText + ' · ' + hours + 'h';
  }
  return {plot, track, color, boundary, mark, restore, parameters, title, showPicker, label,
    fixed:() => Boolean(startAt || interval || until),
    select(span) { active = span; }};
};
