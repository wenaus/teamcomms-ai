/* Discussion is attached to the item. Each post records the version being read. */
'use strict';
window.boardComments = function (row, {read, change, preview, update, shared, user, direct = false, writable = true}) {
  const dialog = document.createElement('dialog');
  dialog.className = 'board-comments';
  dialog.setAttribute('aria-labelledby', 'bc-heading');
  dialog.innerHTML = `
    <header><strong id="bc-heading">Comments</strong><span></span><button>Close</button></header>
    <div class="bc-title"></div>
    <textarea rows="4" maxlength="40000" aria-label="Comment" placeholder="Add a comment…  Markdown supported"></textarea>
    <div class="bc-preview" tabindex="0" hidden></div>
    <div class="bc-tools"><span></span><button class="bc-toggle">Preview</button><button class="bc-post"></button></div>
    <div class="bc-status" role="status"></div>
    <div class="bc-items"></div>
    <button class="bc-more" hidden>Older comments</button>`;
  const $ = s => dialog.querySelector(s);
  const field = $('textarea'), output = $('.bc-preview'), list = $('.bc-items'), status = $('.bc-status');
  const post = $('.bc-post'), toggle = $('.bc-toggle'), more = $('.bc-more');
  const storage = 'scroll-comment:' + user + ':' + row.id;
  let busy = false, key = crypto.randomUUID(), offset = 0, count = row.commentCount || 0;
  $('header span').textContent = (shared ? 'Visible to the team' : 'Private') + ' · v' + row.boardVersion;
  $('.bc-title').textContent = row.boardTitle || row.text.split('\n')[0].slice(0,140);
  post.textContent = shared && !direct ? 'Review & post…' : 'Post comment';
  if (!writable) post.hidden = toggle.hidden = field.hidden = true;
  post.title = '⌘/Ctrl Enter';
  try {
    const recovered = JSON.parse(sessionStorage.getItem(storage));
    if (recovered) { field.value = recovered.text; key = recovered.key; }
  } catch {}
  function controls() {
    post.disabled = busy || !field.value.trim();
    toggle.disabled = busy || !field.value.trim();
    field.readOnly = busy;
    list.inert = busy;
    more.disabled = busy;
    $('header button').disabled = busy;
    $('.bc-tools span').textContent = count + (count === 1 ? ' comment' : ' comments');
  }
  function retain() {
    try {
      if (field.value) sessionStorage.setItem(storage, JSON.stringify({text:field.value, key}));
      else sessionStorage.removeItem(storage);
    } catch { status.textContent = 'Draft storage unavailable.'; }
    controls();
  }
  function write() {
    output.hidden = true;
    field.hidden = false;
    toggle.textContent = 'Preview';
    field.focus();
  }
  function render(container, html) {
    container.innerHTML = html; // Sanitized by the same renderer as the item preview.
    for (const image of container.querySelectorAll('img')) image.replaceWith(image.alt || '');
    for (const a of container.querySelectorAll('a')) { a.rel = 'noopener noreferrer'; a.target = '_blank'; }
  }
  function append(comment, first = false) {
    const item = document.createElement('section');
    item.innerHTML = '<div class="bc-meta"><strong></strong><span></span></div><div class="bc-text"></div>';
    const meta = item.firstChild;
    meta.firstChild.textContent = comment.author;
    meta.lastChild.textContent = new Date(comment.timestamp).toLocaleString() + ' · v' + comment.version;
    render(item.lastChild, comment.html);
    if (comment.canDelete && writable) {
      const remove = document.createElement('button');
      remove.textContent = 'Delete';
      remove.onclick = () => {
        if ((!shared || direct) && !confirm('Delete your comment?')) return;
        run(async () => {
          const data = await change({action:'remove_comment',comment:comment.id,commentRevision:comment.revision}, status);
          if (data.items) show(data);
          else {
            item.remove();
            count--;
            status.textContent = 'Comment removed. The board will sync shortly.';
          }
          update(count);
        });
      };
      meta.append(remove);
    }
    if (first) list.prepend(item); else list.append(item);
  }
  function show(data, extend = false) {
    count = data.count;
    if (!extend) { list.replaceChildren(); offset = 0; list.scrollTop = 0; }
    for (const item of data.items) append(item);
    more.hidden = !data.more;
    offset += data.items.length;
    if (!count) status.textContent = 'No comments yet.';
    update(count);
  }
  async function run(work) {
    if (busy) return;
    busy = true;
    controls();
    status.textContent = '';
    try { await work(); }
    catch (error) { status.textContent = error.message || 'No changes saved.'; }
    finally { busy = false; controls(); }
  }
  more.onclick = () => run(async () => show(await read(offset), true));
  toggle.onclick = () => run(async () => {
    if (field.hidden) return write();
    const html = await preview(field.value);
    render(output, html);
    output.hidden = false;
    field.hidden = true;
    toggle.textContent = 'Write';
    output.focus();
  });
  field.oninput = retain;
  field.onkeydown = e => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); post.click(); }
  };
  post.onclick = () => run(async () => {
    const text = field.value.trim();
    if (!text || (direct && !confirm('Post this comment to the team?'))) return;
    const data = await change({action:'post_comment', text, key}, status);
    if (data.items) show(data);
    else {
      // Receipt arrived before the next importer pass. Show the submitted text locally.
      const safe = document.createElement('div');
      safe.textContent = text;
      append({id:data.entry, html:safe.innerHTML, author:'Me', timestamp:Date.now(),
        version:row.boardVersion, canDelete:true, revision:1}, true);
      count++;
      update(count);
      status.textContent = 'Posted. The board will sync shortly.';
    }
    key = crypto.randomUUID();
    field.value = '';
    retain();
    write();
    list.scrollTop = 0;
  });
  $('header button').onclick = () => dialog.close();
  dialog.oncancel = event => { if (busy) event.preventDefault(); };
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
  field.focus();
  run(async () => show(await read(0)));
};
