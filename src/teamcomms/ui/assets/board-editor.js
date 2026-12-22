/* Board editing uses the Entries source editor. Only the host can publish a draft. */
'use strict';
window.editBoardItem = function ({
  heading, audience, submit, title = '', content = '', revision, draftKey,
  preview, save, saved, cancel, showTitle = true, versions, classification, remove, limit = 40000
}) {
  const dialog = document.getElementById('board-editor');
  if (dialog.open) return;
  dialog.innerHTML = `
    <div class="be-head"><strong id="board-heading"></strong><span id="be-audience"></span>
      <button id="be-history" type="button" hidden aria-expanded="false" aria-controls="be-versions">History</button>
      <button id="be-expand" type="button" aria-pressed="false">Full screen</button></div>
    <section id="be-versions" aria-label="Version history" hidden></section>
    <input id="board-title" placeholder="Add title" maxlength="240" aria-label="Add title" autocomplete="off">
    <div id="be-labels" hidden></div>
    <div class="be-tools">
      <div class="be-views" role="group" aria-label="View">
        <button data-view="write" aria-pressed="true">Write</button>
        <button data-view="split" aria-pressed="false">Split</button>
        <button data-view="preview" aria-pressed="false">Preview</button>
      </div>
      <div class="be-format" role="group" aria-label="Markdown">
        <button data-edit="bold" title="Bold (⌘/Ctrl B)" aria-label="Bold"><b>B</b></button>
        <button data-edit="italic" title="Italic (⌘/Ctrl I)" aria-label="Italic"><i>I</i></button>
        <button data-edit="heading" title="Heading">H2</button>
        <button data-edit="list" title="Bulleted list">List</button>
        <button data-edit="link" title="Link (⌘/Ctrl K)">Link</button>
        <button data-edit="code" title="Code block">Code</button>
        <button data-edit="table">Table</button>
        <select id="be-clean" aria-label="Clean up selection" title="Clean up selected lines">
          <option value="">Clean up</option><option value="dedent">Dedent</option>
          <option value="strip">Strip leading spaces</option><option value="clean">Clean bullets</option>
        </select>
        <button data-edit="undo">Undo</button><button data-edit="redo">Redo</button>
        <button id="be-find">Find</button>
      </div>
    </div>
    <div id="be-search" hidden>
      <input type="search" id="be-query" aria-label="Find" placeholder="Find">
      <input id="be-replacement" aria-label="Replace with" placeholder="Replace with">
      <button id="be-next">Next</button><button id="be-replace">Replace</button>
      <button id="be-close-find" aria-label="Close find">×</button><span id="be-match" role="status"></span>
    </div>
    <div id="be-panes">
      <div id="be-source"><textarea id="board-text"></textarea></div>
      <div id="be-preview" class="rendered" aria-label="Preview" tabindex="0" hidden></div>
    </div>
    <div id="board-error" role="alert"></div>
    <div class="be-foot"><span id="position"></span><span id="be-status" role="status"></span>
      <button id="board-delete-item" hidden>Delete</button>
      <button id="board-cancel">Cancel</button><button id="board-save" title="⌘/Ctrl S"></button>
    </div>`;
  const $ = id => dialog.querySelector('#' + id);
  const name = $('board-title'), output = $('be-preview'), submitButton = $('board-save');
  const report = text => { $('board-error').textContent = text; };
  $('board-heading').textContent = heading;
  $('be-audience').textContent = audience;
  if (versions) {
    $('board-heading').textContent += ' · v' + versions.number;
    $('be-history').hidden = false;
  }
  name.hidden = !showTitle;
  name.value = title;
  submitButton.textContent = submit;
  let view = 'write', busy = false, timer, serial = 0, storageError = false;
  let key = crypto.randomUUID();
  const storage = 'board-draft:' + location.pathname + ':' + draftKey;
  function readDraft() {
    try { return JSON.parse(sessionStorage.getItem(storage)); }
    catch { storageError = true; return null; }
  }
  const draft = readDraft();
  const restored = draft && draft.revision === revision;
  if (restored) {
    name.value = draft.title;
    key = draft.key;
  }
  $('board-text').value = restored ? draft.content : content;
  const editor = new TeamCommsEditor($('board-text'), changed, () => commit(), find, report, limit);
  const cm = editor.cm;
  let labels = (restored && draft.labels) || classification?.initial;
  const dirty = () => editor.value !== content || name.value !== title ||
    JSON.stringify(labels) !== JSON.stringify(classification?.initial);
  const data = () => ({content:editor.value, title:name.value, key, revision, labels});
  function drawLabels() {
    if (!classification) return;
    $('be-labels').hidden = false;
    window.boardLabels($('be-labels'), labels, {...classification, draft:true, apply:value => {
      labels = value;
      drawLabels();
      changed();
    }});
  }
  drawLabels();
  cm.setOption('theme', 'material-darker');
  cm.setOption('screenReaderLabel', heading);
  const field = cm.getInputField();
  field.setAttribute('aria-label', 'Board item in Markdown');
  const status = text => { $('be-status').textContent = text; };
  function retain(clear=false) {
    try {
      if (clear || !dirty()) sessionStorage.removeItem(storage);
      else sessionStorage.setItem(storage, JSON.stringify(data()));
      storageError = false;
    } catch { storageError = true; }
    status(storageError ? 'Draft storage unavailable' : dirty() && !clear ? 'Draft in this tab' : '');
  }
  function changed() {
    retain();
    updateSave();
    schedulePreview();
  }
  function updateSave() {
    submitButton.disabled = busy || !editor.value.trim() || (revision != null && !dirty());
  }
  function schedulePreview() {
    clearTimeout(timer);
    const request = ++serial;
    if (view === 'write') return;
    output.setAttribute('aria-busy', 'true');
    timer = setTimeout(async () => {
      const text = editor.value;
      try {
        const html = await preview(text);
        if (request !== serial) return;
        output.innerHTML = html; // The host uses the same sanitizer as the published item.
        if (name.value.trim() && !text.startsWith(name.value.trim())) {
          const h = document.createElement('h2');
          h.textContent = name.value.trim();
          output.prepend(h);
        }
        output.querySelectorAll('a').forEach(a => { a.target = '_blank'; a.rel = 'noopener noreferrer'; });
        if (!output.textContent && !text) output.textContent = 'Nothing to preview yet.';
      } catch (error) {
        if (request === serial) output.textContent = 'Preview unavailable. ' + error.message;
      } finally {
        if (request === serial) output.removeAttribute('aria-busy');
      }
    }, view === 'split' ? 220 : 0);
  }
  function show(next) {
    view = next;
    for (const b of dialog.querySelectorAll('[data-view]')) b.setAttribute('aria-pressed', b.dataset.view === view);
    $('be-source').hidden = dialog.querySelector('.be-format').hidden = view === 'preview';
    if (view === 'preview') $('be-search').hidden = true;
    output.hidden = view === 'write';
    $('be-panes').classList.toggle('split', view === 'split');
    schedulePreview();
    if (view === 'preview') output.focus();
    else { cm.refresh(); cm.focus(); }
  }
  for (const b of dialog.querySelectorAll('[data-view]')) b.onclick = () => show(b.dataset.view);
  for (const b of dialog.querySelectorAll('[data-edit]')) b.onclick = () => editor.action(b.dataset.edit);
  $('be-clean').onchange = event => {
    const action = event.target.value;
    event.target.value = '';
    if (!cm.somethingSelected()) { report('Select the lines to clean up first.'); cm.focus(); return; }
    report('');
    editor.action(action);
  };
  const expand = $('be-expand');
  expand.onclick = () => {
    const full = dialog.classList.toggle('be-full');
    expand.setAttribute('aria-pressed', full);
    expand.textContent = full ? 'Exit full screen' : 'Full screen';
    cm.refresh();
  };
  const panel = $('be-versions');
  const historyButton = $('be-history');
  function leaveHistory() {
    if (busy) return;
    panel.hidden = true;
    panel.replaceChildren();
    dialog.classList.remove('be-history-open');
    historyButton.setAttribute('aria-expanded', 'false');
    historyButton.textContent = 'History';
    if (view === 'preview') output.focus();
    else { cm.refresh(); cm.focus(); }
  }
  historyButton.onclick = () => {
    if (busy) return;
    if (!panel.hidden) return leaveHistory();
    report('');
    panel.hidden = false;
    dialog.classList.add('be-history-open');
    historyButton.setAttribute('aria-expanded', 'true');
    historyButton.textContent = 'Back to editor';
    window.boardHistory(panel, versions, data(), dirty(), commit);
  };
  name.oninput = changed;
  const query = $('be-query');
  function find() {
    $('be-search').hidden = false;
    if (cm.somethingSelected()) query.value = cm.getSelection();
    cm.refresh();
    query.focus();
    query.select();
  }
  const next = () => { $('be-match').textContent = editor.find(query.value) ? '' : 'No match'; };
  $('be-next').onclick = next;
  $('be-find').onclick = find;
  $('be-close-find').onclick = () => { $('be-search').hidden = true; cm.refresh(); cm.focus(); };
  $('be-replace').onclick = () => {
    if (query.value && cm.getSelection() === query.value && !busy)
      cm.replaceSelection($('be-replacement').value, 'end', '+input');
    next();
  };
  query.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); next(); } };
  const warn = e => { if (busy || dirty()) { e.preventDefault(); e.returnValue = ''; } };
  const resize = new ResizeObserver(() => { if (dialog.open && view !== 'preview') cm.refresh(); });
  function close() {
    clearTimeout(timer);
    serial++;
    resize.disconnect();
    window.removeEventListener('beforeunload', warn);
    retain(true);
    cm.toTextArea();
    dialog.close();
    dialog.replaceChildren();
    dialog.classList.remove('be-full', 'be-history-open');
  }
  function dismiss() {
    if (busy || (dirty() && !confirm('Discard your changes?'))) return;
    close();
    cancel?.();
  }
  dialog.oncancel = e => {
    e.preventDefault();
    if (!panel.hidden) leaveHistory();
    else if (!$('be-search').hidden) $('be-close-find').click();
    else dismiss();
  };
  dialog.onkeydown = e => {
    if (!e.defaultPrevented && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      commit();
    }
  };
  async function commit(restore = null, deleting = false) {
    if (busy) return;
    if (deleting) {
      if (!remove || !panel.hidden || !remove.confirm(dirty())) return;
    } else if (restore === null ? !panel.hidden || submitButton.disabled :
        panel.hidden || dirty() || !Number.isInteger(restore) || restore < 1 || restore >= versions.number) return;
    if (restore && versions.confirmRestore && !versions.confirmRestore(restore)) return;
    busy = true;
    report('');
    status('Saving…');
    cm.setOption('readOnly', true);
    historyButton.disabled = name.disabled = $('board-cancel').disabled = $('board-delete-item').disabled = true;
    $('be-labels').inert = true;
    panel.inert = true;
    updateSave();
    let result;
    try { result = deleting ? await remove.run(status) : await save({...data(), restore}, status); }
    catch (error) {
      busy = false;
      cm.setOption('readOnly', false);
      historyButton.disabled = name.disabled = $('board-cancel').disabled = $('board-delete-item').disabled = false;
      $('be-labels').inert = false;
      panel.inert = false;
      updateSave();
      retain();
      report(error.message);
      return;
    }
    close();
    if (deleting) remove.done();
    else saved(result);
  }
  $('board-delete-item').hidden = !remove;
  $('board-delete-item').onclick = () => commit(null, true);
  $('board-cancel').onclick = dismiss;
  submitButton.onclick = () => commit();
  dialog.showModal();
  window.addEventListener('beforeunload', warn);
  resize.observe($('be-source'));
  cm.refresh();
  cm.focus();
  CodeMirror.signal(cm, "cursorActivity", cm);
  updateSave();
  if (restored) status('Draft restored');
  if (storageError) status('Draft storage unavailable');
  if (versions?.open) historyButton.click();
};

function boardTitle({title, content}) {
  return title.trim() || Array.from(content.trim().split('\n')[0]).slice(0, 96).join('');
}

function createBoardItem(api, draft, metadata={}) {
  return api('/api/entries', {kind:'note', slug:'board-' + draft.key,
    state:{title:draft.labels ? draft.title.trim() : boardTitle(draft), content:draft.content,
      tags:['scroll-board', ...(draft.labels?.tags || [])], metadata}});
}
