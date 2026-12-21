'use strict';
// Loaded only by hosts that offer personal topics. All labels are plain text.
window.scrollTopics = function ({node, link, open, go, readingTime, reload, report, resized, refreshLinks}) {
  const config = document.querySelector('meta[name="scroll-topics"]');
  const band = node('div', undefined, 'band');
  band.id = 'topic-row';
  band.hidden = true;
  document.getElementById('sources').before(band);
  const dialog = node('dialog');
  dialog.id = 'topic-editor';
  dialog.setAttribute('aria-labelledby', 'topic-heading');
  document.body.append(dialog);
  const error = node('div', undefined, 'topic-error');
  error.setAttribute('role', 'alert');
  let current = '', topics = new Map(), all = false, signature = '', dragging = '', busy = false;
  let listed = [], staged = null, activity = null;
  const timeline = window.dialogTimeline?.({node, button, chip, go, readingTime, productLink, artifactLabel});
  const sessionKey = () => {
    const p = new URLSearchParams(location.search);
    return JSON.stringify([...p.getAll('session'), ...p.getAll('pin')].sort());
  };
  const summary = node('div');
  summary.id = 'topic-summary';
  summary.hidden = true;
  document.getElementById('bands').append(summary);
  const sources = document.getElementById('sources');
  const list = document.getElementById('links');
  let display = '', detailed = false, scope = null, dataForTopic = null;
  const toggle = button('Artifacts', () => setDisplay(display, !detailed));
  const search = node('input');
  search.type = 'search';
  search.id = 'artifact-search';
  search.placeholder = 'Search by name';
  search.autocomplete = 'off';
  search.setAttribute('aria-label', 'Search artifacts by name');
  search.setAttribute('aria-controls', 'links');
  const matches = node('span', '', 'artifact-count');
  matches.setAttribute('role', 'status');
  function filterNames() {
    const query = search.value.trim().toLocaleLowerCase();
    let count = 0;
    for (const row of list.children) {
      row.hidden = !row.firstElementChild.textContent.toLocaleLowerCase().includes(query);
      if (!row.hidden) count++;
    }
    const total = list.childElementCount;
    matches.textContent = query ? count + ' of ' + total : String(total);
  }
  search.oninput = () => { filterNames(); resized(); };
  const plotToggle = button('Artifacts', () => {
    // A saved interval has the full overview plot above a narrower digest.
    const mode = !dataForTopic || dataForTopic.interval ? 'overview' : 'artifacts';
    if (display !== mode) setDisplay(mode);
    else if (!detailed) setDisplay(mode, true);
    else setDisplay('');
  });
  function artifactLabel(title) {
    plotToggle.textContent = title;
    return plotToggle;
  }
  function setDisplay(mode, expand = false) {
    display = mode;
    detailed = expand;
    if (!detailed) search.value = '';
    titleLine();
    refreshLinks();
    resized();
  }
  function updateLabels() {
    const showing = display === 'overview' || display === 'artifacts';
    sources.classList.toggle('artifact-details', showing && detailed);
    toggle.setAttribute('aria-controls', 'links');
    toggle.setAttribute('aria-expanded', detailed);
    toggle.title = detailed ? 'Show compact artifacts' : 'Show one artifact per row with its source and discussion';
    plotToggle.setAttribute('aria-controls', 'links');
    const plotted = display === (dataForTopic && !dataForTopic.interval ? 'artifacts' : 'overview');
    plotToggle.setAttribute('aria-expanded', plotted);
    plotToggle.title = !plotted ? 'Show compact artifacts' : detailed ? 'Hide artifacts' : 'Show artifact details';
  }
  const when = new Intl.DateTimeFormat('en-GB', {day:'numeric', month:'short', hour:'2-digit', minute:'2-digit'});
  function artifactType(url) {
    const host = url.hostname.toLowerCase();
    const path = url.pathname.toLowerCase();
    if (host === 'github.com' || host.endsWith('.github.com') || host === 'raw.githubusercontent.com')
      return 'GitHub';
    if (host === 'mail.google.com') return 'Gmail';
    if (host === 'docs.google.com') return 'Google Docs';
    if (host === 'drive.google.com') return 'Drive';
    if (url.origin === location.origin) {
      const base = new URL('../', location.href).pathname;
      if (path.startsWith(base)) {
        const section = path.slice(base.length).split('/')[0];
        const types = {entry:'TJAI entry', scroll:'Scroll', poke:'Poke', capcom:'Capcom'};
        if (Object.hasOwn(types, section)) return types[section];
      }
    }
    if (/\/teamcomms(\/|$)/.test(path)) return 'TeamComms';
    if (/\.pdf$/.test(path)) return 'PDF';
    if (/\.(png|jpe?g|gif|webp|svg|avif)$/.test(path)) return 'Image';
    if (/\.(mp4|mov|webm)$/.test(path)) return 'Video';
    if (/\.(zip|tar|gz)$/.test(path)) return 'Archive';
    return url.origin === location.origin ? 'Web page' : 'Ext link';
  }
  function productLink(url, title) {
    try {
      const u = new URL(url);
      if (!['https:', 'http:'].includes(u.protocol) || u.username || u.password) return null;
      const a = link(title, u.href);
      a.title = u.href;
      return a;
    } catch { return null; }
  }
  function showReferences() {
    if (!activity && !dataForTopic) return;
    const overview = display === 'overview';
    const fragment = document.createDocumentFragment();
    const raw = display === 'links';
    if (raw) {
      for (const [url, label] of Object.entries(dataForTopic.links)) {
        const a = productLink(url, label);
        if (a) fragment.append(a);
      }
    } else if (display) {
      const refs = overview ? [...activity.timeline.artifacts].reverse() : dataForTopic.artifacts;
      for (const ref of refs) {
        const a = productLink(ref.url, ref.title);
        if (!a) continue;
        const group = node('span', undefined, 'product');
        const origin = new URL(location.pathname, location.href);
        origin.searchParams.set('turn', ref.turn);
        const source = link('↩', origin.href);
        source.title = 'Open the source conversation';
        source.setAttribute('aria-label', source.title + ' · ' + ref.title);
        const context = node('span', [...(ref.topics || []), ...(ref.intervals || [])].join(' · '), 'artifact-context');
        const url = new URL(a.href);
        const type = node('span', artifactType(url), 'artifact-type');
        const host = node('span', url.hostname, 'artifact-host');
        const session = node('span', ref.session || '', 'artifact-session');
        const time = node('time');
        if (ref.stamp) {
          const date = new Date(ref.stamp * 1000);
          time.dateTime = date.toISOString();
          time.textContent = when.format(date);
          time.title = date.toLocaleString();
        }
        group.append(a, type, context, host, session, time, source);
        timeline?.bindReference(group, ref);
        fragment.append(group);
      }
    }
    sources.hidden = !fragment.childElementCount;
    list.replaceChildren(fragment);
    const label = document.getElementById('links-label');
    if (raw) {
      label.textContent = 'All links';
      label.title = 'Links throughout this topic';
    } else {
      label.removeAttribute('title');
      if (!label.contains(toggle)) label.replaceChildren(toggle, search, matches);
      toggle.textContent = detailed ? 'Artifacts' : 'Artifacts · ' + list.childElementCount;
      if (detailed) filterNames();
    }
    updateLabels();
  }
  function topicName(t) {
    const field = node('input');
    field.className = 'topic-name';
    field.setAttribute('aria-label', 'Topic name');
    field.title = 'Rename topic · Enter or click away to save · Escape to cancel';
    field.autocomplete = 'off';
    field.maxLength = 80;
    field.value = t.name;
    const fit = () => { field.size = Math.max(1, field.value.length); };
    fit();
    field.oninput = fit;
    field.onkeydown = event => {
      if (event.isComposing || !['Enter', 'Escape'].includes(event.key)) return;
      event.preventDefault();
      if (event.key === 'Escape') field.value = t.name;
      field.blur();
    };
    field.onblur = async () => {
      const name = field.value.trim();
      field.value = name || t.name;
      fit();
      if (!name || name === t.name || !field.isConnected) return;
      field.readOnly = true;
      let saved = false;
      await write('rename', {id:t.id, name}, () => { saved = true; });
      if (!saved) {
        field.value = t.name;
        fit();
      }
      field.readOnly = false;
    };
    return field;
  }
  function editingTitle() {
    return summary.contains(document.activeElement) && document.activeElement.classList.contains('topic-name');
  }
  function titleLine() {
    const t = topics.get(current);
    summary.hidden = !t || !dataForTopic;
    if (summary.hidden) return;
    const stats = dataForTopic.stats;
    function count(n, unit) { return n + ' ' + unit + (n === 1 ? '' : 's'); }
    const day = stamp => new Date(stamp*1000).toLocaleDateString('en-GB',
      {day:'numeric', month:'short', year:'numeric'});
    const period = !dataForTopic.interval && stats.count ? [...new Set([day(stats.first), day(stats.last)])].join(' – ') : '';
    const meta = dataForTopic.interval?.title
      ? [count(stats.count, 'turn'), dataForTopic.interval.title]
      : [count(stats.count, 'turn'), count(stats.sessions, 'session'), period].filter(Boolean);
    summary.replaceChildren(topicName(t),
      button('Edit', () => editor({topic:t})),
      button('Clear', () => open(''), 'Clear topic filter'),
      node('span', meta.join(' · ')));
    if (timeline) {
      summary.firstChild.style.color = timeline.color(t.id);
      timeline.title(summary, topics, t.id);
    }
    const parent = topics.get(t.parent);
    if (parent) summary.prepend(button(parent.name + ' ›', () => open(parent.id), 'Show the whole topic'));
    for (const [mode, label, n] of [['artifacts', 'Artifacts', dataForTopic.artifacts.length],
        ['links', 'All links', Object.keys(dataForTopic.links).length]]) {
      const b = button(label + ' (' + n + ')', () => {
        setDisplay(display === mode ? '' : mode);
      });
      b.disabled = !n;
      b.title = (mode === display ? 'Hide ' : 'Show ') + label.toLowerCase();
      b.setAttribute('aria-pressed', !!n && mode === display);
      summary.append(b);
    }
  }
  function button(label, action, title) {
    const b = node('button', label);
    b.type = 'button';
    b.onclick = action;
    if (title) b.title = title;
    return b;
  }
  async function write(action, fields, saved) {
    if (busy) return;
    busy = true;
    error.textContent = '';
    try {
      const response = await fetch(config.content, {
        method:'POST', credentials:'same-origin', redirect:'error',
        headers:{'X-CSRFToken':config.dataset.csrf, 'Content-Type':'application/json'},
        body:JSON.stringify({action, ...fields})
      });
      const data = await response.json();
      if (!response.ok) throw Error(data.error || 'Could not update topics.');
      dialog.close();
      saved?.();
      if (action === 'create' && !fields.turn)
        staged = {id:data.id, sessions:sessionKey()};
      if (action === 'create' && fields.parent) open(data.id);
      else if (action === 'merge' && current === fields.id) open(data.id);
      else if (action === 'discard' && current === fields.id) open(fields.expected_parent || '');
      else reload(action === 'tag' || (action === 'remove' && current === fields.id));
    } catch (e) {
      const message = e.message || 'Could not update topics.';
      if (dialog.open) error.textContent = message;
      else report(message);
    } finally { busy = false; }
  }
  function picker(items, label, act) {
    const list = node('select');
    list.setAttribute('aria-label', label);
    for (const t of items) list.append(new Option(t.name, t.id));
    const line = node('div');
    line.append(list, button(label, () => act(list.value)));
    dialog.append(line);
  }
  function editor({topic, row} = {}) {
    const title = node('strong', topic ? 'Edit topic' : row ? 'Topics for this turn' : 'New topic');
    title.id = 'topic-heading';
    error.textContent = '';
    dialog.replaceChildren(title);
    if (row) {
      const tags = node('div', undefined, 'tag-choices');
      const notes = node('textarea');
      notes.placeholder = 'State, checks, open issues and where to resume';
      notes.setAttribute('aria-label', 'Handoff notes');
      notes.value = row.handoff || '';
      const panel = node('div', undefined, 'handoff-editor');
      panel.hidden = true;
      const save = button('Save notes', () =>
        write('tag', {turn:row.id, tag:'Handoff', enabled:true, notes:notes.value}));
      panel.append(notes, save);
      if (row.handoff) panel.append(button('Remove tag', () =>
        write('tag', {turn:row.id, tag:'Handoff', enabled:false})));
      for (const tag of ['Status', 'Design', 'Idea', 'Decision', 'Guidance', 'Handoff']) {
        const enabled = !!row.tags?.includes(tag);
        const pill = button(tag, () => {
          if (tag === 'Handoff') {
            panel.hidden = !panel.hidden;
            if (!panel.hidden) notes.focus();
          } else write('tag', {turn:row.id, tag, enabled:!enabled});
        });
        pill.setAttribute('aria-pressed', enabled);
        tags.append(pill);
      }
      dialog.append(tags, panel);
      for (const item of row.subjects || []) {
        const t = topics.get(item.id);
        if (!t) continue;
        const line = node('div');
        line.append(node('span', t.name + (item.explicit ? ' · assigned' : ' · suggested')));
        if (!item.explicit) line.append(button('Confirm', () => write('assign', {id:t.id, turn:row.id})));
        line.append(button('Remove', () => write('remove', {id:t.id, turn:row.id})));
        dialog.append(line);
      }
      const others = [...topics.values()].filter(t => !row.subjects?.some(s => s.id === t.id));
      if (others.length) picker(others, 'Assign', id => write('assign', {id, turn:row.id}));
    }
    const form = node('form');
    const input = node('input');
    input.required = true;
    input.maxLength = 80;
    input.placeholder = 'New topic name';
    input.setAttribute('aria-label', 'Topic name');
    input.value = topic?.name || '';
    form.append(input, node('button', topic ? 'Rename' : row ? 'Create and assign' : 'Create'));
    form.onsubmit = event => {
      event.preventDefault();
      write(topic ? 'rename' : 'create', {id:topic?.id, turn:row?.id, name:input.value});
    };
    dialog.append(form);
    if (topic) {
      const others = [...topics.values()].filter(t => t.id !== topic.id);
      const hasChildren = others.some(t => t.parent === topic.id);
      if (!topic.parent) {
        const add = node('form');
        const name = node('input');
        name.placeholder = 'New subtopic';
        name.setAttribute('aria-label', name.placeholder);
        name.required = true;
        name.maxLength = 80;
        add.append(name, node('button', 'Add subtopic'));
        add.onsubmit = e => {
          e.preventDefault();
          write('create', {name:name.value, parent:topic.id});
        };
        dialog.append(add);
      }
      if (!hasChildren) {
        const roots = others.filter(t => !t.parent && t.id !== topic.parent);
        if (roots.length) picker(roots, 'Move under', parent => moveTopic(topic, parent));
        if (topic.parent) dialog.append(button('Make top-level topic', () =>
          moveTopic(topic, null)));
      }
      if (!hasChildren && others.length)
        picker(others, 'Merge into', target => confirmMerge(topic, topics.get(target)));
      if (!hasChildren) dialog.append(button('Delete topic', () => confirmDelete(topic)));
    }
    dialog.append(error, button('Cancel', () => dialog.close()));
    dialog.showModal();
    input.focus();
  }
  function confirmMerge(source, destination) {
    if (!confirm('Merge “' + source.name + '” into “' + destination.name + '”? ' +
      'Its history and artifacts will move to “' + destination.name + '” and “' +
      source.name + '” will no longer be a separate topic.')) return;
    write('merge', {id:source.id, target:destination.id}, () => {
      if (destination.parent) timeline?.expand(destination.parent);
      reveal = destination.id;
    });
  }
  function confirmDelete(t) {
    const parent = topics.get(t.parent);
    const effect = parent ? 'Its dialog, intervals and artifacts will move to “' + parent.name + '”.'
      : 'Its dialog will be kept. Its intervals and artifacts will disappear from this topic view.';
    if (confirm('Delete “' + t.name + '”? ' + effect + ' This name will stay retired.'))
      write('discard', {id:t.id, confirmed:true, expected_parent:t.parent});
  }
  function deleteButton(t) {
    const b = button('×', () => confirmDelete(t), 'Delete topic ' + t.name);
    b.className = 'topic-delete';
    b.setAttribute('aria-label', b.title);
    if ([...topics.values()].some(other => other.parent === t.id)) {
      b.disabled = true;
      b.title = 'Move the subtopics first';
    }
    return b;
  }
  let lastMove, reveal, dropTarget;
  function clearDrop() {
    dropTarget?.classList.remove('topic-drop');
    dropTarget?.removeAttribute('data-insert');
    dropTarget?.removeAttribute('data-nested');
    dropTarget = null;
  }
  function moveTopic(item, parent, undo = false) {
    const previous = item.parent;
    write('parent', {id:item.id, parent, expected_parent:previous}, () => {
      lastMove = undo ? null : {id:item.id, parent, previous};
      if (parent) timeline?.expand(parent);
      reveal = item.id;
    });
  }
  function dropOnTopic(name, destination, target = name, rows) {
    function placement(event) {
      const item = topics.get(dragging);
      if (!item || busy || item.id === destination.id) return;
      const hasChildren = [...topics.values()].some(t => t.parent === item.id);
      if (rows) {
        const box = target.getBoundingClientRect();
        const y = (event.clientY - box.top) / box.height;
        // The full plot width is available for precise positioning. Leave
        // the middle of the name available for the existing move and merge.
        if (!name.contains(event.target) || y < 0.28 || y > 0.72 ||
            (hasChildren && !destination.parent)) {
          if (item.id === destination.parent || (hasChildren && destination.parent)) return;
          return y < 0.5 ? 'before' : 'after';
        }
      }
      if (!hasChildren && item.parent !== destination.id && (!destination.parent || item.parent))
        return 'file';
    }
    target.ondragover = event => {
      const where = placement(event);
      clearDrop();
      if (!where) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      if (where === 'file') {
        dropTarget = name;
        name.classList.add('topic-drop');
        return;
      }
      dropTarget = target;
      // A top-level topic travels with all its expanded subtopics.
      if (where === 'after' && !destination.parent) {
        while (dropTarget.nextElementSibling?.querySelector('.subtopic'))
          dropTarget = dropTarget.nextElementSibling;
      }
      dropTarget.dataset.insert = where;
      dropTarget.toggleAttribute('data-nested', !!destination.parent);
    };
    target.ondragleave = event => {
      if (!target.contains(event.relatedTarget)) clearDrop();
    };
    target.ondrop = event => {
      const where = placement(event);
      clearDrop();
      if (!where) return;
      event.preventDefault();
      const item = topics.get(dragging);
      dragging = '';
      if (where === 'file') {
        if (destination.parent) confirmMerge(item, destination);
        else moveTopic(item, destination.id);
        return;
      }
      const parent = destination.parent;
      const order = rows.filter(t => t.parent === parent && t.id !== item.id).map(t => t.id);
      order.splice(order.indexOf(destination.id) + Number(where === 'after'), 0, item.id);
      write('parent', {id:item.id, parent, expected_parent:item.parent, order}, () => {
        lastMove = parent === item.parent ? null : {id:item.id, parent, previous:item.parent};
        timeline.setSort('manual');
        signature = '';
        reveal = item.id;
      });
    };
  }
  function chip(t, selected) {
    const b = button(t.name, () => open(selected && !dataForTopic?.interval ? '' : t.id));
    b.title = t.count + ' turns · ' + (t.auto ? 'Discovered' : 'Edited') + ' · Drag between rows to order, onto a turn to assign, or onto a top-level topic to move under it' +
      (t.parent ? ' · Drop onto another subtopic to merge' : '');
    b.draggable = true;
    b.ondragstart = e => {
      dragging = t.id;
      e.dataTransfer.setData('application/x-scroll-topic', t.id);
      e.dataTransfer.effectAllowed = 'copyMove';
    };
    b.ondragend = () => { dragging = ''; clearDrop(); };
    b.dataset.topic = t.id;
    if (!timeline) dropOnTopic(b, t);
    b.setAttribute('aria-pressed', selected);
    return b;
  }
  function draw() {
    if (timeline && activity) {
      const focus = current && !activity.interval;
      const items = focus ? [topics.get(current), ...listed.filter(t => t.parent === current)].filter(Boolean) : listed;
      timeline.plot({band, data:activity, items, current, all, dropOnTopic, deleteButton,
        toggle:() => { all = !all; draw(); }, redraw:draw,
        add:button('+ Topic', () => editor(), 'Create a topic and drag the name onto a turn')});
      const moved = topics.get(lastMove?.id);
      if (moved && moved.parent === lastMove.parent) {
        const line = band.querySelector('.time-controls');
        const undo = button('Undo move', () => moveTopic(moved, lastMove.previous, true),
          'Undo moving ' + moved.name);
        line.querySelector('.time-hint').before(undo);
      } else lastMove = null;
      if (reveal) {
        band.querySelector('[data-topic="' + CSS.escape(reveal) + '"]')?.scrollIntoView({block:'nearest'});
        reveal = null;
      }
      return;
    }
    const list = node('div');
    const filter = listed.find(t => t.id === current);
    const others = listed.filter(t => t.id !== current);
    const active = others.filter(t => t.latest >= Date.now()/1000 - 86400).slice(0, 8);
    if (filter) list.append(chip(filter, true));
    for (const t of all ? others : active) list.append(chip(t, false));
    if (others.length > active.length) list.append(
      button(all ? 'Active' : 'All (' + listed.length + ')', () => { all = !all; draw(); }));
    list.append(button('+ Topic', () => editor(), 'Create a topic, then drag it onto a turn'));
    band.replaceChildren(node('span', 'Topics'), list);
    band.hidden = false;
  }
  return {
    timeline,
    name: id => topics.get(id)?.name,
    editing: () => dialog.open || editingTitle() || !!dragging || timeline?.browsing(),
    update(data, id) {
      if (!data) return;
      const view = JSON.stringify([id, data.interval?.first]);
      if (scope !== view) {
        scope = view;
        display = id && !data.interval ? 'artifacts' : '';
        detailed = false;
        search.value = '';
      }
      const next = JSON.stringify([id, data]);
      if (next === signature || dragging || (current === id && editingTitle())) return;
      signature = next;
      current = id;
      activity = data.timeline ? data : null;
      timeline?.select(data.interval);
      dataForTopic = id && data.stats ? data : null;
      listed = data.items;
      topics = new Map([...(data.catalogue || []), ...listed].map(t => [t.id, t]));
      // Keep a just-created topic draggable until assigned or the reader switches sessions.
      if (staged && staged.sessions === sessionKey() && topics.has(staged.id) &&
          !listed.some(t => t.id === staged.id)) {
        listed = [{...topics.get(staged.id), count:0, latest:Date.now()/1000}, ...listed];
      } else staged = null;
      draw();
      titleLine();
      refreshLinks();
    },
    reset() {
      sources.classList.remove('artifact-details');
      band.hidden = true;
      summary.hidden = true;
      dataForTopic = null;
      activity = null;
      signature = '';
    },
    overview(distilled) {
      updateLabels();
      return activity?.timeline.artifacts?.length && (distilled || display === 'overview');
    },
    showReferences,
    decorate(article, top, parts) {
      const row = parts[0];
      if (!row.topicEligible) return;
      timeline?.mark(article, top, row, current);
      function choose(action) {
        if (parts.length === 1) return action(row);
        const title = node('strong', 'Choose a turn');
        title.id = 'topic-heading';
        dialog.replaceChildren(title);
        for (const turn of parts) {
          const b = button(turn.text.slice(0, 160), () => { dialog.close(); action(turn); });
          dialog.append(b);
        }
        dialog.append(button('Cancel', () => dialog.close()));
        dialog.showModal();
      }
      const edit = button('+', () => choose(turn => editor({row:turn})), 'Edit topics, tags and handoff notes');
      edit.setAttribute('aria-label', edit.title);
      top.append(edit);
      for (const item of row.subjects || []) {
        const t = topics.get(item.id);
        if (!t) continue;
        const b = button(t.name, () => open(t.id === current && !dataForTopic?.interval ? '' : t.id));
        if (timeline) b.style.color = timeline.color(t.id);
        b.className = 'subject' + (item.explicit ? ' assigned' : '');
        b.title = item.explicit ? 'Assigned' : 'Suggested · ' + item.reason;
        top.append(b);
      }
      article.ondragover = event => {
        if (!dragging) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
        article.classList.add('topic-drop');
      };
      article.ondragleave = e => {
        if (!article.contains(e.relatedTarget)) article.classList.remove('topic-drop');
      };
      article.ondrop = event => {
        article.classList.remove('topic-drop');
        if (!dragging) return;
        event.preventDefault();
        const id = dragging;
        choose(turn => write('assign', {id, turn:turn.id}));
        dragging = '';
      };
    }
  };
};
