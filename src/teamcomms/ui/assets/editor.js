/* CodeMirror controls adapted from TJAI entry_detail.html, Apache-2.0. */
'use strict';
window.TeamCommsEditor = class {
  constructor(textarea, onChange, save, find, report, limit = 40000) {
    this.cm = CodeMirror.fromTextArea(textarea, {
      mode: 'markdown', lineNumbers: true, lineWrapping: true,
      indentUnit: 2, tabSize: 2, indentWithTabs: false,
      extraKeys: {
        'Ctrl-S': save, 'Cmd-S': save, 'Ctrl-F': find, 'Cmd-F': find,
        'Ctrl-B': () => this.action('bold'), 'Cmd-B': () => this.action('bold'),
        'Ctrl-I': () => this.action('italic'), 'Cmd-I': () => this.action('italic'),
        'Ctrl-K': () => this.action('link'), 'Cmd-K': () => this.action('link'),
        Tab: cm => {
          if (cm.getOption('readOnly')) return;
          if (cm.somethingSelected()) return cm.indentSelection('add');
          const {line} = cm.getCursor();
          if (!cm.getStateAfter(line).fencedEndRE && /^\s*(?:[-*+]|\d+[.)])\s/.test(cm.getLine(line)))
            return cm.replaceRange('  ', {line, ch:0}, null, 'indent');
          cm.replaceSelection('  ', 'end');
        },
        'Shift-Tab': cm => { if(!cm.getOption('readOnly')) cm.indentSelection('subtract'); },
        Esc: cm => {
          // Let the next Tab leave the editor. Resume normal indentation on return.
          const keys = cm.getOption('extraKeys');
          if (keys.Tab === false) return;
          cm.setOption('extraKeys', {...keys, Tab:false});
          function reset() { cm.off('blur', reset); cm.setOption('extraKeys', keys); }
          cm.on('blur', reset);
        },
        Enter: cm => {
          if(cm.getOption('readOnly'))return;
          const cur = cm.getCursor(), line = cm.getLine(cur.line);
          if (cm.getStateAfter(cur.line).fencedEndRE) return CodeMirror.Pass;
          const m = line.match(/^(\s*)([-*+]|\d+[.)]) (?:\[[ xX]\] )?/);
          if (!m || cm.somethingSelected()) return cm.replaceSelection('\n');
          if (!line.slice(m[0].length).trim()) return cm.replaceRange('', {line:cur.line,ch:0}, {line:cur.line,ch:line.length});
          if (cur.ch === 0) return cm.replaceSelection('\n');
          const bullet = /^\d/.test(m[2]) ? m[2].replace(/^\d+/, String(parseInt(m[2],10)+1)) : m[2];
          cm.replaceSelection('\n' + m[1] + bullet + (m[0].includes('[') ? ' [ ] ' : ' '));
        },
      },
    });
    this.cm.getInputField().setAttribute('aria-label', 'Document source');
    this.cm.on('change', onChange);
    this.cm.on('cursorActivity', cm => {
      const cur = cm.getCursor();
      document.getElementById('position').textContent = `Line ${cur.line+1}, column ${cur.ch+1} · ${cm.getValue().length.toLocaleString()}${limit ? " / " + limit.toLocaleString() : ""} characters`;
    });
    const turndown = new TurndownService({bulletListMarker:'-',headingStyle:'atx',codeBlockStyle:'fenced',emDelimiter:'*'});
    // HTML tables (including spans) retain their topology; the preview sanitizes HTML.
    turndown.keep(['table']);
    turndown.addRule('bareUrl', {
      filter: node => {
        const href = node.getAttribute('href') || '';
        return node.nodeName === 'A' && /^https?:\/\//i.test(href) &&
          node.textContent.trim().replace(/\/+$/, '') === href.replace(/\/+$/, '');
      },
      replacement: (_, node) => node.getAttribute('href')
    });
    // Tidy imported prose only. Literal paste and code blocks keep their spacing.
    const tidy = text => {
      let fence = '';
      return text.split('\n').map(line => {
        const mark = line.match(/^\s*(`{3,}|~{3,})/);
        if (mark) fence = fence ? (mark[1].startsWith(fence) ? '' : fence) : mark[1];
        if (fence || mark) return line;
        return line.replace(/^( *)- {2,}/, '$1- ');
      }).join('\n');
    };
    this.cm.on('paste', (cm,event) => {
      if(cm.getOption('readOnly'))return;
      const html = event.clipboardData?.getData('text/html');
      if (!html || cm.getStateAfter(cm.getCursor().line).fencedEndRE) return;
      if (!/<(?:ul|ol|table|a|strong|em|b|i|code|pre|h[1-6])\b|data-tjai-entry-id/i.test(html)) return;
      try {
        const doc = new DOMParser().parseFromString(html,'text/html');
        doc.querySelectorAll('script,style,iframe,object,embed,meta,link').forEach(n=>n.remove());
        doc.querySelectorAll('*').forEach(n=>{
          for (const a of [...n.attributes]) if (/^on/i.test(a.name)) n.removeAttribute(a.name);
        });
        // Copy just the selected dashboard rows. Never fetch private bodies or tags into team prose.
        const entries = [...doc.querySelectorAll('[data-tjai-entry-id]')];
        const converted = entries.length ? entries.map(n => '- ' + n.textContent.trim().replace(/\n/g, '\n  ')).join('\n') :
          tidy(turndown.turndown(doc.body.innerHTML));
        if (converted.trim()) {
          event.preventDefault();
          cm.replaceSelection(converted, 'end', 'paste');
        }
      } catch (error) { report('Rich paste failed; plain text was retained. ' + error.message); }
    });
  }
  get value() { return this.cm.getValue(); }
  set value(text) { this.cm.setValue(text); }
  action(name) {
    const cm = this.cm, selected = cm.getSelection();
    if(cm.getOption('readOnly'))return;
    cm.focus();
    if (name === 'undo' || name === 'redo') return cm[name]();
    const wrap = (before,after=before) => {
      cm.replaceSelection(before + selected + after,'around','+input');
      if (!selected) cm.setCursor(cm.posFromIndex(cm.indexFromPos(cm.getCursor("from")) + before.length));
    };
    if (name === 'bold') wrap('**');
    if (name === 'italic') wrap('*');
    if (name === 'heading') wrap('## ','');
    if (name === 'list') {
      const {line} = cm.getCursor('from');
      const above = line ? cm.getLine(line - 1) : '';
      const prefix = above.match(/^\s*[-*+]\s+/)?.[0] || above.match(/^\s*/)[0] + '- ';
      const lines = selected.split('\n').map(s => s.trim() ? prefix + s.trim().replace(/^[-*+]\s+/, '') : '');
      cm.replaceSelection(selected ? lines.join('\n') : prefix, selected ? 'around' : 'end', 'list');
    }
    if (name === 'strip') cm.replaceSelection(selected.replace(/^[ \t]+/gm, ''), 'around', 'strip');
    if (name === 'clean') {
      if (!/^\s*(?:[-*+•]|\d+[.)])\s+/m.test(selected)) return;
      const lines = [];
      let bullet = false;
      for (const line of selected.split('\n')) {
        if (!line.trim()) continue;
        if (/^\s*(?:[-*+•]|\d+[.)])\s+/.test(line)) {
          lines.push(line.replace(/^(\s*)•\s+/, '$1- ').trimEnd());
          bullet = true;
        } else if (bullet) lines[lines.length - 1] += ' ' + line.trim();
        else lines.push(line);
      }
      cm.replaceSelection(lines.join('\n') + (selected.endsWith('\n') ? '\n' : ''), 'around', 'clean');
    }
    if (name === 'code') wrap('\n```\n','\n```\n');
    if (name === 'table') cm.replaceSelection('\n| Column | Column |\n| --- | --- |\n|  |  |\n','around','+input');
    if (name === 'link') {
      const url = prompt('Link URL');
      if (url) {
        const start = cm.getCursor('from');
        cm.replaceSelection('[' + selected + '](' + url + ')', 'end', 'link');
        if (!selected) cm.setCursor(start.line, start.ch + 1);
      }
    }
    if (name === 'dedent') {
      const lines=selected.split('\n'), widths=lines.filter(s=>s.trim()).map(s=>s.match(/^ */)[0].length);
      const width=widths.length ? Math.min(...widths) : 0;
      cm.replaceSelection(lines.map(s=>s.slice(Math.min(width,s.match(/^ */)[0].length))).join('\n'),'around','+input');
    }
  }
  find(text) {
    if (!text) return false;
    const value=this.value, start=this.cm.indexFromPos(this.cm.getCursor('to'));
    let pos=value.indexOf(text,start);
    if (pos<0) pos=value.indexOf(text);
    if (pos<0) return false;
    this.cm.setSelection(this.cm.posFromIndex(pos),this.cm.posFromIndex(pos+text.length));
    this.cm.scrollIntoView(null,80);
    return true;
  }
};
