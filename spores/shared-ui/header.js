// Shared header behavior. Desktop selection is an ordinary link; the server
// validates it. This script only remembers the selection for this tab/session
// and closes menus. It never decides access.
(() => {
  const header = document.querySelector('[data-fungos-header]');
  if (!header) return;
  const key = `fungos.desktop.${header.dataset.account || 'local'}`;
  try {
    const desktop = new URLSearchParams(location.search).get('desktop');
    if (desktop) sessionStorage.setItem(key, desktop);
    const stored = sessionStorage.getItem(key);
    if (!desktop && stored && header.querySelector(`[data-desktop="${CSS.escape(stored)}"]`)) {
      // The server still validates the value. This only restores the tab's
      // already-authorized choice; it is never a default for a new principal.
      const next = new URL(location.href);
      next.search = `?desktop=${encodeURIComponent(stored)}`;
      location.replace(next.toString());
    }
  } catch {}
  for (const details of header.querySelectorAll('details')) {
    details.addEventListener('toggle', () => {
      if (!details.open) return;
      for (const other of header.querySelectorAll('details')) {
        if (other !== details) other.open = false;
      }
    });
  }
  header.addEventListener('click', (event) => {
    const link = event.target instanceof Element ? event.target.closest('[data-desktop]') : null;
    if (!link) return;
    try { sessionStorage.setItem(key, link.dataset.desktop); } catch {}
  });
  document.addEventListener('pointerdown', (event) => {
    if (!(event.target instanceof Node)) return;
    for (const details of header.querySelectorAll('details[open]')) {
      if (!details.contains(event.target)) details.open = false;
    }
  });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    for (const details of header.querySelectorAll('details[open]')) details.open = false;
  });
})();
