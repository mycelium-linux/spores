/* Journals — offline reading room for executed Soil notebooks. */
(() => {
  const state = {
    catalog: null,
    category: 'All',
    query: '',
    current: null,
    notebookCache: new Map(),
  };
  const $ = (id) => document.getElementById(id);
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));

  function applyTheme(theme) {
    if (theme === 'auto') document.documentElement.removeAttribute('data-theme');
    else document.documentElement.dataset.theme = theme;
    try { localStorage.setItem('journals.theme', theme); } catch (_) {}
  }
  function initTheme() {
    let theme = 'auto';
    try { theme = localStorage.getItem('journals.theme') || 'auto'; } catch (_) {}
    applyTheme(theme);
    $('theme-toggle').addEventListener('click', () => {
      const order = ['auto', 'light', 'dark'];
      const current = document.documentElement.dataset.theme || 'auto';
      applyTheme(order[(order.indexOf(current) + 1) % order.length]);
    });
  }

  function inlineMarkdown(text) {
    const codes = [];
    let out = esc(text).replace(/`([^`]+)`/g, (_, code) => {
      codes.push(`<code>${code}</code>`);
      return `\u0000${codes.length - 1}\u0000`;
    });
    out = out
      .replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+&quot;[^&]*&quot;)?\)/g, '<span class="muted">[image: $1]</span>')
      .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/__([^_]+)__/g, '<strong>$1</strong>')
      .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>')
      .replace(/(^|[^_])_([^_\n]+)_/g, '$1<em>$2</em>')
      .replace(/~~([^~]+)~~/g, '<del>$1</del>');
    return out.replace(/\u0000(\d+)\u0000/g, (_, i) => codes[Number(i)]);
  }

  function markdownToHtml(source) {
    const lines = String(source ?? '').replace(/\r\n?/g, '\n').split('\n');
    const out = [];
    let i = 0;
    const listStack = [];
    const closeLists = (toDepth = 0) => {
      while (listStack.length > toDepth) out.push(listStack.pop());
    };
    const openList = (tag) => {
      if (listStack.length && listStack[listStack.length - 1] !== `</${tag}>`) closeLists();
      if (!listStack.length || listStack[listStack.length - 1] !== `</${tag}>`) {
        out.push(`<${tag}>`); listStack.push(`</${tag}>`);
      }
    };
    while (i < lines.length) {
      const line = lines[i];
      const fence = line.match(/^\s*```+\s*([\w+-]*)\s*$/);
      if (fence) {
        closeLists();
        const lang = fence[1] || '';
        const body = [];
        i++;
        while (i < lines.length && !/^\s*```+\s*$/.test(lines[i])) body.push(lines[i++]);
        i++;
        out.push(`<pre><code${lang ? ` data-lang="${esc(lang)}"` : ''}>${esc(body.join('\n'))}</code></pre>`);
        continue;
      }
      const heading = line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
      if (heading) {
        closeLists();
        const level = Math.min(6, heading[1].length);
        out.push(`<h${level}>${inlineMarkdown(heading[2])}</h${level}>`);
        i++;
        continue;
      }
      if (/^\s*([-*_])(?:\s*\1){2,}\s*$/.test(line)) {
        closeLists(); out.push('<hr>'); i++; continue;
      }
      const quote = line.match(/^\s*>\s?(.*)$/);
      if (quote) {
        closeLists();
        const body = [];
        while (i < lines.length) {
          const m = lines[i].match(/^\s*>\s?(.*)$/);
          if (!m) break;
          body.push(m[1]); i++;
        }
        out.push(`<blockquote>${markdownToHtml(body.join('\n'))}</blockquote>`);
        continue;
      }
      const tableSep = i + 1 < lines.length && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(lines[i + 1]);
      if (line.includes('|') && tableSep) {
        closeLists();
        const splitRow = (row) => row.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
        const headers = splitRow(line);
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].includes('|') && lines[i].trim()) rows.push(splitRow(lines[i++]));
        out.push(`<table><thead><tr>${headers.map((h) => `<th>${inlineMarkdown(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${inlineMarkdown(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`);
        continue;
      }
      const bullet = line.match(/^(\s*)[-+*]\s+(.+)$/);
      const ordered = line.match(/^(\s*)\d+[.)]\s+(.+)$/);
      if (bullet || ordered) {
        const depth = Math.min(4, Math.floor(((bullet || ordered)[1] || '').replace(/\t/g, '  ').length / 2));
        const tag = bullet ? 'ul' : 'ol';
        closeLists(depth);
        while (listStack.length < depth + 1) {
          out.push(`<${tag}>`); listStack.push(`</${tag}>`);
        }
        out.push(`<li>${inlineMarkdown((bullet || ordered)[2])}</li>`);
        i++;
        continue;
      }
      if (!line.trim()) {
        closeLists(); i++; continue;
      }
      closeLists();
      const para = [line];
      i++;
      while (i < lines.length && lines[i].trim() && !/^(#{1,6})\s|^\s*```|^\s*>|^\s*([-+*])\s+|^\s*\d+[.)]\s+/.test(lines[i])) {
        if (i + 1 < lines.length && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(lines[i + 1])) break;
        para.push(lines[i++]);
      }
      out.push(`<p>${inlineMarkdown(para.join(' '))}</p>`);
    }
    closeLists();
    return out.join('\n');
  }

  function sanitizeHtml(html) {
    const doc = new DOMParser().parseFromString(String(html ?? ''), 'text/html');
    doc.querySelectorAll('script,iframe,object,embed,link,meta,base,form').forEach((node) => node.remove());
    doc.querySelectorAll('*').forEach((node) => {
      for (const attr of [...node.attributes]) {
        const name = attr.name.toLowerCase();
        const value = attr.value.trim().toLowerCase();
        if (name.startsWith('on')) node.removeAttribute(attr.name);
        else if ((name === 'href' || name === 'src' || name === 'xlink:href') && value.startsWith('javascript:')) node.removeAttribute(attr.name);
      }
    });
    return doc.body.innerHTML;
  }

  function sanitizeSvg(svg) {
    const doc = new DOMParser().parseFromString(String(svg ?? ''), 'image/svg+xml');
    if (doc.querySelector('parsererror')) return '';
    doc.querySelectorAll('script,foreignObject').forEach((node) => node.remove());
    doc.querySelectorAll('*').forEach((node) => {
      for (const attr of [...node.attributes]) {
        const name = attr.name.toLowerCase();
        if (name.startsWith('on')) node.removeAttribute(attr.name);
        if ((name === 'href' || name === 'xlink:href') && attr.value.trim().toLowerCase().startsWith('javascript:')) node.removeAttribute(attr.name);
      }
    });
    return new XMLSerializer().serializeToString(doc.documentElement);
  }

  function renderMimeBundle(data, fallback, entry) {
    if (!data || typeof data !== 'object') return fallback ? `<pre>${esc(fallback)}</pre>` : '';
    const html = data['text/html'];
    if (typeof html === 'string' && html.trim()) return `<div class="html-output">${sanitizeHtml(html)}</div>`;
    const svg = data['image/svg+xml'];
    if (typeof svg === 'string' && svg.trim()) {
      const clean = sanitizeSvg(svg);
      if (clean) return `<div class="svg-output">${clean}</div>`;
    }
    for (const mime of ['image/png', 'image/jpeg', 'image/gif', 'image/webp']) {
      const payload = data[mime];
      if (typeof payload === 'string' && payload) {
        return `<img class="rendered" loading="lazy" alt="${esc(entry?.title || 'Journal output')} output" src="data:${mime};base64,${payload.replace(/\s+/g, '')}">`;
      }
    }
    if (typeof data['audio/wav'] === 'string' && data['audio/wav']) {
      return `<audio controls preload="metadata" src="data:audio/wav;base64,${data['audio/wav'].replace(/\s+/g, '')}"></audio>`;
    }
    const md = data['text/markdown'];
    if (typeof md === 'string' && md.trim()) return `<div class="markdown-body">${markdownToHtml(md)}</div>`;
    const json = data['application/json'];
    if (json !== undefined) {
      const text = typeof json === 'string' ? json : JSON.stringify(json, null, 2);
      return `<div class="json"><button class="json-toggle" type="button" data-json-toggle><span>JSON output</span><span>Show</span></button><pre hidden>${esc(text)}</pre></div>`;
    }
    const latex = data['text/latex'];
    if (typeof latex === 'string' && latex.trim()) return `<pre>${esc(latex)}</pre>`;
    const plain = data['text/plain'];
    if (typeof plain === 'string') return `<pre>${esc(plain)}</pre>`;
    if (data['application/vnd.jupyter.widget-view+json']) {
      return `<div class="widget-placeholder"><span>◇</span><span>Interactive widget — <a href="${esc(entry?.live_url || 'https://jupyter.fpl.dev/')}" target="_blank" rel="noreferrer">open the live journal</a> to run it.</span></div>`;
    }
    return fallback ? `<pre>${esc(fallback)}</pre>` : '';
  }

  function renderOutputs(cell, entry) {
    const outputs = cell.outputs || [];
    if (!outputs.length) return '';
    const parts = [];
    for (const output of outputs) {
      if (output.output_type === 'stream') {
        const name = output.name === 'stderr' ? 'stream-stderr' : 'stream-stdout';
        const text = Array.isArray(output.text) ? output.text.join('') : output.text;
        parts.push(`<div class="output"><pre class="${name}">${esc(text)}</pre></div>`);
      } else if (output.output_type === 'error') {
        const trace = Array.isArray(output.traceback) ? output.traceback.join('\n') : (output.evalue || 'error');
        parts.push(`<div class="output"><pre class="error-text">${esc(trace)}</pre></div>`);
      } else {
        const data = output.data || {};
        const fallback = typeof data['text/plain'] === 'string' ? data['text/plain'] : '';
        const body = renderMimeBundle(data, fallback, entry);
        if (body) parts.push(`<div class="output">${body}</div>`);
      }
    }
    return parts.length ? `<div class="outputs">${parts.join('')}</div>` : '';
  }

  function renderNotebook(nb, entry) {
    const cells = nb.cells || [];
    let execution = 0;
    const html = cells.map((cell) => {
      if (cell.cell_type === 'markdown') {
        return `<article class="cell cell-markdown"><div class="markdown-body">${markdownToHtml(Array.isArray(cell.source) ? cell.source.join('') : cell.source)}</div></article>`;
      }
      if (cell.cell_type === 'raw') return '';
      execution += 1;
      const source = Array.isArray(cell.source) ? cell.source.join('') : (cell.source || '');
      const n = cell.execution_count ?? execution;
      const outputs = renderOutputs(cell, entry);
      return `<article class="cell cell-code">
        <div class="prompt">In&nbsp;[${esc(n)}]:</div>
        <div class="code-wrap"><pre class="code-body">${esc(source)}</pre>${outputs}</div>
      </article>`;
    }).join('');
    $('notebook').innerHTML = html || '<div class="empty-search">This journal has no cells.</div>';
    $('notebook').querySelectorAll('[data-json-toggle]').forEach((button) => {
      button.addEventListener('click', () => {
        const pre = button.nextElementSibling;
        const hidden = pre.hasAttribute('hidden');
        if (hidden) pre.removeAttribute('hidden'); else pre.setAttribute('hidden', '');
        button.lastElementChild.textContent = hidden ? 'Hide' : 'Show';
      });
    });
  }

  function counts() {
    const by = new Map();
    for (const entry of state.catalog.entries) by.set(entry.category, (by.get(entry.category) || 0) + 1);
    return by;
  }
  function renderFilters() {
    const by = counts();
    const items = [['All', state.catalog.entries.length], ...by.entries()];
    $('filters').innerHTML = items.map(([name, count]) => (
      `<button class="filter" type="button" data-category="${esc(name)}" aria-current="${state.category === name}"><span style="color:inherit;font-size:inherit;font-weight:inherit">${esc(name)}</span><span>${count}</span></button>`
    )).join('');
    $('filters').querySelectorAll('.filter').forEach((btn) => btn.addEventListener('click', () => {
      state.category = btn.dataset.category;
      renderFilters();
      renderShelf();
    }));
  }
  function renderShelf() {
    const query = state.query.trim().toLowerCase();
    const entries = state.catalog.entries.filter((entry) => {
      if (state.category !== 'All' && entry.category !== state.category) return false;
      if (!query) return true;
      const hay = [entry.id, entry.title, entry.summary, entry.category, entry.kind, ...(entry.tags || [])].join(' ').toLowerCase();
      return query.split(/\s+/).every((word) => hay.includes(word));
    });
    $('shelf').innerHTML = entries.length ? entries.map((entry, index) => {
      const pills = (entry.tags || []).slice(0, 3).map((tag) => `<span class="mini-pill">${esc(tag)}</span>`).join('');
      return `<button class="card" type="button" data-open="${esc(entry.id)}">
        <div class="card-top"><span class="cat">${esc(entry.category)}</span><span class="num">${String(index + 1).padStart(2, '0')}</span></div>
        <h3>${esc(entry.title)}</h3>
        <p>${esc(entry.summary)}</p>
        <div class="card-foot">${pills}<span class="card-arrow" aria-hidden="true">→</span></div>
      </button>`;
    }).join('') : '<div class="empty-search">No journals match that search.</div>';
    $('shelf').querySelectorAll('[data-open]').forEach((card) => card.addEventListener('click', () => openJournal(card.dataset.open)));
  }

  function show(view) {
    $('library-view').hidden = view !== 'library';
    $('reader-view').hidden = view !== 'reader';
    $('error-view').hidden = view !== 'error';
  }
  function routeTo(id, push = true) {
    if (push) {
      const target = id ? `#/journal/${encodeURIComponent(id)}` : '#/';
      if (location.hash !== target) history.pushState(null, '', target);
    }
    if (id) openJournal(id, false); else openLibrary();
  }
  function openLibrary() {
    state.current = null;
    $('crumb-category').textContent = 'Library';
    $('crumb-title').textContent = 'All journals';
    $('live-link').href = 'https://jupyter.fpl.dev/';
    show('library');
    renderShelf();
    document.title = 'Journals — Executed Soil notebooks';
  }
  async function loadNotebook(entry) {
    if (state.notebookCache.has(entry.id)) return state.notebookCache.get(entry.id);
    const response = await fetch(entry.source, { cache: 'no-store' });
    if (!response.ok) throw new Error(`Could not read ${entry.source} (HTTP ${response.status})`);
    const notebook = await response.json();
    state.notebookCache.set(entry.id, notebook);
    return notebook;
  }
  async function openJournal(id, push = true) {
    const entry = state.catalog.entries.find((item) => item.id === id);
    if (!entry) { routeTo(null, push); return; }
    state.current = entry;
    if (push) { state.category = 'All'; state.query = ''; $('search').value = ''; renderFilters(); }
    $('crumb-category').textContent = entry.category;
    $('crumb-title').textContent = entry.title;
    $('reader-category').textContent = entry.category;
    $('reader-title').textContent = entry.title;
    $('reader-summary').textContent = entry.summary;
    $('meta-source').textContent = entry.source;
    $('meta-cells').textContent = `${entry.code_cells || 0} code · ${entry.outputs || 0} outputs`;
    $('meta-digest').textContent = entry.digest ? String(entry.digest).slice(0, 16) + '…' : '—';
    $('meta-digest').title = entry.digest || '';
    $('reader-tags').innerHTML = [entry.kind, ...(entry.tags || [])].filter(Boolean).map((tag) => `<span class="mini-pill">${esc(tag)}</span>`).join('');
    const live = entry.live_url || 'https://jupyter.fpl.dev/';
    $('reader-live-link').href = live;
    $('live-link').href = live;
    document.title = `${entry.title} — Journals`;
    $('notebook').innerHTML = '<div class="empty-search">Loading cells…</div>';
    show('reader');
    try {
      const notebook = await loadNotebook(entry);
      renderNotebook(notebook, entry);
    } catch (error) {
      $('error-message').textContent = String(error.message || error);
      show('error');
    }
  }
  function parseRoute() {
    const hash = location.hash.replace(/^#\/?/, '');
    if (hash.startsWith('journal/')) return decodeURIComponent(hash.slice('journal/'.length));
    return null;
  }
  function route() {
    const id = parseRoute();
    if (id) openJournal(id, false); else openLibrary();
  }

  async function main() {
    initTheme();
    $('back').addEventListener('click', () => routeTo(null));
    $('retry').addEventListener('click', () => state.current ? openJournal(state.current.id) : route());
    $('search').addEventListener('input', (event) => {
      state.query = event.target.value;
      if (state.current) { state.current = null; show('library'); location.hash = '#/'; }
      renderShelf();
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === '/' && !['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) {
        event.preventDefault(); $('search').focus();
      } else if (event.key === 'Escape' && document.activeElement === $('search')) {
        $('search').value = ''; state.query = ''; renderShelf(); $('search').blur();
      }
    });
    window.addEventListener('popstate', route);
    window.addEventListener('hashchange', route);
    try {
      const response = await fetch('catalog.json', { cache: 'no-store' });
      if (!response.ok) throw new Error(`catalog.json HTTP ${response.status}`);
      state.catalog = await response.json();
      $('journal-count').textContent = String(state.catalog.entries.length);
      $('source-note').textContent = `${state.catalog.entries.length} curated journals · ${state.catalog.subtitle}`;
      renderFilters();
      route();
    } catch (error) {
      $('error-message').textContent = String(error.message || error);
      show('error');
    }
  }
  main();
})();
