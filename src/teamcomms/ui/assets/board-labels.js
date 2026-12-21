/* One picker for board rows and editor drafts. The host decides when to save. */
'use strict';
window.boardLabels = (() => {
  function element(tag, text, cls = '') {
    const el = document.createElement(tag);
    el.className = cls;
    el.textContent = text;
    return el;
  }
  function button(text, run, cls) {
    const b = element('button', text, cls);
    b.type = 'button';
    b.onclick = run;
    return b;
  }
  function controls(container, labels, options) {
    const {topic, tags} = labels;
    const make = (kind, value) => {
      const b = button(value || (kind === 'topic' ? 'Add topic' : 'Add tag'),
        () => picker(kind, value, labels, options), 'bl-' + kind + (value ? ' assigned' : ''));
      b.title = value ? 'Change or remove ' + kind + ' · ' + value : 'Add ' + kind;
      b.setAttribute('aria-haspopup', 'dialog');
      return b;
    };
    container.classList.add('board-labels');
    container.replaceChildren(make('topic', topic), ...tags.map(tag => make('tag', tag)), make('tag', ''));
  }
  function picker(kind, value, initial, options) {
    const topic = kind === 'topic';
    const single = topic || !!value;
    const dialog = element('dialog', '', 'board-picker');
    dialog.setAttribute('aria-labelledby', 'bl-heading');
    dialog.innerHTML = `
      <header><strong id="bl-heading"></strong><span></span></header>
      <div class="bl-current"></div>
      <input type="search" maxlength="80" autocomplete="off" autofocus>
      <div class="bl-create"></div>
      <div class="bl-options"></div>
      <div class="bl-info" role="status"></div>
      <footer><button class="bl-remove"></button><button class="bl-cancel">Cancel</button>
      <button class="bl-apply" disabled></button></footer>`;
    const $ = selector => dialog.querySelector(selector);
    const field = $('input'), list = $('.bl-options'), info = $('.bl-info'), create = $('.bl-create');
    const current = $('.bl-current'), apply = $('.bl-apply'), remove = $('.bl-remove');
    const heading = value ? 'Change ' + kind : topic ? 'Add topic' : 'Add tags';
    $('#bl-heading').textContent = heading;
    $('header span').textContent = options.audience;
    field.placeholder = 'Find or create ' + (topic ? 'a topic' : 'a tag');
    field.setAttribute('aria-label', field.placeholder);
    remove.hidden = !value;
    remove.textContent = 'Remove ' + kind;
    apply.textContent = options.submit;
    const key = name => name.toLowerCase();
    let choices = [], chosen = value ? [value] : [], busy = false, loaded = false;
    const result = () => ({
      topic:topic ? chosen[0] || '' : initial.topic,
      tags:topic ? initial.tags : value ? initial.tags.flatMap(t => t === value ? chosen : [t]) :
        [...initial.tags, ...chosen]
    });
    function choose(name) {
      if (busy) return;
      if (single) chosen = [name];
      else chosen = chosen.includes(name) ? chosen.filter(t => t !== name) : [...chosen, name];
      field.value = '';
      render();
      field.focus();
    }
    function render() {
      const query = field.value.trim(), term = key(query);
      const blocked = new Set((topic ? [] : initial.tags.filter(t => t !== value)).map(key));
      const names = [...new Set([...chosen, ...choices])].filter(name => !blocked.has(key(name)));
      const matches = names.filter(name => key(name).includes(term)).sort((a, b) => Number(key(b) === term) - Number(key(a) === term));
      const items = matches.slice(0, 60).map(name => {
        const b = button(name, () => choose(name));
        b.setAttribute('aria-pressed', chosen.includes(name));
        return b;
      });
      list.replaceChildren(...items);
      list.scrollTop = 0;
      create.replaceChildren();
      const reserved = !topic && ['scroll-board', 'scroll-comment'].includes(term);
      if (query && loaded && !reserved && !blocked.has(term) && !names.some(name => key(name) === term))
        create.append(button('＋ Create “' + query + '”', () => choose(query)));
      current.replaceChildren();
      if (value) current.append(element('span', value, 'bl-before'), element('span', '→'));
      if (!chosen.length && value) current.append(element('span', 'Remove from this item', 'bl-drop'));
      for (const name of chosen) {
        if (single) current.append(element('strong', name));
        else current.append(button(name + ' ×', () => choose(name)));
      }
      current.hidden = !current.childElementCount;
      const tooMany = result().tags.length > 49;
      const unchanged = !value ? !chosen.length : chosen[0] === value;
      apply.disabled = busy || unchanged || tooMany;
      remove.disabled = !chosen.length;
      info.textContent = !loaded ? 'Loading choices…' : tooMany ? 'Up to 49 tags per item.' :
        reserved ? 'This tag is reserved.' : blocked.has(term) ? 'Already on this item.' :
        matches.length > 60 ? 'Showing 60 of ' + matches.length + '. Type to narrow the list.' :
        !matches.length && !query ? 'Type a name to create one.' : '';
    }
    field.oninput = render;
    field.onkeydown = event => {
      if (event.key === 'ArrowDown') { event.preventDefault(); list.firstChild?.focus(); }
      if (event.key === 'Enter') {
        event.preventDefault();
        const exact = [...list.children].find(b => key(b.textContent) === key(field.value.trim()));
        if (!field.value && !apply.disabled) apply.click();
        else (exact || create.firstChild || list.firstChild)?.click();
      }
    };
    list.onkeydown = event => {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        if (event.key === 'ArrowDown') event.target.nextElementSibling?.focus();
        else (event.target.previousElementSibling || field).focus();
      }
    };
    remove.onclick = () => { chosen = []; field.value = ''; render(); apply.focus(); };
    dialog.oncancel = e => { if (busy) e.preventDefault(); };
    dialog.onclose = () => dialog.remove();
    $('.bl-cancel').onclick = () => dialog.close();
    apply.onclick = async () => {
      if (busy || apply.disabled) return;
      busy = true;
      for (const group of [field, current, create, list, $('footer')]) group.inert = true;
      try {
        await options.apply(result(), info);
        dialog.close();
      } catch (error) {
        busy = false;
        for (const group of [field, current, create, list, $('footer')]) group.inert = false;
        info.textContent = error.message || 'No changes saved.';
      }
    };
    document.body.append(dialog);
    dialog.showModal();
    render();
    options.choices().then(data => {
      choices = topic ? data.topics : data.tags;
      loaded = true;
      render();
    }).catch(() => {
      loaded = true;
      render();
      info.textContent = 'Existing choices unavailable. You can still enter a name.';
    });
  }
  return controls;
})();
