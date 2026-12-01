(() => {
  'use strict';

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  // A click that re-renders replaces the row under the pointer, so the native
  // `dblclick` event never lands on the same element twice. Track activation by
  // relative path instead; two clicks inside the window are one open intent.
  let lastActivation = { relative: '', at: 0 };
  function isDoubleActivation(entry) {
    const now = performance.now();
    if (lastActivation.relative === entry.relative && now - lastActivation.at < 700) {
      lastActivation = { relative: '', at: 0 };
      return true;
    }
    lastActivation = { relative: entry.relative, at: now };
    return false;
  }

  const state = {
    desktop: '',
    desktopName: 'Personal',
    desktops: [],
    path: '',
    entries: [],
    selected: null,
    checked: new Set(),
    lastBatch: null,
    plan: null,
    pendingTransfer: null,
    view: localStorage.getItem('mycelium.files.view') === 'grid' ? 'grid' : 'list',
    sort: localStorage.getItem('mycelium.files.sort') || 'name',
    query: '',
    loading: true,
    error: '',
    truncated: false,
    loadToken: 0,
    menuEntry: null,
    progress: [],
  };

  const ICONS = {
    folder: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M3.5 7.5h6l1.8 2H20.5v9.8a1.7 1.7 0 0 1-1.7 1.7H5.2a1.7 1.7 0 0 1-1.7-1.7z"/></svg>',
    image: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><rect x="3.5" y="4.5" width="17" height="15" rx="2"/><circle cx="9" cy="9" r="1.5"/><path d="m5 17 4.5-4.5 3 3 2.5-2.5 4 4"/></svg>',
    doc: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3.5h8l4 4V20a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 6 20z"/><path d="M14 3.5v4h4M9 12h6M9 15.5h6"/></svg>',
    pdf: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3.5h8l4 4V20a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 6 20z"/><path d="M14 3.5v4h4M9 16h6M9 12.5h3"/></svg>',
    audio: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V6l10-2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="16.5" cy="16" r="2.5"/></svg>',
    video: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><rect x="3.5" y="5.5" width="17" height="13" rx="2"/><path d="m10 9 5 3-5 3z"/></svg>',
    archive: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M5 4.5h14v15H5z"/><path d="M10 4.5v5h4v-5M10 12h4"/></svg>',
    model: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linejoin="round"><path d="m12 3 8 4.5v9L12 21l-8-4.5v-9z"/><path d="m4 7.5 8 4.5 8-4.5M12 12v9"/></svg>',
    code: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m8 8-4 4 4 4M16 8l4 4-4 4M14 5l-4 14"/></svg>',
    file: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3.5h8l4 4V20a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 6 20z"/><path d="M14 3.5v4h4"/></svg>',
    open: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14m-5-5 5 5-5 5"/></svg>',
    download: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11m0 0 4-4m-4 4-4-4M5 19h14"/></svg>',
    edit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="m4 16-.5 4.5L8 20l11-11-4-4z"/><path d="m13 7 4 4"/></svg>',
    move: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7.5h6l1.8 2H20.5v9.8a1.7 1.7 0 0 1-1.7 1.7H5.2a1.7 1.7 0 0 1-1.7-1.7z"/><path d="M12 12v5m0 0 2.5-2.5M12 17l-2.5-2.5"/></svg>',
    more: '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/></svg>',
    search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/></svg>',
  };

  const els = {
    navToggle: $('#nav-toggle'), sidebar: $('#sidebar'), search: $('#search'),
    upload: $('#upload-button'), uploadFolder: $('#upload-folder'), organize: $('#organize-button'),
    newFolder: $('#new-folder'), fileInput: $('#file-input'), folderInput: $('#folder-input'),
    navFiles: $('#nav-files'), navCount: $('#nav-count'), desktopList: $('#desktop-list'),
    crumbs: $('#crumbs'), refresh: $('#refresh'), sort: $('#sort'),
    viewList: $('#view-list'), viewGrid: $('#view-grid'),
    selection: $('#selection-bar'), selectionName: $('#selection-name'),
    selectionMeta: $('#selection-meta'), selectionActions: $('#selection-actions'),
    loading: $('#loading'), error: $('#error'), errorMessage: $('#error-message'),
    retry: $('#retry'), empty: $('#empty'), emptyTitle: $('#empty-title'), emptyCopy: $('#empty-copy'),
    emptyActions: $('#empty-actions'), list: $('#list-view'), listRows: $('#list-rows'),
    grid: $('#grid-view'), statusLeft: $('#status-left'), statusRight: $('#status-right'),
    drop: $('#drop-overlay'), toasts: $('#toasts'), progress: $('#progress-panel'),
    progressSummary: $('#progress-summary'), progressItems: $('#progress-items'), menu: $('#menu'),
    modal: $('#modal'), modalForm: $('#modal-form'), modalTitle: $('#modal-title'),
    modalLabel: $('#modal-label'), modalInput: $('#modal-input'), modalHint: $('#modal-hint'),
    modalSubmit: $('#modal-submit'), modalClose: $('#modal-close'), modalCancel: $('#modal-cancel'),
    preview: $('#preview-dialog'), previewTitle: $('#preview-title'), previewNote: $('#preview-note'),
    previewBody: $('#preview-body'), previewDownload: $('#preview-download'), previewClose: $('#preview-close'),
    transfer: $('#transfer-dialog'), transferForm: $('#transfer-form'), transferTitle: $('#transfer-title'),
    transferSummary: $('#transfer-summary'), transferDestination: $('#transfer-destination'),
    transferPolicy: $('#transfer-policy'), transferHint: $('#transfer-hint'), transferSubmit: $('#transfer-submit'),
    transferClose: $('#transfer-close'), transferCancel: $('#transfer-cancel'),
    organizeDialog: $('#organize-dialog'), organizeForm: $('#organize-form'), organizeRequest: $('#organize-request'),
    organizeHint: $('#organize-hint'), organizePreview: $('#organize-preview'), organizePlan: $('#organize-plan'),
    organizeApply: $('#organize-apply'), organizeClose: $('#organize-close'), organizeCancel: $('#organize-cancel'),
  };

  function apiUrl(name, params = {}) {
    const url = new URL(`/api/vfs/${name}`, location.origin);
    if (state.desktop) url.searchParams.set('desktop', state.desktop);
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, value);
    }
    return url;
  }

  async function request(name, params = {}, options = {}) {
    const url = apiUrl(name, params);
    const response = await fetch(url, { cache: 'no-store', ...options });
    const value = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(value.error || `${response.status} ${response.statusText}`);
    return value;
  }

  function syncUrl() {
    const params = new URLSearchParams();
    if (state.desktop) params.set('desktop', state.desktop);
    if (state.path) params.set('path', state.path);
    history.replaceState(null, '', `${location.pathname}${params.toString() ? `?${params}` : ''}`);
  }

  function parentOf(path) {
    const parts = String(path || '').split('/').filter(Boolean);
    parts.pop();
    return parts.join('/');
  }
  function joinPath(...parts) {
    return parts.filter((part) => part !== undefined && part !== null && part !== '')
      .join('/').replace(/^\/+|\/+$/g, '');
  }
  function baseName(path) {
    return String(path || '').split('/').filter(Boolean).pop() || '';
  }


  function formatSize(bytes) {
    const value = Number(bytes) || 0;
    if (value < 1024) return `${Math.round(value)} B`;
    const units = ['KB', 'MB', 'GB', 'TB'];
    let n = value / 1024;
    let i = 0;
    while (n >= 1024 && i < units.length - 1) { n /= 1024; i += 1; }
    return `${n >= 10 ? n.toFixed(0) : n.toFixed(1)} ${units[i]}`;
  }

  function formatDate(ms) {
    if (!ms) return '—';
    try {
      const date = new Date(Number(ms));
      if (Number.isNaN(date.getTime())) return '—';
      const thisYear = new Date().getFullYear() === date.getFullYear();
      return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(thisYear ? {} : { year: 'numeric' }) });
    } catch { return '—'; }
  }

  function extensionOf(entry) {
    return baseName(entry.name || entry.path || '').split('.').pop().toLowerCase();
  }

  function categoryOf(entry) {
    if (entry.kind === 'directory') return 'folder';
    const type = String(entry.media_type || '').toLowerCase();
    const ext = extensionOf(entry);
    if (['step','stp','iges','igs','brep','stl','obj','glb','gltf','3mf','ply','sc','solidcraft','dxf','svg'].includes(ext)) return 'model';
    if (type.startsWith('image/') || ['png','jpg','jpeg','gif','webp','avif','heic'].includes(ext)) return 'image';
    if (type === 'application/pdf' || ext === 'pdf') return 'pdf';
    if (type.startsWith('audio/') || ['mp3','m4a','wav','ogg','flac'].includes(ext)) return 'audio';
    if (type.startsWith('video/') || ['mp4','mov','webm','m4v'].includes(ext)) return 'video';
    if (type.startsWith('text/') || ['md','txt','json','js','ts','tsx','jsx','css','html','xml','yaml','yml','toml','rs','go','py','sh','sql','csv'].includes(ext)) return 'doc';
    if (['zip','tar','gz','tgz','7z','rar','bz2','xz'].includes(ext) || type.includes('zip') || type.includes('tar')) return 'archive';
    if (['js','ts','tsx','jsx','css','html','rs','go','py','sh','sql'].includes(ext)) return 'code';
    return 'file';
  }

  function isPreviewable(entry) {
    const category = categoryOf(entry);
    return category === 'image' || category === 'doc' || category === 'model';
  }

  function iconFor(entry) {
    const category = categoryOf(entry);
    const span = document.createElement('span');
    span.className = `file-icon is-${category}`;
    span.setAttribute('aria-hidden', 'true');
    span.innerHTML = ICONS[category] || ICONS.file;
    return span;
  }

  const MODEL_FORMATS = new Set(['step','stp','iges','igs','brep','stl','obj','glb','gltf','3mf','ply','sc','solidcraft','dxf','svg']);

  function modelFormat(entry) {
    const ext = extensionOf(entry);
    return MODEL_FORMATS.has(ext) ? ext : '';
  }

  function modelThumbnail(entry) {
    if (entry.thumbnail) return entry.thumbnail;
    const candidates = [
      `${entry.relative}.thumb.png`,
      `${entry.relative}.thumbnail.png`,
      entry.relative.replace(/\.[^./]+$/, '.thumb.png'),
    ];
    const match = state.entries.find((candidate) => candidate.kind === 'file' && candidates.includes(candidate.relative));
    return match ? match.relative : '';
  }

  function modelViewerUrl(entry) {
    const base = window.__FILES_MODEL_VIEWER || 'https://viewer.myc/';
    const url = new URL(base, location.origin);
    // The viewer resolves a Desktop-relative VFS path under its declared
    // `transmog-viewer` root. A content id is provenance only; the viewer never
    // receives a host path, URL, or client credential.
    url.searchParams.set('file', entry.relative);
    if (entry.content_id) url.searchParams.set('object', entry.content_id);
    if (entry.version !== undefined && entry.version !== null) url.searchParams.set('version', String(entry.version));
    if (state.desktop) url.searchParams.set('desktop', state.desktop);
    url.searchParams.set('select', '0');
    return url.toString();
  }

  function openModelViewer(entry) {
    const popup = window.open(modelViewerUrl(entry), '_blank');
    if (!popup) {
      toast('The model viewer was blocked. Allow pop-ups for Files and retry.', true);
      return;
    }
    try { popup.opener = null; } catch (_) {}
    toast(`Opening ${entry.name} in the model viewer`);
  }

  function renderModelPreview(entry) {
    const card = document.createElement('div');
    card.className = 'model-preview';
    const thumb = modelThumbnail(entry);
    if (thumb) {
      const img = document.createElement('img');
      img.className = 'model-thumb-large';
      img.alt = `${entry.name} cached thumbnail`;
      img.src = apiUrl('raw', { path: thumb }).toString();
      card.append(img);
    } else {
      const empty = document.createElement('div');
      empty.className = 'model-empty';
      empty.innerHTML = ICONS.model;
      const label = document.createElement('span');
      label.textContent = `${modelFormat(entry).toUpperCase() || 'CAD'} model`;
      empty.append(label);
      card.append(empty);
    }
    const meta = document.createElement('div');
    meta.className = 'model-meta';
    meta.textContent = `${modelFormat(entry).toUpperCase() || 'MODEL'} · ${formatSize(entry.size)} · version ${entry.version ?? '—'}`;
    const note = document.createElement('p');
    note.className = 'preview-note';
    note.textContent = thumb
      ? 'Cached thumbnail from the VFS. Open the native model viewer for the actual geometry.'
      : 'No cached thumbnail. The Files surface does not fabricate geometry; open the model viewer for the actual model.';
    const button = actionButton('Open in Model Viewer', 'model', () => openModelViewer(entry), true);
    card.append(meta, note, button);
    return card;
  }

  function thumbFor(entry) {
    const span = document.createElement('span');
    span.className = `file-icon is-${categoryOf(entry)}`;
    span.setAttribute('aria-hidden', 'true');
    if (categoryOf(entry) === 'model') {
      const thumb = modelThumbnail(entry);
      if (thumb) {
        const img = document.createElement('img');
        img.loading = 'lazy';
        img.alt = '';
        img.src = apiUrl('raw', { path: thumb }).toString();
        img.addEventListener('error', () => { img.remove(); span.innerHTML = ICONS.model; });
        span.append(img);
      } else {
        span.innerHTML = ICONS.model;
      }
    } else if (categoryOf(entry) === 'image') {
      const img = document.createElement('img');
      img.loading = 'lazy';
      img.alt = '';
      img.src = apiUrl('raw', { path: entry.relative }).toString();
      img.addEventListener('error', () => {
        img.remove();
        span.innerHTML = ICONS.image;
      });
      span.append(img);
    } else {
      span.innerHTML = ICONS[categoryOf(entry)] || ICONS.file;
    }
    return span;
  }

  function normalizeEntries(raw, currentPath) {
    const map = new Map();
    const prefix = currentPath ? `${currentPath}/` : '';
    function addFile(relative, entry) {
      if (!relative || map.has(relative)) return;
      const name = baseName(relative);
      if (!name || name === '.' || name === '..') return;
      map.set(relative, {
        ...entry,
        kind: 'file',
        name,
        relative,
        path: entry.path || relative,
      });
    }
    function addDirectory(relative, entry = {}) {
      if (!relative || map.has(relative)) return;
      const existing = map.get(relative);
      const name = baseName(relative);
      if (!name) return;
      map.set(relative, {
        kind: 'directory',
        name,
        relative,
        path: entry.path || relative,
        size: entry.size ?? existing?.size ?? 0,
        items: entry.items ?? existing?.items ?? 0,
        updated_at_ms: entry.updated_at_ms ?? existing?.updated_at_ms ?? 0,
        media_type: 'inode/directory',
      });
    }
    for (const entry of Array.isArray(raw) ? raw : []) {
      const rawRelative = String(entry.relative ?? entry.path ?? '').replace(/^\/+/, '');
      if (!rawRelative) continue;
      // New Loam listings return paths relative to the Desktop; older listings
      // returned the whole subtree. Both collapse to the current folder here.
      let local = rawRelative;
      if (currentPath && rawRelative.startsWith(prefix)) local = rawRelative.slice(prefix.length);
      else if (currentPath && rawRelative === currentPath) continue;
      if (!local || local === currentPath) continue;
      const full = joinPath(currentPath, local);
      if (entry.kind === 'directory') {
        addDirectory(full, entry);
        continue;
      }
      const parts = local.split('/').filter(Boolean);
      if (parts.length > 1) {
        const head = parts[0];
        const dirRelative = joinPath(currentPath, head);
        const previous = map.get(dirRelative);
        addDirectory(dirRelative, {
          size: (previous?.size || 0) + (Number(entry.size) || 0),
          items: (previous?.items || 0) + 1,
          updated_at_ms: Math.max(previous?.updated_at_ms || 0, Number(entry.updated_at_ms) || 0),
        });
      } else {
        addFile(full, entry);
      }
    }
    return [...map.values()];
  }

  function compareEntries(a, b) {
    if (a.kind !== b.kind) return a.kind === 'directory' ? -1 : 1;
    if (state.sort === 'modified') return (Number(b.updated_at_ms) || 0) - (Number(a.updated_at_ms) || 0)
      || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    if (state.sort === 'size') return (Number(b.size) || 0) - (Number(a.size) || 0)
      || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    if (state.sort === 'type') return categoryOf(a).localeCompare(categoryOf(b)) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  }

  function visibleEntries() {
    const needle = state.query.trim().toLowerCase();
    return state.entries
      .filter((entry) => entry.name !== '.files-audit')
      .filter((entry) => !(state.path === '' && entry.kind === 'file' && ['desktop.json', '.keep'].includes(entry.name)))
      // Viewer sidecars stay in state.entries so thumbnails can resolve, but
      // they are implementation details of the model, not files to browse.
      .filter((entry) => needle || !(entry.name.endsWith('.thumb.png') || entry.name.endsWith('.scene.json')))
      .filter((entry) => !needle || entry.name.toLowerCase().includes(needle))
      .sort(compareEntries);
  }

  function setSelected(entry) {
    state.selected = entry || null;
    render();
    if (entry) {
      requestAnimationFrame(() => {
        const row = $(`.row[data-relative="${cssEscape(entry.relative)}"]`);
        if (row) row.focus({ preventScroll: true });
      });
    }
  }

  function checkedEntries() {
    return state.entries.filter((entry) => state.checked.has(entry.relative));
  }

  function toggleChecked(entry, checked) {
    if (checked) state.checked.add(entry.relative);
    else state.checked.delete(entry.relative);
    state.selected = checked ? entry : state.selected;
    render();
    requestAnimationFrame(() => {
      const row = $(`.row[data-relative="${cssEscape(entry.relative)}"]`);
      if (row) row.focus({ preventScroll: true });
    });
  }

  function clearChecked() {
    state.checked.clear();
  }

  function cssEscape(value) {
    if (window.CSS && CSS.escape) return CSS.escape(value);
    return String(value).replace(/["\\]/g, '\\$&');
  }

  function clearSelection() {
    state.selected = null;
    state.checked.clear();
  }

  function renderCrumbs() {
    els.crumbs.replaceChildren();
    const root = document.createElement('button');
    root.type = 'button';
    root.className = 'crumb';
    root.textContent = 'My files';
    root.addEventListener('click', () => navigate(''));
    els.crumbs.append(root);
    const parts = state.path ? state.path.split('/').filter(Boolean) : [];
    let path = '';
    for (let i = 0; i < parts.length; i += 1) {
      const sep = document.createElement('span');
      sep.className = 'crumb-sep';
      sep.textContent = '/';
      els.crumbs.append(sep);
      path = joinPath(path, parts[i]);
      if (i === parts.length - 1) {
        const current = document.createElement('span');
        current.className = 'crumb current';
        current.textContent = parts[i];
        els.crumbs.append(current);
      } else {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'crumb';
        button.textContent = parts[i];
        const target = path;
        button.addEventListener('click', () => navigate(target));
        els.crumbs.append(button);
      }
    }
  }

  function renderDesktopList() {
    els.desktopList.replaceChildren();
    for (const desktop of state.desktops) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'desktop-item';
      button.dataset.desktop = desktop.id;
      button.setAttribute('aria-current', String(desktop.id === state.desktop));
      const icon = document.createElement('span');
      icon.innerHTML = ICONS.folder;
      icon.setAttribute('aria-hidden', 'true');
      icon.querySelector('svg').style.width = '16px';
      icon.style.display = 'grid';
      const label = document.createElement('span');
      label.textContent = desktop.name || desktop.id;
      label.style.overflow = 'hidden';
      label.style.textOverflow = 'ellipsis';
      label.style.whiteSpace = 'nowrap';
      const dot = document.createElement('span');
      dot.className = 'desktop-dot';
      dot.setAttribute('aria-hidden', 'true');
      button.append(icon, label, dot);
      button.addEventListener('click', () => {
        if (desktop.id === state.desktop) return;
        state.desktop = desktop.id;
        state.desktopName = desktop.name || desktop.id;
        state.path = '';
        clearSelection();
        closeSidebar();
        localStorage.setItem('mycelium.files.desktop', state.desktop);
        syncUrl();
        load();
      });
      els.desktopList.append(button);
    }
  }

  function fileMeta(entry) {
    if (entry.kind === 'directory') {
      const count = Number(entry.items) || 0;
      return `${count ? `${count} item${count === 1 ? '' : 's'}` : 'Folder'} · ${formatDate(entry.updated_at_ms)}`;
    }
    if (categoryOf(entry) === 'model') return `${modelFormat(entry).toUpperCase() || 'Model'} · ${formatSize(entry.size)} · ${formatDate(entry.updated_at_ms)}`;
    return `${formatSize(entry.size)} · ${formatDate(entry.updated_at_ms)}`;
  }

  function actionButton(label, iconName, action, primary = false) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `button${primary ? ' primary' : ''}`;
    const icon = document.createElement('span');
    icon.innerHTML = ICONS[iconName] || ICONS.file;
    icon.setAttribute('aria-hidden', 'true');
    icon.style.display = 'grid';
    const text = document.createElement('span');
    text.textContent = label;
    button.append(icon, text);
    button.addEventListener('click', action);
    return button;
  }

  function renderSelection() {
    const checked = checkedEntries();
    const entries = checked.length ? checked : (state.selected ? [state.selected] : []);
    els.selection.hidden = entries.length === 0 && !state.lastBatch;
    if (!els.selection.hidden) {
      if (entries.length > 1) {
        els.selectionName.textContent = `${entries.length} items selected`;
        els.selectionMeta.textContent = 'Bulk actions stay inside this Desktop';
      } else if (entries.length === 1) {
        els.selectionName.textContent = entries[0].name;
        els.selectionMeta.textContent = fileMeta(entries[0]);
      } else {
        els.selectionName.textContent = 'Last operation';
        els.selectionMeta.textContent = 'Move can be undone; copy cannot without deleting';
      }
    }
    els.selectionActions.replaceChildren();
    if (entries.length > 1) {
      els.selectionActions.append(actionButton('Move', 'move', () => openTransfer('move', entries)));
      els.selectionActions.append(actionButton('Copy', 'download', () => openTransfer('copy', entries)));
      els.selectionActions.append(actionButton('Clear', 'edit', () => { clearChecked(); render(); }));
    } else if (entries.length === 1) {
      const entry = entries[0];
      if (entry.kind === 'directory') {
        els.selectionActions.append(actionButton('Open', 'open', () => navigate(entry.relative), true));
      } else {
        if (categoryOf(entry) === 'model') els.selectionActions.append(actionButton('Open in Model Viewer', 'model', () => openModelViewer(entry), true));
        if (isPreviewable(entry)) els.selectionActions.append(actionButton('Preview', 'open', () => preview(entry), categoryOf(entry) !== 'model'));
        els.selectionActions.append(actionButton('Download', 'download', () => download(entry)));
        els.selectionActions.append(actionButton('Copy', 'download', () => openTransfer('copy', [entry])));
        els.selectionActions.append(actionButton('Rename', 'edit', () => renameEntry(entry)));
        els.selectionActions.append(actionButton('Move', 'move', () => openTransfer('move', [entry])));
      }
    }
    if (state.lastBatch?.undoable) {
      els.selectionActions.append(actionButton('Undo last move', 'edit', undoLastBatch));
    }
  }

  function renderRows(entries) {
    els.listRows.replaceChildren();
    els.grid.replaceChildren();
    const fragment = document.createDocumentFragment();
    const gridFragment = document.createDocumentFragment();
    entries.forEach((entry, index) => {
      const selected = state.selected?.relative === entry.relative;
      const checked = state.checked.has(entry.relative);
      const row = document.createElement('div');
      row.className = 'row';
      row.dataset.relative = entry.relative;
      row.dataset.index = String(index);
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', String(selected || checked));
      row.tabIndex = 0;
      row.addEventListener('click', (event) => {
        if (event.target.closest('.row-check')) return;
        if (isDoubleActivation(entry)) { openEntry(entry); return; }
        clearChecked();
        setSelected(entry);
      });
      const check = document.createElement('input');
      check.type = 'checkbox';
      check.className = 'row-check';
      check.checked = checked;
      check.setAttribute('aria-label', `Select ${entry.name}`);
      check.addEventListener('click', (event) => event.stopPropagation());
      check.addEventListener('change', () => toggleChecked(entry, check.checked));
      row.addEventListener('keydown', (event) => onRowKey(event, index, entries));
      const main = document.createElement('button');
      main.type = 'button';
      main.className = 'row-main';
      main.tabIndex = -1;
      main.append(categoryOf(entry) === 'model' ? thumbFor(entry) : iconFor(entry));
      const nameWrap = document.createElement('span');
      nameWrap.style.minWidth = '0';
      const name = document.createElement('span');
      name.className = 'row-name';
      name.textContent = entry.name;
      const sub = document.createElement('span');
      sub.className = 'row-sub';
      sub.textContent = entry.kind === 'directory' ? fileMeta(entry).split(' · ')[0] : (entry.media_type || 'File');
      nameWrap.append(name, sub);
      main.append(nameWrap);
      main.addEventListener('click', (event) => {
        event.stopPropagation();
        if (isDoubleActivation(entry)) { openEntry(entry); return; }
        setSelected(entry);
      });
      const size = document.createElement('span');
      size.className = 'row-size';
      size.textContent = entry.kind === 'directory' ? '—' : formatSize(entry.size);
      const date = document.createElement('span');
      date.className = 'row-date';
      date.textContent = formatDate(entry.updated_at_ms);
      const menu = document.createElement('button');
      menu.type = 'button';
      menu.className = 'row-menu';
      menu.setAttribute('aria-label', `More actions for ${entry.name}`);
      menu.setAttribute('aria-haspopup', 'menu');
      menu.setAttribute('aria-expanded', 'false');
      menu.innerHTML = ICONS.more;
      menu.addEventListener('click', (event) => {
        event.stopPropagation();
        showMenuFor(entry, menu);
      });
      row.append(check, main, size, date, menu);
      fragment.append(row);

      const card = document.createElement('article');
      card.className = 'card';
      card.dataset.relative = entry.relative;
      card.setAttribute('role', 'option');
      card.setAttribute('aria-selected', String(selected || checked));
      card.tabIndex = 0;
      card.addEventListener('click', (event) => { if (!event.target.closest('.row-check')) { clearChecked(); setSelected(entry); } });
      card.addEventListener('keydown', (event) => onRowKey(event, index, entries));
      const cardMain = document.createElement('button');
      cardMain.type = 'button';
      cardMain.className = 'card-main';
      cardMain.addEventListener('click', () => {
        if (isDoubleActivation(entry)) { openEntry(entry); return; }
        setSelected(entry);
      });
      const preview = document.createElement('span');
      preview.className = 'card-preview';
      preview.append(thumbFor(entry));
      const cardName = document.createElement('span');
      cardName.className = 'card-name';
      cardName.textContent = entry.name;
      const cardMeta = document.createElement('span');
      cardMeta.className = 'card-meta';
      const left = document.createElement('span');
      left.textContent = entry.kind === 'directory' ? `${Number(entry.items) || 0} items` : formatSize(entry.size);
      const right = document.createElement('span');
      right.textContent = formatDate(entry.updated_at_ms);
      cardMeta.append(left, right);
      cardMain.append(preview, cardName, cardMeta);
      const cardMenu = document.createElement('button');
      cardMenu.type = 'button';
      cardMenu.className = 'row-menu card-menu';
      cardMenu.setAttribute('aria-label', `More actions for ${entry.name}`);
      cardMenu.setAttribute('aria-haspopup', 'menu');
      cardMenu.innerHTML = ICONS.more;
      cardMenu.addEventListener('click', (event) => {
        event.stopPropagation();
        showMenuFor(entry, cardMenu);
      });
      const cardCheck = document.createElement('input');
      cardCheck.type = 'checkbox';
      cardCheck.className = 'row-check card-check';
      cardCheck.checked = checked;
      cardCheck.setAttribute('aria-label', `Select ${entry.name}`);
      cardCheck.addEventListener('click', (event) => event.stopPropagation());
      cardCheck.addEventListener('change', () => toggleChecked(entry, cardCheck.checked));
      card.append(cardCheck, cardMain, cardMenu);
      gridFragment.append(card);
    });
    els.listRows.append(fragment);
    els.grid.append(gridFragment);
  }

  function onRowKey(event, index, entries) {
    if (event.target.closest('.row-check')) return;
    const current = entries[index];
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const next = event.key === 'ArrowDown' ? Math.min(entries.length - 1, index + 1) : Math.max(0, index - 1);
      setSelected(entries[next]);
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      setSelected(event.key === 'Home' ? entries[0] : entries[entries.length - 1]);
    } else if (event.key === 'PageDown' || event.key === 'PageUp') {
      event.preventDefault();
      const step = 10;
      const next = event.key === 'PageDown' ? Math.min(entries.length - 1, index + step) : Math.max(0, index - step);
      setSelected(entries[next]);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      openEntry(current);
    } else if (event.key === ' ') {
      event.preventDefault();
      setSelected(current);
    } else if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
      event.preventDefault();
      setSelected(current);
      const button = $(`.row[data-relative="${cssEscape(current.relative)}"] .row-menu`);
      if (button) showMenuFor(current, button);
    }
  }

  function renderState(entries) {
    const hasQuery = Boolean(state.query.trim());
    const isEmpty = entries.length === 0;
    const showLoading = state.loading && state.entries.length === 0;
    els.loading.hidden = !showLoading;
    els.error.hidden = showLoading || !state.error;
    els.empty.hidden = showLoading || Boolean(state.error) || !isEmpty;
    els.list.hidden = showLoading || Boolean(state.error) || isEmpty || state.view !== 'list';
    els.grid.hidden = showLoading || Boolean(state.error) || isEmpty || state.view !== 'grid';
    if (state.error) els.errorMessage.textContent = state.error;
    if (isEmpty && !showLoading && !state.error) {
      els.emptyTitle.textContent = hasQuery ? 'No matches in this folder' : 'This folder is empty';
      els.emptyCopy.textContent = hasQuery ? 'Try a different search, or clear the search to see everything.' : 'Upload a file or create a folder to get started.';
      els.emptyActions.replaceChildren();
      if (!hasQuery) {
        els.emptyActions.append(actionButton('Upload', 'open', () => els.fileInput.click(), true));
        els.emptyActions.append(actionButton('New folder', 'edit', () => newFolder()));
      } else {
        els.emptyActions.append(actionButton('Clear search', 'search', () => { els.search.value = ''; state.query = ''; render(); }));
      }
    }
  }

  function render() {
    renderCrumbs();
    renderDesktopList();
    const entries = visibleEntries();
    renderState(entries);
    renderSelection();
    if (!state.loading && !state.error && entries.length) renderRows(entries);
    els.navCount.textContent = entries.length ? String(entries.length) : '';
    els.navFiles.setAttribute('aria-current', 'page');
    const total = entries.length;
    const files = entries.filter((entry) => entry.kind === 'file').length;
    const folders = total - files;
    els.statusLeft.innerHTML = '';
    const strong = document.createElement('strong');
    strong.textContent = state.loading ? 'Loading' : `${total} item${total === 1 ? '' : 's'}`;
    els.statusLeft.append(strong, document.createTextNode(` · ${files} file${files === 1 ? '' : 's'} · ${folders} folder${folders === 1 ? '' : 's'}`));
    els.statusRight.textContent = state.truncated ? 'Showing the first 5,000 items' : 'Local VFS';
    els.sort.value = state.sort;
    els.viewList.setAttribute('aria-pressed', String(state.view === 'list'));
    els.viewGrid.setAttribute('aria-pressed', String(state.view === 'grid'));
    els.search.value = state.query;
    if (state.selected && !state.entries.some((entry) => entry.relative === state.selected.relative)) clearSelection();
  }

  async function loadDesktops() {
    try {
      const result = await request('desktops', {}, { noDesktop: true });
      state.desktops = Array.isArray(result.desktops) ? result.desktops : [];
      state.activeDesktop = result.active || '';
    } catch (error) {
      state.desktops = [];
      state.error = `Files API unavailable: ${error.message}`;
      return false;
    }
    return true;
  }

  async function load() {
    const token = ++state.loadToken;
    if (!state.desktop) {
      state.loading = false;
      state.error = state.error || 'No Desktop is available to browse.';
      render();
      return;
    }
    state.loading = true;
    state.error = '';
    render();
    try {
      const result = await request('list', { path: state.path });
      if (token !== state.loadToken) return;
      state.entries = normalizeEntries(result.entries || [], state.path);
      state.truncated = Boolean(result.truncated);
      state.loading = false;
      const present = new Set(state.entries.map((entry) => entry.relative));
      state.checked = new Set([...state.checked].filter((relative) => present.has(relative)));
      if (state.selected) {
        state.selected = state.entries.find((entry) => entry.relative === state.selected.relative) || null;
      }
      const desktop = state.desktops.find((item) => item.id === state.desktop);
      state.desktopName = desktop?.name || state.desktop;
      render();
      setAgentContext();
    } catch (error) {
      if (token !== state.loadToken) return;
      state.loading = false;
      state.error = error.message;
      state.entries = [];
      render();
    }
  }

  function navigate(path) {
    state.path = String(path || '').replace(/^\/+|\/+$/g, '');
    state.entries = [];
    clearSelection();
    syncUrl();
    closeSidebar();
    load();
  }

  function openEntry(entry) {
    if (entry.kind === 'directory') navigate(entry.relative);
    else if (categoryOf(entry) === 'model') openModelViewer(entry);
    else if (isPreviewable(entry)) preview(entry);
    else {
      download(entry);
      toast(`Preview is not available for ${entry.name}; downloaded the file instead.`);
    }
  }

  function download(entry) {
    if (entry.kind === 'directory') return;
    const link = document.createElement('a');
    link.href = apiUrl('raw', { path: entry.relative }).toString();
    link.download = entry.name;
    document.body.append(link);
    link.click();
    link.remove();
  }

  function transcriptCaptureId(path) {
    const parts = String(path || '').split('/');
    return parts.length >= 5 && parts[0] === 'captures' ? parts[3] : '';
  }

  function transcriptSpeaker(value) {
    if (value === true) return 'You';
    if (typeof value === 'number') return `Speaker ${value}`;
    if (typeof value === 'string' && value.trim()) return value;
    return 'Speaker';
  }

  function renderTranscriptPreview(value) {
    const board = document.createElement('div');
    board.className = 'transcript-preview';
    const segments = Array.isArray(value.segments) ? value.segments : [];
    const words = Array.isArray(value.words) ? value.words : [];
    const turns = [];
    if (segments.length) {
      for (const segment of segments) {
        const text = String(segment.text || '').trim();
        if (text) turns.push({ speaker: transcriptSpeaker(segment.speaker), start: Number(segment.start || 0), end: Number(segment.end || segment.start || 0), text });
        if (turns.length >= 250) break;
      }
    } else if (words.length) {
      let current = null;
      for (const word of words) {
        const token = String(word.word || '');
        if (!token) continue;
        const speaker = transcriptSpeaker(word.speaker);
        const start = Number(word.start || 0);
        const end = Number(word.end || start);
        if (!current || current.speaker !== speaker || start - current.end > 1.8) {
          if (current) turns.push(current);
          current = { speaker, start, end, text: token };
        } else {
          current.text += /^[,.;:!?%\)\]]/.test(token) ? token : ` ${token}`;
          current.end = Math.max(current.end, end);
        }
        if (turns.length >= 250) break;
      }
      if (current && turns.length < 250) turns.push(current);
    }
    if (!turns.length) {
      const note = document.createElement('p');
      note.className = 'preview-note';
      note.textContent = 'This transcript has no speaker or timestamp turns.';
      board.append(note);
      return board;
    }
    for (const turn of turns) {
      const row = document.createElement('div');
      row.className = 'tp-turn';
      const head = document.createElement('div');
      head.className = 'tp-speaker';
      head.textContent = `${turn.speaker} · ${turn.start.toFixed(1)}–${turn.end.toFixed(1)}s`;
      const body = document.createElement('div');
      body.className = 'tp-text';
      body.textContent = turn.text;
      row.append(head, body);
      board.append(row);
    }
    return board;
  }

  async function preview(entry) {
    els.previewTitle.textContent = entry.name;
    els.previewNote.textContent = `${entry.media_type || 'File'} · ${formatSize(entry.size)}`;
    els.previewDownload.href = apiUrl('raw', { path: entry.relative }).toString();
    els.previewDownload.download = entry.name;
    els.previewBody.replaceChildren();
    const category = categoryOf(entry);
    if (category === 'model') {
      els.previewBody.append(renderModelPreview(entry));
      if (!els.preview.open) els.preview.showModal();
      return;
    }
    if (category === 'image') {
      const img = document.createElement('img');
      img.alt = entry.name;
      img.src = apiUrl('raw', { path: entry.relative }).toString();
      els.previewBody.append(img);
    } else if (category === 'doc') {
      const pre = document.createElement('pre');
      pre.textContent = 'Loading…';
      els.previewBody.append(pre);
      try {
        const result = await request('read', { path: entry.relative });
        const text = result.text ?? '';
        if (entry.name === 'transcript.json' || entry.relative.endsWith('/transcript.json')) {
          try {
            const transcript = JSON.parse(text);
            if (Array.isArray(transcript.segments) || Array.isArray(transcript.words)) {
              pre.remove();
              const board = renderTranscriptPreview(transcript);
              els.previewBody.append(board);
              const captureId = transcriptCaptureId(entry.relative);
              if (captureId) {
                const link = document.createElement('a');
                link.className = 'button transcript-open';
                link.href = `https://scribe.myc/c/${encodeURIComponent(captureId)}`;
                link.target = '_blank';
                link.rel = 'noreferrer';
                link.textContent = 'Open in Scribe';
                els.previewNote.append(' · ', link);
              }
              return;
            }
          } catch (_) {}
        }
        pre.textContent = text;
      } catch (error) {
        pre.textContent = `Preview failed: ${error.message}`;
      }
    } else {
      const note = document.createElement('p');
      note.className = 'preview-note';
      note.textContent = 'This file type has no in-page preview yet. Download it to open it locally.';
      els.previewBody.append(note);
    }
    if (!els.preview.open) els.preview.showModal();
  }

  function closePreview() {
    if (els.preview.open) els.preview.close();
    els.previewBody.replaceChildren();
  }

  function showMenuFor(entry, anchor) {
    const rect = anchor.getBoundingClientRect();
    setSelected(entry);
    requestAnimationFrame(() => {
      const selector = `.row[data-relative="${cssEscape(entry.relative)}"] .row-menu, .card[data-relative="${cssEscape(entry.relative)}"] .row-menu`;
      const fresh = document.querySelector(selector) || anchor;
      openMenu(entry, fresh, rect);
    });
  }

  function openMenu(entry, anchor, anchorRect = null) {
    closeMenu();
    state.menuEntry = entry;
    els.menu.replaceChildren();
    const add = (label, icon, action) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('role', 'menuitem');
      const span = document.createElement('span');
      span.innerHTML = ICONS[icon] || ICONS.file;
      span.style.display = 'grid';
      const text = document.createElement('span');
      text.textContent = label;
      button.append(span, text);
      button.addEventListener('click', () => { closeMenu(); action(); });
      els.menu.append(button);
    };
    if (entry.kind === 'directory') {
      add('Open', 'open', () => navigate(entry.relative));
    } else {
      if (categoryOf(entry) === 'model') add('Open in Model Viewer', 'model', () => openModelViewer(entry));
      if (isPreviewable(entry)) add('Preview', 'open', () => preview(entry));
      add('Download', 'download', () => download(entry));
      add('Rename', 'edit', () => renameEntry(entry));
      add('Move', 'move', () => moveEntry(entry));
    }
    if (entry.kind === 'directory') {
      const note = document.createElement('div');
      note.className = 'menu-note';
      note.textContent = 'Folder rename and move are not enabled by the host VFS API.';
      els.menu.append(note);
    }
    const rect = anchorRect || anchor.getBoundingClientRect();
    els.menu.hidden = false;
    const width = els.menu.offsetWidth || 200;
    const height = els.menu.offsetHeight || 160;
    els.menu.style.left = `${Math.max(8, Math.min(window.innerWidth - width - 8, rect.right - width))}px`;
    els.menu.style.top = `${Math.max(8, Math.min(window.innerHeight - height - 8, rect.bottom + 4))}px`;
    anchor.setAttribute('aria-expanded', 'true');
    els.menu.dataset.anchor = anchor.dataset.anchor || '';
    const first = els.menu.querySelector('button');
    if (first) first.focus();
  }

  function closeMenu() {
    if (els.menu.hidden) return;
    els.menu.hidden = true;
    state.menuEntry = null;
    $$('.row-menu[aria-expanded="true"]').forEach((button) => button.setAttribute('aria-expanded', 'false'));
  }

  function openModal({ title, label, value = '', submit = 'Save', hint = '', onSubmit }) {
    els.modalTitle.textContent = title;
    els.modalLabel.textContent = label;
    els.modalInput.value = value;
    els.modalInput.type = 'text';
    els.modalSubmit.textContent = submit;
    els.modalHint.textContent = hint;
    els.modalHint.style.color = '';
    const handler = async (event) => {
      event.preventDefault();
      const input = els.modalInput.value.trim();
      if (!input) { els.modalHint.textContent = 'A name is required.'; return; }
      els.modalSubmit.disabled = true;
      try {
        await onSubmit(input);
        els.modal.close();
      } catch (error) {
        els.modalHint.textContent = error.message;
        els.modalHint.style.color = 'var(--danger)';
      } finally {
        els.modalSubmit.disabled = false;
      }
    };
    els.modalForm.onsubmit = handler;
    els.modal.showModal();
    requestAnimationFrame(() => els.modalInput.focus());
  }

  function safeName(value) {
    const name = String(value || '').trim();
    if (!name || name === '.' || name === '..' || name.includes('/') || name.includes('\\')) {
      throw new Error('Use a single file or folder name without slashes.');
    }
    return name;
  }

  function newFolder() {
    openModal({
      title: 'New folder',
      label: 'Folder name',
      value: 'Untitled folder',
      submit: 'Create',
      hint: 'Creates an empty folder in the current location.',
      onSubmit: async (value) => {
        const name = safeName(value);
        await request('mkdir', { path: joinPath(state.path, name) }, { method: 'POST' });
        toast(`Created ${name}`);
        await load();
      },
    });
  }

  function renameEntry(entry) {
    openModal({
      title: 'Rename file',
      label: 'New name',
      value: entry.name,
      submit: 'Rename',
      hint: 'This uses the VFS rename operation; the file keeps its history.',
      onSubmit: async (value) => {
        const name = safeName(value);
        await request('rename', { from: entry.relative, to: joinPath(parentOf(entry.relative), name) }, { method: 'POST' });
        toast(`Renamed ${entry.name}`);
        await load();
      },
    });
  }

  function moveEntry(entry) {
    openTransfer('move', [entry]);
  }

  function guessType(name, fallback) {
    if (fallback) return fallback;
    const ext = String(name).split('.').pop().toLowerCase();
    const map = { md: 'text/markdown; charset=utf-8', txt: 'text/plain; charset=utf-8', json: 'application/json', html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', pdf: 'application/pdf' };
    return map[ext] || 'application/octet-stream';
  }

  function uploadRelative(file) {
    return String(file.webkitRelativePath || file.name || '').replace(/^\/+|\/+$/g, '');
  }

  function uploadItems(files) {
    return [...(files || [])].filter(Boolean).map((item) => item && item.file ? item : {
      file: item,
      relative: uploadRelative(item),
    });
  }

  async function ensureUploadDirs(relative) {
    const parts = String(relative || '').split('/').filter(Boolean);
    parts.pop();
    let current = state.path;
    for (const part of parts) {
      current = joinPath(current, part);
      try {
        await request('mkdir', { path: current }, { method: 'POST' });
      } catch (error) {
        // An existing directory is the desired state for a recursive upload.
        if (!/already exists|conflict/i.test(error.message)) throw error;
      }
    }
  }

  async function uploadFiles(files) {
    const items = uploadItems(files);
    if (!items.length) return;
    els.progress.hidden = false;
    let anySuccess = false;
    for (const item of items) {
      const target = joinPath(state.path, item.relative);
      const existing = state.entries.find((entry) => entry.relative === target && entry.kind === 'file');
      if (existing && !window.confirm(`${item.relative} already exists. Replace it?`)) continue;
      if (state.entries.some((entry) => entry.relative === target && entry.kind === 'directory')) {
        toast(`${item.relative} conflicts with a folder.`, true);
        continue;
      }
      item.id = `${Date.now()}-${Math.random()}`;
      item.name = item.relative;
      item.target = target;
      item.progress = 0;
      item.error = '';
      item.done = false;
      state.progress.push(item);
      renderProgress();
      await startUpload(item);
      anySuccess = anySuccess || !item.error;
    }
    if (anySuccess) await load();
    const failures = state.progress.filter((item) => item.error);
    if (!failures.length) {
      setTimeout(() => { els.progress.hidden = true; state.progress = []; renderProgress(); }, 700);
    }
  }

  async function startUpload(item) {
    item.error = '';
    item.done = false;
    renderProgress();
    try {
      await ensureUploadDirs(item.relative);
      await uploadOne(item);
      item.done = true;
      item.progress = 100;
      toast(`Uploaded ${item.relative}`);
    } catch (error) {
      item.error = error.message;
      toast(`${item.relative}: ${error.message}`, true);
    }
    renderProgress();
  }

  function retryUpload(item) {
    startUpload(item).then(() => {
      if (!state.progress.some((candidate) => candidate.error)) {
        load();
        setTimeout(() => { els.progress.hidden = true; state.progress = []; renderProgress(); }, 700);
      }
    });
  }

  function uploadOne(item) {
    return new Promise((resolve, reject) => {
      const existing = state.entries.find((entry) => entry.relative === item.target && entry.kind === 'file');
      const url = apiUrl('write', { path: item.target, ...(existing?.version ? { expected_version: existing.version } : {}) });
      const xhr = new XMLHttpRequest();
      xhr.open('PUT', url);
      xhr.setRequestHeader('Content-Type', guessType(item.file.name, item.file.type));
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable) {
          item.progress = Math.round((event.loaded / event.total) * 100);
          renderProgress();
        }
      };
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          item.progress = 100;
          renderProgress();
          resolve();
        } else {
          let message = `${xhr.status} ${xhr.statusText}`;
          try { message = JSON.parse(xhr.responseText).error || message; } catch {}
          reject(new Error(message));
        }
      };
      xhr.onerror = () => reject(new Error('network error'));
      xhr.send(item.file);
    });
  }

  function renderProgress() {
    els.progressItems.replaceChildren();
    const active = state.progress.length;
    els.progressSummary.textContent = `${active} ${active === 1 ? 'file' : 'files'}`;
    for (const item of state.progress) {
      const wrap = document.createElement('div');
      wrap.className = 'progress-item';
      const head = document.createElement('div');
      head.className = 'progress-name';
      const name = document.createElement('span');
      name.textContent = item.name;
      const percent = document.createElement('span');
      percent.textContent = item.error ? 'error' : item.done ? 'done' : `${item.progress || 0}%`;
      head.append(name, percent);
      const track = document.createElement('div');
      track.className = 'progress-track';
      const bar = document.createElement('div');
      bar.className = 'progress-bar';
      bar.style.width = `${item.error ? 100 : item.progress || 0}%`;
      if (item.error) bar.style.background = 'var(--danger)';
      track.append(bar);
      wrap.append(head, track);
      if (item.error) {
        const actions = document.createElement('div');
        actions.className = 'progress-actions';
        actions.append(actionButton('Retry', 'open', () => retryUpload(item)));
        wrap.append(actions);
      }
      els.progressItems.append(wrap);
    }
  }

  async function runBatch(operations, { policy = 'fail', undoable = false, undoOperations = operations } = {}) {
    const id = `files-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const result = await request('batch', {}, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id, policy, operations }),
    });
    const receipt = result.receipt || {};
    const results = Array.isArray(receipt.results) ? receipt.results : [];
    const failed = results.filter((item) => !item.ok);
    state.lastBatch = undoable && !failed.length ? { id, operations: undoOperations, receipt, undoable: true } : null;
    return { id, receipt, results, failed };
  }

  function openTransfer(kind, entries) {
    const files = entries.filter((entry) => entry.kind === 'file');
    if (!files.length) {
      toast('Folder move/copy is not enabled by this VFS slice.', true);
      return;
    }
    if (files.length !== entries.length) {
      toast('Only files can be moved or copied in this slice.', true);
      return;
    }
    state.pendingTransfer = { kind, entries: files };
    els.transferTitle.textContent = kind === 'move' ? 'Move files' : 'Copy files';
    els.transferSummary.textContent = `${files.length} ${files.length === 1 ? 'file' : 'files'} in ${state.path || 'My files'}`;
    els.transferDestination.value = state.path;
    els.transferPolicy.value = 'fail';
    els.transferHint.textContent = 'Source and destination are checked by the host inside this Desktop. Replace is not offered.';
    els.transfer.showModal();
    requestAnimationFrame(() => els.transferDestination.focus());
  }

  async function submitTransfer(event) {
    event?.preventDefault();
    const pending = state.pendingTransfer;
    if (!pending) return;
    const destination = String(els.transferDestination.value || '').replace(/^\/+|\/+$/g, '');
    if (!destination) {
      els.transferHint.textContent = 'A destination folder is required.';
      return;
    }
    const operations = pending.entries.map((entry) => ({
      kind: pending.kind,
      from: entry.relative,
      to: joinPath(destination, entry.name),
    }));
    els.transferSubmit.disabled = true;
    try {
      const result = await runBatch(operations, { policy: els.transferPolicy.value, undoable: pending.kind === 'move' });
      els.transfer.close();
      state.pendingTransfer = null;
      clearChecked();
      await load();
      if (result.failed.length) {
        toast(`${result.failed.length} of ${operations.length} operations failed; receipt ${result.id}`, true);
      } else {
        toast(`${pending.kind === 'move' ? 'Moved' : 'Copied'} ${operations.length} files · receipt ${result.id}`);
      }
    } catch (error) {
      els.transferHint.textContent = error.message;
    } finally {
      els.transferSubmit.disabled = false;
    }
  }

  async function undoLastBatch() {
    if (!state.lastBatch?.undoable) return;
    const operations = state.lastBatch.operations.map((operation) => ({
      kind: 'move',
      from: operation.to,
      to: operation.from,
    }));
    const previous = state.lastBatch;
    state.lastBatch = null;
    try {
      const result = await runBatch(operations, { policy: 'fail', undoable: false });
      toast(`Undid move · receipt ${result.id}`);
      await load();
    } catch (error) {
      state.lastBatch = previous;
      toast(`Undo failed: ${error.message}`, true);
    }
    render();
  }

  const ORGANIZE_FOLDERS = {
    image: 'Images', doc: 'Documents', pdf: 'Documents/PDFs', archive: 'Archives',
    audio: 'Audio', video: 'Video', code: 'Code', file: 'Other',
  };

  function typeToken(token) {
    const value = String(token || '').toLowerCase().replace(/^\./, '').replace(/s$/, '');
    const aliases = { image: 'image', photo: 'image', picture: 'image', document: 'doc', doc: 'doc', pdf: 'pdf', archive: 'archive', zip: 'archive', audio: 'audio', video: 'video', code: 'code', file: 'file' };
    return aliases[value] || value;
  }

  function matchesType(entry, token) {
    const wanted = typeToken(token);
    return categoryOf(entry) === wanted || extensionOf(entry) === wanted;
  }

  function parseOrganize(text, entries) {
    const files = entries.filter((entry) => entry.kind === 'file');
    const words = String(text || '').trim().replace(/\s+/g, ' ');
    if (!words) throw new Error('Describe the organization request.');
    if (/^(tidy|organize).*(by type|this folder|files)?$/i.test(words)) {
      return files.map((entry) => ({
        kind: 'move',
        from: entry.relative,
        to: joinPath(state.path, ORGANIZE_FOLDERS[categoryOf(entry)] || 'Other', entry.name),
        reason: `tidy ${categoryOf(entry)} by type`,
      }));
    }
    const move = words.match(/^(move|copy)\s+(?:all\s+)?(.+?)\s+files?\s+to\s+(.+)$/i);
    if (!move) throw new Error('Try: move all pdfs to Documents/PDFs, or tidy by type.');
    const [, action, token, destinationRaw] = move;
    const destination = destinationRaw.trim().replace(/^\/+|\/+$/g, '');
    if (!destination) throw new Error('A destination folder is required.');
    const selected = files.filter((entry) => matchesType(entry, token));
    if (!selected.length) throw new Error(`No ${token} files are visible in this folder.`);
    return selected.map((entry) => ({
      kind: action.toLowerCase(),
      from: entry.relative,
      to: joinPath(destination, entry.name),
      reason: `${action.toLowerCase()} ${token} to ${destination}`,
    }));
  }

  async function planOrganize() {
    const requestText = els.organizeRequest.value;
    els.organizeHint.textContent = 'Checking the folder and conflicts…';
    els.organizeHint.style.color = '';
    try {
      const operations = parseOrganize(requestText, visibleEntries());
      const moveTargets = new Set(operations.filter((operation) => operation.kind === 'move').map((operation) => operation.to));
      const targetCache = new Map();
      for (const operation of operations) {
        const folder = parentOf(operation.to);
        if (!targetCache.has(folder)) {
          try {
            const result = await request('list', { path: folder });
            targetCache.set(folder, new Set(normalizeEntries(result.entries || [], folder).map((entry) => entry.relative)));
          } catch {
            targetCache.set(folder, new Set());
          }
        }
        operation.conflict = targetCache.get(folder).has(operation.to) || Boolean(state.entries.find((entry) => entry.relative === operation.to));
      }
      const mkdirs = [...new Set(operations.map((operation) => parentOf(operation.to)).filter(Boolean))].map((folder) => ({
        kind: 'mkdir', to: folder, reason: 'ensure destination folder',
      }));
      const plan = { request: requestText, operations: [...mkdirs, ...operations], moves: operations.filter((operation) => operation.kind === 'move') };
      state.plan = plan;
      els.organizeHint.textContent = `${operations.length} planned changes · ${operations.filter((operation) => operation.conflict).length} conflicts · Desktop ${state.desktopName}`;
      els.organizeHint.style.color = '';
      renderPlan(plan);
    } catch (error) {
      state.plan = null;
      els.organizeHint.textContent = error.message;
      els.organizeHint.style.color = 'var(--danger)';
      els.organizePreview.hidden = true;
      els.organizeApply.disabled = true;
    }
  }

  function renderPlan(plan) {
    els.organizePreview.replaceChildren();
    els.organizePreview.hidden = false;
    for (const operation of plan.operations) {
      const row = document.createElement('div');
      row.className = `organize-item${operation.conflict ? ' conflict' : ''}`;
      const from = document.createElement('span');
      from.className = 'from';
      from.textContent = operation.from || operation.to;
      const reason = document.createElement('span');
      reason.className = 'reason';
      reason.textContent = operation.kind + (operation.conflict ? ' · conflict' : '');
      const to = document.createElement('span');
      to.className = 'to';
      to.textContent = operation.to || '';
      row.append(from, reason, to);
      row.title = operation.reason || '';
      els.organizePreview.append(row);
    }
    els.organizeApply.disabled = plan.operations.length === 0;
  }

  function openOrganizer() {
    state.plan = null;
    els.organizeRequest.value = '';
    els.organizeHint.textContent = 'A deterministic local planner shows the exact sources, destinations, conflicts and scope before anything moves. No deletion or sharing.';
    els.organizeHint.style.color = '';
    els.organizePreview.hidden = true;
    els.organizeApply.disabled = true;
    els.organizeDialog.showModal();
    requestAnimationFrame(() => els.organizeRequest.focus());
  }

  async function applyOrganizer(event) {
    event?.preventDefault();
    if (!state.plan) return;
    els.organizeApply.disabled = true;
    try {
      const moveOps = state.plan.operations.filter((operation) => operation.kind === 'move' || operation.kind === 'copy');
      const result = await runBatch(state.plan.operations, {
        policy: 'keep-both',
        undoable: state.plan.moves.length === moveOps.length,
        undoOperations: state.plan.moves,
      });
      els.organizeDialog.close();
      state.plan = null;
      clearChecked();
      await load();
      if (result.failed.length) toast(`${result.failed.length} operations failed; receipt ${result.id}`, true);
      else toast(`Applied ${moveOps.length} changes · receipt ${result.id}`);
    } catch (error) {
      els.organizeHint.textContent = error.message;
      els.organizeHint.style.color = 'var(--danger)';
    } finally {
      els.organizeApply.disabled = false;
    }
  }

  function toast(message, error = false) {
    const node = document.createElement('div');
    node.className = `toast${error ? ' error' : ''}`;
    node.textContent = message;
    els.toasts.append(node);
    setTimeout(() => node.remove(), 4200);
  }

  function closeSidebar() {
    els.sidebar.classList.remove('open');
    els.navToggle.setAttribute('aria-expanded', 'false');
  }

  function setAgentContext() {
    const detail = state.path ? `${state.desktopName}/${state.path}` : state.desktopName;
    window.__MYCELIUM_AGENT_CONTEXT = { app: 'Files', detail };
    window.dispatchEvent(new CustomEvent('mycelium-agent-context', { detail: window.__MYCELIUM_AGENT_CONTEXT }));
  }

  function bind() {
    els.navToggle.addEventListener('click', () => {
      const open = els.sidebar.classList.toggle('open');
      els.navToggle.setAttribute('aria-expanded', String(open));
    });
    els.navFiles.addEventListener('click', () => { navigate(''); closeSidebar(); });
    els.upload.addEventListener('click', () => els.fileInput.click());
    els.fileInput.addEventListener('change', () => { uploadFiles(els.fileInput.files); els.fileInput.value = ''; });
    els.uploadFolder.addEventListener('click', () => els.folderInput.click());
    els.folderInput.addEventListener('change', () => {
      uploadFiles([...els.folderInput.files].map((file) => ({ file, relative: file.webkitRelativePath || file.name })));
      els.folderInput.value = '';
    });
    els.organize.addEventListener('click', openOrganizer);
    els.transferForm.addEventListener('submit', submitTransfer);
    els.transferClose.addEventListener('click', () => els.transfer.close());
    els.transferCancel.addEventListener('click', () => els.transfer.close());
    els.organizeForm.addEventListener('submit', applyOrganizer);
    els.organizePlan.addEventListener('click', planOrganize);
    els.organizeClose.addEventListener('click', () => els.organizeDialog.close());
    els.organizeCancel.addEventListener('click', () => els.organizeDialog.close());
    els.newFolder.addEventListener('click', newFolder);
    els.search.addEventListener('input', () => { state.query = els.search.value; render(); });
    els.refresh.addEventListener('click', load);
    els.retry.addEventListener('click', load);
    els.sort.addEventListener('change', () => { state.sort = els.sort.value; localStorage.setItem('mycelium.files.sort', state.sort); render(); });
    els.viewList.addEventListener('click', () => { state.view = 'list'; localStorage.setItem('mycelium.files.view', 'list'); render(); });
    els.viewGrid.addEventListener('click', () => { state.view = 'grid'; localStorage.setItem('mycelium.files.view', 'grid'); render(); });
    els.modalClose.addEventListener('click', () => els.modal.close());
    els.modalCancel.addEventListener('click', () => els.modal.close());
    els.previewClose.addEventListener('click', closePreview);
    document.addEventListener('click', (event) => { if (!els.menu.contains(event.target) && !event.target.closest('.row-menu')) closeMenu(); });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') { closeMenu(); closeSidebar(); }
      if (event.key === 'n' && !event.metaKey && !event.ctrlKey && !event.altKey && !/input|textarea|select/i.test(document.activeElement?.tagName || '')) {
        event.preventDefault(); newFolder();
      }
    });
    let dragDepth = 0;
    window.addEventListener('dragenter', (event) => {
      if (!event.dataTransfer?.types?.includes('Files')) return;
      event.preventDefault(); dragDepth += 1; els.drop.hidden = false;
    });
    window.addEventListener('dragover', (event) => { if (event.dataTransfer?.types?.includes('Files')) event.preventDefault(); });
    window.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) els.drop.hidden = true; });
    window.addEventListener('drop', async (event) => {
      if (!event.dataTransfer?.files?.length) return;
      event.preventDefault(); dragDepth = 0; els.drop.hidden = true;
      const items = [...(event.dataTransfer.items || [])].filter((item) => item.kind === 'file');
      const entries = items.map((item) => item.webkitGetAsEntry?.()).filter(Boolean);
      if (!entries.length) {
        uploadFiles(event.dataTransfer.files);
        return;
      }
      const collected = [];
      async function walk(entry, prefix = '') {
        if (entry.isFile) {
          const file = await new Promise((resolve, reject) => entry.file(resolve, reject));
          collected.push({ file, relative: joinPath(prefix, file.name) });
          return;
        }
        if (!entry.isDirectory) return;
        const reader = entry.createReader();
        const base = joinPath(prefix, entry.name);
        while (true) {
          const batch = await new Promise((resolve, reject) => reader.readEntries(resolve, reject));
          if (!batch.length) break;
          for (const child of batch) await walk(child, base);
        }
      }
      try {
        for (const entry of entries) await walk(entry);
        uploadFiles(collected);
      } catch (error) {
        toast(`Could not read the dropped folder: ${error.message}`, true);
      }
    });
    window.addEventListener('popstate', () => initFromLocation(true));
  }

  async function initFromLocation(keepDesktops = false) {
    if (!keepDesktops) {
      const ok = await loadDesktops();
      if (!ok) { state.loading = false; render(); return; }
    }
    const params = new URLSearchParams(location.search);
    let desktop = params.get('desktop') || '';
    let path = params.get('path') || '';
    const ids = new Set(state.desktops.map((desktopItem) => desktopItem.id));
    if (!desktop && path) {
      const first = path.split('/').filter(Boolean)[0];
      if (ids.has(first)) {
        desktop = first;
        path = path.split('/').slice(1).join('/');
      }
    }
    if (!desktop) desktop = localStorage.getItem('mycelium.files.desktop') || state.activeDesktop || 'personal';
    if (!ids.has(desktop)) desktop = state.desktops[0]?.id || desktop;
    state.desktop = desktop;
    state.desktopName = state.desktops.find((desktopItem) => desktopItem.id === desktop)?.name || desktop;
    state.path = path.replace(/^\/+|\/+$/g, '');
    localStorage.setItem('mycelium.files.desktop', state.desktop);
    syncUrl();
    await load();
  }

  renderDesktopList();
  bind();
  initFromLocation();
})();
