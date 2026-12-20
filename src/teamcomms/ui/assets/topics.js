'use strict';
// Loaded only by hosts that offer personal topics. All labels are plain text.
window.scrollTopics = function ({node, link, open, reload, report}) {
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
  let products = {};
  function button(label, action, title) {
    const b = node('button', label);
    b.type = 'button';
    b.onclick = action;
    if (title) b.title = title;
    return b;
  }
  async function write(action, fields) {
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
      if (action === 'merge' && current === fields.id) open(data.id);
      else if (action === 'discard' && current === fields.id) open('');
      else reload(action === 'remove' && current === fields.id);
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
      if (others.length) picker(others, 'Merge into', target => {
        if (confirm('Move “' + topic.name + '” and its history into “' + topics.get(target).name + '”?'))
          write('merge', {id:topic.id, target});
      });
      dialog.append(button('Discard topic', () => {
        if (confirm('Discard “' + topic.name + '”? The dialog will be kept.'))
          write('discard', {id:topic.id});
      }));
    }
    dialog.append(error, button('Cancel', () => dialog.close()));
    dialog.showModal();
    input.focus();
  }
  function chip(t, selected) {
    const b = button(t.name, () => open(selected ? '' : t.id));
    b.title = t.count + ' turns · ' + (t.auto ? 'Discovered' : 'Edited') + ' · Drag onto a turn';
    b.draggable = true;
    b.ondragstart = e => {
      dragging = t.id;
      e.dataTransfer.setData('application/x-scroll-topic', t.id);
      e.dataTransfer.effectAllowed = 'copy';
    };
    b.ondragend = () => { dragging = ''; };
    b.setAttribute('aria-pressed', selected);
    return b;
  }
  function draw() {
    const list = node('div');
    const items = [...topics.values()];
    const active = items.filter(t => t.id !== current && t.latest >= Date.now()/1000 - 86400).slice(0, 8);
    const filter = topics.get(current);
    if (filter) {
      list.append(chip(filter, true), button('Edit', () => editor({topic:filter})),
        button('× Clear', () => open(''), 'Return to all dialog'));
    }
    for (const t of all ? items : active) if (t.id !== current) list.append(chip(t, false));
    if (items.length > active.length + Number(!!filter)) list.append(
      button(all ? 'Active' : 'All (' + items.length + ')', () => { all = !all; draw(); }));
    list.append(button('+ Topic', () => editor(), 'Create a topic, then drag it onto a turn'));
    band.replaceChildren(node('span', 'Topics'), list);
    band.hidden = false;
  }
  return {
    name: id => topics.get(id)?.name,
    editing: () => dialog.open || !!dragging,
    update(data, id) {
      if (!data) return;
      products = data.artifacts;
      const next = JSON.stringify([id, data.items]);
      if (next === signature || dragging) return;
      signature = next;
      current = id;
      topics = new Map(data.items.map(t => [t.id, t]));
      draw();
    },
    artifacts(found) {
      for (const [url, title] of Object.entries(products)) {
        try {
          const u = new URL(url);
          if (!['https:', 'http:'].includes(u.protocol) || u.username || u.password) continue;
          const a = link(title, u.href);
          a.title = u.href;
          found.set(u.href, a);
        } catch { /* Skip malformed destinations. */ }
      }
    },
    decorate(article, top, parts) {
      const row = parts[0];
      if (!row.topicEligible) return;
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
      const edit = button('+', () => choose(turn => editor({row:turn})), 'Assign or correct topics');
      edit.setAttribute('aria-label', edit.title);
      top.append(edit);
      for (const item of row.subjects || []) {
        const t = topics.get(item.id);
        if (!t) continue;
        const b = button(t.name, () => open(t.id === current ? '' : t.id));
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
