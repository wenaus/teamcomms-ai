/* A board link belongs to the team. It never needs a personal Scroll login. */
'use strict';
async function teamBoard({api, prefix, identity, showError, render, itemId}) {
  const $ = id => document.getElementById(id);
  const url = (id = '') => prefix + '/entries' + (id ? '/' + id : '') + '?board=tc';
  const node = (tag, text) => {
    const el = document.createElement(tag);
    el.textContent = text;
    return el;
  };
  const link = (label, href) => Object.assign(node('a', label), {href});
  const query = new URLSearchParams(location.search);
  const incoming = new URLSearchParams(location.hash.slice(1));
  if (location.hash) history.replaceState(null, '', location.pathname + location.search);
  const write = identity.scopes.includes('entries:write');
  $('board-home').href = url();
  $('board-new').href = url() + '&new=1';
  $('board-new').hidden = !write;
  $('board-team').textContent = identity.team_name;
  const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
  const legacyRef = /\n\n<!-- scroll-ref:[0-9a-f-]{36} -->\s*$/;
  const preview = async content => (await api('/api/entries/render', {content})).html;
  const labelsFor = state => ({
    topic:state.metadata?.scroll_topic || '', tags:state.tags.filter(tag => tag !== 'scroll-board')
  });
  const canDelete = item => write && (identity.role === 'admin' || identity.participant_id === item.creator_id);
  function showLabels(container, labels) {
    if (labels) container.append(node('p', 'Topic · ' + (labels.topic || 'None') +
      '     Tags · ' + (labels.tags.join(' · ') || 'None')));
  }
  async function publish({title, content, key, labels, labelsOnly}, item, ref) {
    const metadata = item ? {...item.state.metadata} : uuid.test(ref) ? {scroll_ref:ref} : {};
    if (labels) {
      if (labels.topic) metadata.scroll_topic = labels.topic;
      else delete metadata.scroll_topic;
    }
    if (item) {
      // Preserve the private source reference on items written before metadata support.
      const marker = item.state.content.match(legacyRef)?.[0] || '';
      const changes = labelsOnly ? {} : {title, content:content + marker};
      if (labels) Object.assign(changes, {metadata, tags:['scroll-board', ...labels.tags]});
      return api('/api/entries/update', {entry_id:item.entry_id, expected_revision:item.revision, changes});
    }
    return createBoardItem(api, {title, content, key, labels}, metadata);
  }
  function postComment(item, key, content) {
    return api('/api/entries', {
      kind:'note', slug:'comment-' + key,
      state:{title:'Comment on ' + (item.state.title || 'board item').slice(0, 210), content,
        tags:['scroll-comment'], relations:[{entry_id:item.entry_id, revision:item.revision, relation:'comment'}]}
    });
  }
  function compose(item) {
    const ref = incoming.get('ref');
    editBoardItem({
      heading:item ? 'Whiteboard · Edit item' : 'Whiteboard · New item',
      audience:identity.team_name, submit:item ? 'Save changes' : 'Publish to team',
      title:item?.state.title || '', revision:item?.revision,
      content:item ? item.state.content.replace(legacyRef, '') : incoming.get('draft') || '',
      draftKey:[identity.team_id, identity.participant_id, itemId || ref || 'new', item?.revision].join(':'),
      preview, save:draft => publish(draft, item, ref),
      saved:result => location.replace(url(result.entry_id)),
      cancel:() => { if (!item) location.replace(url()); }
    });
  }
  if (query.has('review')) {
    $('board-new').hidden = true;
    const receipt = incoming.get('receipt');
    const key = incoming.get('key');
    const entry = incoming.get('entry');
    const restore = incoming.has('restore') ? Number(incoming.get('restore')) : null;
    const comment = incoming.get('comment');
    const deleting = incoming.get('delete') === '1';
    const labelsOnly = incoming.get('labelsOnly') === '1';
    let labels = incoming.has('labels') ? JSON.parse(incoming.get('labels')) : null;
    if (labels && (typeof labels.topic !== 'string' || labels.topic.length > 80 ||
        !Array.isArray(labels.tags) || labels.tags.length > 49 ||
        labels.tags.some(tag => typeof tag !== 'string' || !tag.trim() || tag.length > 80 ||
          ['scroll-board','scroll-comment'].includes(tag.toLowerCase())))) throw Error('Invalid topic or tags.');
    let title = incoming.get('title') || '';
    let content = incoming.get('draft') || '';
    if (!write) throw Error('Your team account cannot publish board items.');
    const valid = comment ? uuid.test(entry) && !deleting && !labelsOnly && !labels && restore === null &&
      (comment === 'post' ? content.trim() : uuid.test(comment)) :
      deleting || labelsOnly ? uuid.test(entry) && restore === null &&
      (deleting ? !labelsOnly && !labels : !!labels) :
      restore === null ? content.trim() && (!entry || uuid.test(entry)) :
      uuid.test(entry) && Number.isSafeInteger(restore) && restore > 0;
    if (!uuid.test(receipt) || !uuid.test(key) || !valid) {
      $('board-message').textContent = 'No draft received.';
      $('board-message').append(' ', link('Return to Scroll', 'https://etaverse.com/tjai/scroll/?session=_tcboard'));
      return;
    }
    const finish = entry => {
      const target = new URL('https://etaverse.com/tjai/scroll/?session=_tcboard');
      target.hash = new URLSearchParams({boardReceipt:receipt, entry});
      location.replace(target.href);
    };
    const actions = $('board-actions');
    const back = node('button', 'Back to editing');
    back.onclick = () => finish('');
    actions.append(back);
    let item;
    if (entry) {
      item = await api('/api/entries/read?' + new URLSearchParams({entry_id:entry,max_content_length:40000}));
      if (!item.state.tags.includes('scroll-board') || item.state.status !== 'active')
        throw Error('This item is no longer on the board.');
      const original = link('Current revision ' + item.revision + ' · ' + (item.state.title || 'Untitled item'), url(entry));
      original.target = '_blank';
      original.rel = 'noopener noreferrer';
      $('board-message').append(original);
      if (item.revision !== Number(incoming.get('revision'))) {
        actions.append(link('Read latest revision', url(entry)));
        throw Error('This item changed. Your draft is still in Scroll.');
      }
      if (comment) {
        title = comment === 'post' ? 'Post this comment to the team?' : 'Delete this comment?';
        if (comment !== 'post') {
          const record = await api('/api/entries/read?' + new URLSearchParams({
            entry_id:comment, max_content_length:40000
          }));
          if (record.creator_id !== identity.participant_id || record.state.status !== 'active' ||
              record.revision !== Number(incoming.get('commentRevision')) ||
              !record.state.tags.includes('scroll-comment') || record.state.tags.includes('scroll-board') ||
              !record.state.relations.some(r => r.entry_id === entry && r.relation === 'comment'))
            throw Error('Comment changed or unavailable to this account.');
          content = record.state.content;
        }
      }
      if (deleting || labelsOnly) {
        title = item.state.title;
        content = item.state.content.replace(legacyRef, '');
      }
      if (deleting) {
        if (!canDelete(item)) throw Error('Only the owner or a team admin can delete this item.');
        $('board-message').append(node('p',
          'Delete this item from the TC board for everyone? Its history and source will remain.'));
      }
      if (restore !== null) {
        if (restore >= item.revision) throw Error('Select an earlier revision.');
        const {state} = await api('/api/entries/read?' + new URLSearchParams({
          entry_id:entry, revision:restore, max_content_length:40000
        }));
        if (!state.tags.includes('scroll-board') || state.status !== 'active')
          throw Error('This revision was not on the board.');
        labels = labelsFor(state);
        title = state.title;
        content = state.content.replace(legacyRef, '');
        $('board-message').append(node('p',
          'Restore all fields from v' + restore + ' as v' + (item.revision + 1) +
          ', including tags, metadata and references. All later versions stay in history.'));
      }
    }
    const article = $('board-item');
    if (title && !content.startsWith(title)) article.append(node('h2', title));
    showLabels(article, labels);
    const body = node('div', '');
    body.className = 'rendered';
    article.append(body);
    render(body, await preview(content));
    const confirm = node('button', comment ? (comment === 'post' ? 'Post comment' : 'Delete comment') :
      deleting ? 'Delete for everyone' :
      restore ? 'Restore v' + restore + ' as v' + (item.revision + 1) :
      entry ? 'Save changes' : 'Publish to team');
    confirm.className = 'primary';
    actions.append(confirm, node('span', 'as ' + identity.name + ' · ' + identity.team_name));
    confirm.onclick = async () => {
      confirm.disabled = back.disabled = true;
      try {
        if (comment) {
          const result = comment === 'post' ? await postComment(item, key, content) :
            await api('/api/entries/update', {
            entry_id:comment, expected_revision:Number(incoming.get('commentRevision')), changes:{status:'archived'}
          });
          finish(result.entry_id);
          return;
        }
        const result = deleting ? await api('/api/entries/update', {
          entry_id:entry, expected_revision:item.revision, changes:{status:'archived'}
        }) : restore ? await api('/api/entries/restore', {
          entry_id:entry, expected_revision:item.revision, revision:restore
        }) : await publish({title, content, key, labels, labelsOnly}, item, incoming.get('ref'));
        finish(result.entry_id);
      } catch (error) {
        showError(error.message);
        confirm.disabled = back.disabled = false;
      }
    };
    return;
  }
  if (itemId) {
    const item = await api('/api/entries/read?' + new URLSearchParams({entry_id:itemId, max_content_length:40000}));
    const {title, content, tags, status} = item.state;
    if (!tags.includes('scroll-board') || status !== 'active') {
      $('board-message').textContent = 'This item is no longer on the board.';
      return;
    }
    const heading = title || 'Whiteboard item';
    document.title = document.title + ' · ' + heading;
    const actions = $('board-actions');
    actions.append(node('time', new Date(item.created_at).toLocaleString()), ' · revision ' + item.revision);
    const copy = node('button', 'copy_link');
    copy.onclick = async () => {
      const target = new URL(url(itemId), location.href).href;
      try { await navigator.clipboard.writeText(target); copy.textContent = 'Copied'; }
      catch { prompt('Copy Whiteboard link', target); }
    };
    const comments = node('button', 'Comments');
    const read = offset => api('/api/entries/comments?' + new URLSearchParams({entry_id:itemId, offset}));
    comments.onclick = () => window.boardComments({
      id:itemId, boardTitle:title, text:content, boardVersion:item.revision
    }, {
      read, shared:true, direct:true, writable:write, user:identity.participant_id, preview,
      change:async data => {
        if (data.action === 'post_comment') await postComment(item, data.key, data.text);
        else await api('/api/entries/update', {
          entry_id:data.comment, expected_revision:data.commentRevision, changes:{status:'archived'}
        });
        return read(0);
      },
      update:count => { comments.textContent = 'Comments · ' + count; }
    });
    actions.append(comments, copy);
    if (write) {
      const edit = node('button', 'Edit');
      edit.onclick = () => compose(item);
      actions.append(edit, link('History', prefix + '/entries/' + itemId));
    }
    if (canDelete(item)) {
      const menu = $('board-menu');
      menu.hidden = false;
      // A link may reveal the action. Only an explicit click and confirmation can write.
      menu.open = query.get('action') === 'delete';
      const remove = $('board-delete');
      remove.onclick = async () => {
        menu.open = false;
        if (!confirm('Delete this item from the Whiteboard for everyone? Its revision history and source will remain.')) return;
        remove.disabled = true;
        try {
          await api('/api/entries/update', {entry_id:itemId, expected_revision:item.revision, changes:{status:'archived'}});
          location.replace(url());
        } catch (e) {
          remove.disabled = false;
          showError(e.status === 409 ? 'The item changed. Reload to review it before deleting.' : e.message);
        }
      };
    }
    const article = $('board-item');
    if (title && !content.startsWith(title)) article.append(node('h2', title));
    const labels = labelsFor(item.state);
    if (labels.topic || labels.tags.length) showLabels(article, labels);
    const body = document.createElement('div');
    body.className = 'rendered';
    article.append(body);
    const text = content.replace(/\n\n<!-- scroll-ref:[0-9a-f-]{36} -->\s*$/, '');
    render(body, (await api('/api/entries/render', {content:text})).html);
    return;
  }
  if (query.has("new") && write) return compose();
  const more = $("board-more");
  let offset = 0;
  async function list() {
    more.disabled = true;
    try {
      const page = await api('/api/entries?tag=scroll-board&status=active&offset=' + offset);
      for (const item of page.entries) {
        const row = link(item.title || 'Untitled item', url(item.entry_id));
        row.className = 'entry-row';
        row.append(node('small', new Date(item.modified_at).toLocaleString()));
        $('board-list').append(row);
      }
      if (!offset && !page.entries.length) $('board-message').textContent = 'No items yet.';
      offset = page.next_offset;
      more.hidden = offset == null;
    } catch (e) { showError(e.message); }
    finally { more.disabled = false; }
  }
  more.onclick = list;
  await list();
}

/* Private notes never pass through the shared Entries editor or its recovery store. */
async function personalBoard({api,prefix,identity,showError,render,id}) {
  const $ = key => document.getElementById(key);
  const home = prefix + '/my-board';
  const url = key => home + '/' + key;
  const params = new URLSearchParams(location.search);
  const actions = $('board-actions');
  const button = (label, run) => {
    const b = document.createElement('button');
    b.textContent = label;
    b.type = 'button';
    b.onclick = run;
    actions.append(b);
  };
  $('board-new').href = home + '?new=1';
  $('board-new').hidden = false;
  $('board-team').textContent = 'Private';
  function compose(note, copy=false) {
    editBoardItem({
      heading:copy ? 'Copy to Whiteboard' : note ? 'My board · Edit item' : 'My board · New item',
      audience:copy ? identity.team_name : 'Private', submit:copy ? 'Publish to team' : 'Save',
      title:note?.title, content:note?.content, revision:copy ? undefined : note?.revision,
      draftKey:[identity.team_id, identity.participant_id, note?.id || 'new', note?.revision, copy].join(':'),
      preview:async content => (await api('/api/entries/render', {content})).html,
      save:draft => copy ? createBoardItem(api, draft) :
        api('/api/my-board', {action:note ? 'edit' : 'create', id:note?.id || draft.key,
          title:boardTitle(draft), content:draft.content, revision:note?.revision || 0}),
      saved:result => location.replace(copy ? prefix + '/entries/' + result.entry_id + '?board=tc' : url(result.id)),
      cancel:() => { if (!note) location.replace(home); }
    });
  }
  if (id) {
    const note = await api('/api/my-board?id=' + id);
    const article = $('board-item');
    const heading = document.createElement('h2');
    heading.textContent = note.title;
    const content = document.createElement('div');
    content.className = 'prose';
    article.append(heading,content);
    render(content,note.html);
    button('Edit', () => compose(note));
    if (identity.scopes.includes('entries:write')) button('Copy to Whiteboard…', () => compose(note,true));
    button('Delete', async () => {
      if (!confirm('Delete this private note? Copies on the Whiteboard will stay there.')) return;
      try { await api('/api/my-board',{action:'delete',id,revision:note.revision}); location.replace(home); }
      catch(error) { showError(error.message); }
    });
    return;
  }
  if (params.has('new')) return compose(null);
  const search = document.createElement('form');
  const input = document.createElement('input');
  input.type = 'search';
  input.name = 'q';
  input.placeholder = 'Search My board';
  input.setAttribute('aria-label',input.placeholder);
  input.value = params.get('q') || '';
  search.append(input);
  search.id = 'my-board-search';
  $('board-new').before(search);
  actions.hidden = true;
  const more = $('board-more');
  let offset = 0;
  async function load() {
    more.disabled = true;
    try {
      const page = await api('/api/my-board?' + new URLSearchParams({q:params.get('q') || '',offset}));
      for (const note of page.items) {
        const row = document.createElement('a');
        row.href = url(note.id);
        row.className = 'entry-row';
        row.textContent = note.title;
        const time = document.createElement('small');
        time.textContent = new Date(note.modified).toLocaleString();
        row.append(time);
        $('board-list').append(row);
      }
      if (!offset && !page.items.length) $('board-message').textContent =
        params.get('q') ? 'No matching notes.' : 'Create a note here or save a turn from Dialog.';
      offset = page.next_offset;
      more.hidden = offset == null;
    } catch (error) { showError(error.message); }
    finally { more.disabled = false; }
  }
  more.onclick = load;
  await load();
}
