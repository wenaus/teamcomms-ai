/* Both boards keep the draft, cursor and undo stack in place while comparing. */
'use strict';
window.boardHistory = function (panel, versions, draft, dirty, restore) {
  panel.innerHTML = `
    <div class="bh-index">
      <strong>Versions</strong>
      <div class="bh-list" aria-label="Saved versions"></div>
      <button class="bh-more" hidden>Older versions</button>
    </div>
    <div class="bh-work">
      <div class="bh-tools">
        <button data-mode="changes" aria-pressed="true">Changes</button>
        <button data-mode="both" aria-pressed="false">Side by side</button>
        <a target="_blank" rel="noopener noreferrer" hidden></a>
      </div>
      <div class="bh-notice" role="status"></div>
      <div class="bh-content" tabindex="0"></div>
      <div class="bh-actions"><span></span><button disabled>Review restore…</button></div>
    </div>`;
  const $ = selector => panel.querySelector(selector);
  const list = $('.bh-list'), more = $('.bh-more'), notice = $('.bh-notice');
  const output = $('.bh-content'), link = $('.bh-tools a'), action = $('.bh-actions button');
  const info = $('.bh-actions span');
  const target = dirty ? 'Your draft' : 'v' + versions.number;
  let latest, selected, before, comparison, mode = 'changes';
  const node = (tag, value, style = '') => {
    const element = document.createElement(tag);
    element.className = style;
    element.textContent = value;
    return element;
  };
  function render() {
    if (!comparison) return;
    const old = comparison.content.split('\n'), current = draft.content.split('\n');
    const label = 'v' + selected;
    const metadata = v => [v.labels?.topic, ...(v.labels?.tags || []).map(t => '#' + t)].filter(Boolean).join(' · ');
    const part = document.createDocumentFragment();
    output.classList.toggle('bh-both', mode === 'both');
    if (mode === 'both') {
      for (const [name, version] of [[label, comparison], [target, draft]]) {
        const column = node('div', '');
        column.append(node('strong', name + (version.title ? ' · ' + version.title : '')));
        if (metadata(version)) column.append(node('strong', metadata(version)));
        column.append(node('pre', version.content));
        part.append(column);
      }
    } else {
      let different = false;
      const chunk = (kind, lines) => {
        if (!lines.length) return;
        const prefix = kind === 'del' ? '− ' : kind === 'add' ? '+ ' : '  ';
        if (kind) different = true;
        part.append(node('pre', lines.map(line => prefix + line).join('\n'), kind));
      };
      if (comparison.title !== draft.title) {
        chunk('del', ['Title · ' + comparison.title]);
        chunk('add', ['Title · ' + draft.title]);
      } else if (draft.title) part.append(node('strong', draft.title));
      if (metadata(comparison) !== metadata(draft)) {
        if (metadata(comparison)) chunk('del', [metadata(comparison)]);
        if (metadata(draft)) chunk('add', [metadata(draft)]);
      }
      for (const [op, a, b, c, d] of comparison.changes) {
        if (op === 'equal') chunk('', old.slice(a, b));
        else { chunk('del', old.slice(a, b)); chunk('add', current.slice(c, d)); }
      }
      part.prepend(node('div', different ? '− ' + label + '   + ' + target : 'No changes from ' + target, 'bh-legend'));
    }
    output.replaceChildren(part);
    output.scrollTop = 0;
  }
  async function select(number) {
    selected = number;
    comparison = null;
    action.disabled = true;
    info.textContent = '';
    link.hidden = true;
    output.textContent = 'Loading v' + number + '…';
    for (const button of list.children) button.setAttribute('aria-pressed', Number(button.value) === number);
    try {
      const data = await versions.read({action:'compare', number, text:draft.content});
      if (selected !== number || !list.isConnected) return;
      comparison = data;
      if (versions.url) {
        link.href = versions.url(number);
        link.textContent = 'Open v' + number + ' ↗';
        link.hidden = false;
      }
      action.disabled = dirty || latest !== versions.number || number >= versions.number;
      action.textContent = 'Review restore v' + number + '…';
      info.textContent = dirty ? 'Save or discard your draft before restoring.' :
        latest !== versions.number ? 'Reopen the latest version to restore.' :
        number === latest ? 'This is the current version.' : 'Restoring creates v' + (latest + 1) + ' and keeps all versions.';
      render();
    } catch (error) {
      if (selected === number) output.textContent = error.message;
    }
  }
  async function load() {
    more.disabled = true;
    notice.textContent = 'Loading history…';
    try {
      const data = await versions.read({action:'history', before});
      if (!list.isConnected) return;
      latest = data.latest;
      notice.textContent = latest !== versions.number ? 'Newer version available · v' + latest :
        data.pending ? 'Earlier versions are still syncing. Reopen History to refresh.' : '';
      for (const item of data.revisions) {
        const button = node('button', '');
        button.value = item.number;
        const stamp = new Date(item.timestamp).toLocaleString(undefined, {dateStyle:'medium', timeStyle:'short'});
        button.append(node('strong', 'v' + item.number + (item.number === latest ? ' · Latest' : '') +
          (item.restored ? ' · Restored' : '')), node('span', item.author), node('small', stamp));
        button.onclick = () => select(item.number);
        list.append(button);
        before = item.number;
      }
      more.hidden = !data.more;
      more.textContent = 'Older versions';
      if (!selected && list.children.length) {
        const first = data.revisions[0].number;
        select(!dirty && first === versions.number && data.revisions.length > 1 ? data.revisions[1].number : first);
      } else if (!selected) output.textContent = 'No versions have been synced yet.';
      if (latest !== versions.number) action.disabled = true;
    } catch (error) {
      notice.textContent = error.message;
      more.hidden = false;
      more.textContent = 'Retry';
    } finally { more.disabled = false; }
  }
  const modes = panel.querySelectorAll('[data-mode]');
  for (const button of modes) button.onclick = () => {
    mode = button.dataset.mode;
    for (const other of modes) other.setAttribute('aria-pressed', other === button);
    render();
  };
  action.onclick = () => restore(selected);
  more.onclick = load;
  load();
};
