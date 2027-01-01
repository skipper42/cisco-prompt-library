/* ============================================================================
 * Grafana Saga Design System — Zero-Dependency Interactive UX Runtime (v12.4)
 * Provides: Dual-Theme + OS/PWA theme-color sync, Dockable/Bookmarkable Left
 * MegaMenu, Collapsible DashboardRows, Viewport-Flipping + iOS Touch Long-Press
 * ContextMenu (Ctrl+Right-Click native escape hatch, icons, active checks,
 * single-key chords, nested SubMenus & layered <dialog> Escape protection),
 * Backdrop-Dismissal Dialogs, Ctrl+K Command Palette, ?kiosk mode, TimePicker,
 * Resizable Explore Split-Panes, Sortable Tables, Top-Layer Toasts, ConfirmModal,
 * Global Keyboard Chord Router (? cheat-sheet), and ECharts Saga theme config.
 * ============================================================================ */

export function escapeHtml(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/* 1. Dual-Theme Engine (Dark Default / Light / OS Sync + PWA theme-color + Cross-Tab Sync) */
export function initGrafanaTheme({
  storageKey = 'gf-theme',
  defaultMode = 'dark',
  toggleSelector = '#themeToggle, .gf-theme-toggle, [data-theme-toggle]',
  darkThemeColor = '#181b1f',
  lightThemeColor = '#ffffff',
  onChange,
} = {}) {
  const hasStoredChoice = () => {
    try {
      const saved = localStorage.getItem(storageKey);
      return saved === 'dark' || saved === 'light';
    } catch (_e) {
      return false;
    }
  };

  const resolve = () => {
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved === 'dark' || saved === 'light') return saved;
    } catch (_e) {}
    if (defaultMode === 'system') {
      return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
    }
    if (defaultMode === 'dark' || defaultMode === 'light') return defaultMode;
    return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  };

  const syncThemeMeta = (mode) => {
    let meta = document.querySelector('meta[name="theme-color"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.setAttribute('name', 'theme-color');
      document.head?.appendChild(meta);
    }
    meta.setAttribute('content', mode === 'dark' ? darkThemeColor : lightThemeColor);
  };

  const apply = (mode) => {
    const clean = mode === 'light' ? 'light' : 'dark';
    document.documentElement.dataset.theme = clean;
    document.documentElement.style.colorScheme = clean;
    document.documentElement.classList.toggle('dark', clean === 'dark');
    syncThemeMeta(clean);
    for (const btn of document.querySelectorAll(toggleSelector)) {
      btn.setAttribute('aria-label', clean === 'dark' ? 'Switch to light theme' : 'Switch to dark theme');
      btn.dataset.currentTheme = clean;
    }
    onChange?.(clean);
  };

  apply(document.documentElement.dataset.theme || resolve());

  document.addEventListener('click', (e) => {
    const btn = e.target.closest?.(toggleSelector);
    if (!btn) return;
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    try {
      localStorage.setItem(storageKey, next);
    } catch (_err) {}
    apply(next);
  });

  window.addEventListener('storage', (e) => {
    if (e.key === storageKey || e.key === null) apply(resolve());
  });

  const mql = window.matchMedia?.('(prefers-color-scheme: dark)');
  mql?.addEventListener?.('change', (ev) => {
    if (!hasStoredChoice()) apply(ev.matches ? 'dark' : 'light');
  });

  return { apply, getTheme: () => document.documentElement.dataset.theme || 'dark' };
}

/* 2. Dockable 300px MegaMenu + Tree Expansion + Bookmark Pinning */
export function initMegaMenu({
  shellSelector = '.gf-shell',
  menuSelector = '.gf-megamenu',
  backdropSelector = '.gf-megamenu-backdrop',
  dockKey = 'gf-megamenu-docked',
  bookmarksKey = 'gf-nav-bookmarks',
} = {}) {
  const shell = document.querySelector(shellSelector);
  const menu = document.querySelector(menuSelector);
  const backdrop = document.querySelector(backdropSelector);
  if (!shell || !menu) return null;

  const isXl = () => window.matchMedia('(min-width: 1200px)').matches;
  const readDocked = () => {
    try {
      const v = localStorage.getItem(dockKey);
      return v === null ? true : v === 'true';
    } catch (_e) {
      return true;
    }
  };

  let preferDocked = readDocked();
  let overlayOpen = false;

  const syncLayout = () => {
    const docked = preferDocked && isXl();
    shell.dataset.megamenu = docked ? 'docked' : 'undocked';
    menu.classList.toggle('is-open', docked || overlayOpen);
    backdrop?.classList.toggle('is-open', !docked && overlayOpen);
  };

  const setOverlay = (open) => {
    overlayOpen = Boolean(open);
    syncLayout();
  };

  menu.addEventListener('click', (e) => {
    if (e.target.closest?.('[data-gf-dock-toggle]')) {
      preferDocked = !preferDocked;
      try {
        localStorage.setItem(dockKey, String(preferDocked));
      } catch (_err) {}
      overlayOpen = false;
      syncLayout();
      return;
    }
    if (e.target.closest?.('[data-gf-menu-close]')) {
      if (preferDocked && isXl()) {
        preferDocked = false;
        try {
          localStorage.setItem(dockKey, 'false');
        } catch (_err) {}
      }
      setOverlay(false);
      return;
    }
    const exp = e.target.closest?.('[data-gf-nav-expand]');
    if (exp) {
      const targetId = exp.getAttribute('aria-controls');
      const list = targetId ? document.getElementById(targetId) : exp.closest('li')?.querySelector('.gf-nav-children');
      if (list) {
        const nextOpen = list.hasAttribute('hidden');
        list.toggleAttribute('hidden', !nextOpen);
        exp.setAttribute('aria-expanded', String(nextOpen));
        try {
          localStorage.setItem(`gf.nav.exp.${targetId || exp.dataset.gfNavExpand}`, String(nextOpen));
        } catch (_err) {}
      }
      return;
    }
    const pin = e.target.closest?.('[data-gf-pin-url]');
    if (pin) {
      e.preventDefault();
      e.stopPropagation();
      const url = pin.dataset.gfPinUrl;
      const label = pin.dataset.gfPinLabel || url;
      let pins = [];
      try {
        pins = JSON.parse(localStorage.getItem(bookmarksKey) || '[]');
      } catch (_err) {}
      const exists = pins.some((p) => p.url === url);
      pins = exists ? pins.filter((p) => p.url !== url) : [...pins, { url, label }];
      try {
        localStorage.setItem(bookmarksKey, JSON.stringify(pins));
      } catch (_err) {}
      renderBookmarks();
      return;
    }
    if (e.target.closest?.('.gf-nav-link') && !(preferDocked && isXl())) {
      setOverlay(false);
    }
  });

  const renderBookmarks = () => {
    let pins = [];
    try {
      pins = JSON.parse(localStorage.getItem(bookmarksKey) || '[]');
    } catch (_err) {}
    for (const btn of menu.querySelectorAll('[data-gf-pin-url]')) {
      const pinned = pins.some((p) => p.url === btn.dataset.gfPinUrl);
      btn.classList.toggle('is-pinned', pinned);
      btn.setAttribute('aria-label', pinned ? 'Remove from Bookmarks' : 'Add to Bookmarks');
    }
    const mount = menu.querySelector('[data-gf-bookmarks-list]');
    if (mount) {
      mount.innerHTML = pins.length
        ? pins
            .map(
              (p) =>
                `<li class="gf-nav-row"><div class="gf-nav-link-wrap"><a class="gf-nav-link" href="${escapeHtml(p.url)}">${escapeHtml(p.label)}</a></div></li>`
            )
            .join('')
        : '<li class="gf-nav-row"><span class="gf-nav-link">No pinned views yet</span></li>';
    }
  };

  document.addEventListener('click', (e) => {
    if (e.target.closest?.('[data-gf-menu-open]')) {
      setOverlay(!overlayOpen);
    }
  });
  backdrop?.addEventListener('click', () => setOverlay(false));
  window.addEventListener('resize', syncLayout);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && overlayOpen) setOverlay(false);
  });

  renderBookmarks();
  syncLayout();
  return { setOverlay, syncLayout, renderBookmarks };
}

/* 3. Collapsible DashboardRow Accordion Engine */
export function initDashboardRows({ rowSelector = '.gf-dashboard-row', storagePrefix = 'gf.row.' } = {}) {
  const applyRow = (rowBtn, expanded) => {
    rowBtn.setAttribute('aria-expanded', String(expanded));
    const groupKey = rowBtn.dataset.rowGroup;
    if (groupKey) {
      for (const el of document.querySelectorAll(`[data-in-row="${CSS.escape(groupKey)}"]`)) {
        el.toggleAttribute('hidden', !expanded);
      }
      return;
    }
    let sib = rowBtn.nextElementSibling;
    while (sib && !sib.matches(rowSelector)) {
      sib.toggleAttribute('hidden', !expanded);
      sib = sib.nextElementSibling;
    }
  };

  for (const row of document.querySelectorAll(rowSelector)) {
    const id = row.id || row.dataset.rowGroup || row.textContent?.trim().slice(0, 32);
    try {
      const saved = id ? localStorage.getItem(`${storagePrefix}${id}`) : null;
      if (saved === 'false') applyRow(row, false);
      else if (!row.hasAttribute('aria-expanded')) row.setAttribute('aria-expanded', 'true');
    } catch (_e) {}
  }

  document.addEventListener('click', (e) => {
    const row = e.target.closest?.(rowSelector);
    if (!row) return;
    const next = row.getAttribute('aria-expanded') === 'false';
    applyRow(row, next);
    const id = row.id || row.dataset.rowGroup || row.textContent?.trim().slice(0, 32);
    if (id) {
      try {
        localStorage.setItem(`${storagePrefix}${id}`, String(next));
      } catch (_e) {}
    }
  });
}

/* 4. Universal Right-Click, Touch Long-Press & Button-Anchored ContextMenu Engine */
let _activeMenuCleanup = null;

export function closeContextMenu() {
  if (_activeMenuCleanup) {
    _activeMenuCleanup();
    _activeMenuCleanup = null;
  }
}

function _appendIcon(container, icon) {
  if (!icon) return;
  if (typeof Node !== 'undefined' && icon instanceof Node) {
    container.appendChild(icon.cloneNode(true));
  } else if (typeof icon === 'string') {
    const span = document.createElement('span');
    span.setAttribute('aria-hidden', 'true');
    if (icon.trim().startsWith('<svg')) span.innerHTML = icon;
    else span.textContent = icon;
    container.appendChild(span);
  }
}

export function openContextMenu({ x = 0, y = 0, header, items = [], triggerEl = null } = {}) {
  closeContextMenu();
  if (!items.length) return;

  const isMobileSheet = window.innerWidth <= 544;
  const root = document.createElement('div');
  root.className = `gf-context-menu${isMobileSheet ? ' is-mobile-sheet' : ''}`;
  root.setAttribute('role', 'menu');
  root.setAttribute('aria-label', 'Context menu');
  root.tabIndex = -1;

  if (header) {
    const hdr = document.createElement('div');
    hdr.className = 'gf-context-header';
    const titleEl = document.createElement('strong');
    titleEl.textContent = typeof header === 'string' ? header : header.title || '';
    hdr.appendChild(titleEl);
    if (typeof header === 'object' && header.subtitle) {
      const sub = document.createElement('span');
      sub.textContent = header.subtitle;
      hdr.appendChild(sub);
    }
    root.appendChild(hdr);
  }

  let openSubEl = null;
  let openSubItems = null;
  const closeSub = () => {
    if (openSubEl) {
      openSubEl.remove();
      openSubEl = null;
      openSubItems = null;
    }
  };

  const buildRow = (item) => {
    if (item.type === 'divider') {
      const d = document.createElement('div');
      d.className = 'gf-menu-divider';
      d.setAttribute('role', 'separator');
      return d;
    }
    if (item.type === 'group') {
      const g = document.createElement('div');
      g.className = 'gf-menu-group-label';
      g.textContent = item.label || '';
      return g;
    }

    const wrap = document.createElement('div');
    wrap.className = 'gf-menu-item-wrap';

    const el = item.href ? document.createElement('a') : document.createElement('button');
    if (item.href) {
      el.href = item.href;
      if (item.target) el.target = item.target;
    } else {
      el.type = 'button';
    }
    el.className = `gf-menu-item${item.danger ? ' gf-menu-item--danger' : ''}${item.active ? ' is-active' : ''}`;
    el.setAttribute('role', 'menuitem');
    el.dataset.role = 'menuitem';
    if (item.disabled) {
      el.disabled = true;
      el.dataset.disabled = 'true';
    }

    const left = document.createElement('span');
    left.className = 'gf-menu-item-main';
    _appendIcon(left, item.icon);
    const lbl = document.createElement('span');
    lbl.textContent = item.label || '';
    left.appendChild(lbl);
    el.appendChild(left);

    const hasChildren = Array.isArray(item.children) && item.children.length > 0;
    if (hasChildren) el.setAttribute('aria-haspopup', 'menu');

    if (item.shortcut || hasChildren || item.active) {
      const right = document.createElement('span');
      right.className = 'gf-menu-item-right';
      if (item.active) {
        const chk = document.createElement('span');
        chk.setAttribute('aria-hidden', 'true');
        chk.textContent = '✓';
        right.appendChild(chk);
      }
      if (item.shortcut) {
        const kbd = document.createElement('kbd');
        kbd.textContent = item.shortcut;
        right.appendChild(kbd);
      }
      if (hasChildren) {
        const caret = document.createElement('span');
        caret.setAttribute('aria-hidden', 'true');
        caret.textContent = '▸';
        right.appendChild(caret);
      }
      el.appendChild(right);
    }

    const showSubMenu = () => {
      closeSub();
      if (!hasChildren) return;
      const sub = document.createElement('div');
      sub.className = 'gf-submenu';
      sub.setAttribute('role', 'menu');
      for (const child of item.children) sub.appendChild(buildRow(child));
      document.body.appendChild(sub);
      const pr = el.getBoundingClientRect();
      const sr = sub.getBoundingClientRect();
      const leftPos = pr.right + sr.width + 8 > window.innerWidth ? Math.max(4, pr.left - sr.width - 4) : pr.right + 4;
      const topPos = pr.top + sr.height + 8 > window.innerHeight ? Math.max(4, window.innerHeight - sr.height - 8) : pr.top;
      sub.style.left = `${leftPos}px`;
      sub.style.top = `${topPos}px`;
      openSubEl = sub;
      openSubItems = item.children;
    };

    wrap.addEventListener('mouseenter', () => {
      if (hasChildren) showSubMenu();
      else closeSub();
    });

    el.addEventListener('click', (ev) => {
      if (item.disabled) return;
      if (hasChildren && !item.onClick) {
        ev.preventDefault();
        ev.stopPropagation();
        showSubMenu();
        return;
      }
      item.onClick?.(ev);
      closeContextMenu();
    });

    el.addEventListener('keydown', (ev) => {
      if (ev.key === 'ArrowRight' && hasChildren) {
        ev.preventDefault();
        ev.stopPropagation();
        showSubMenu();
        openSubEl?.querySelector('[data-role="menuitem"]:not([data-disabled])')?.focus();
      } else if (ev.key === 'ArrowLeft' && openSubEl) {
        ev.preventDefault();
        ev.stopPropagation();
        closeSub();
        el.focus();
      }
    });

    wrap.appendChild(el);
    return wrap;
  };

  for (const item of items) root.appendChild(buildRow(item));
  document.body.appendChild(root);

  /* Viewport Edge-Flip Positioning (5px Grafana offset; bottom-sheet on <=544px) */
  if (!isMobileSheet) {
    const rect = root.getBoundingClientRect();
    const offset = 5;
    const flipX = window.innerWidth < x + rect.width + offset;
    const flipY = window.innerHeight < y + rect.height + offset;
    const left = Math.min(
      Math.max(4, flipX ? x - rect.width - offset : x + offset),
      Math.max(4, window.innerWidth - rect.width - 4)
    );
    const top = Math.min(
      Math.max(4, flipY ? y - rect.height - offset : y + offset),
      Math.max(4, window.innerHeight - rect.height - 4)
    );
    root.style.left = `${left}px`;
    root.style.top = `${top}px`;
  }

  const focusables = () => Array.from(root.querySelectorAll('[data-role="menuitem"]:not([data-disabled])'));
  let focusIdx = 0;
  const syncFocus = (idx) => {
    const list = focusables();
    if (!list.length) return;
    focusIdx = ((idx % list.length) + list.length) % list.length;
    list.forEach((n, i) => {
      n.tabIndex = i === focusIdx ? 0 : -1;
    });
    list[focusIdx].focus({ preventScroll: true });
  };
  syncFocus(0);

  /* Intercept native <dialog> cancel if Escape is pressed while ContextMenu is open */
  const onDialogCancel = (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    closeContextMenu();
  };

  const onKeyDown = (ev) => {
    if (ev.key === 'Escape') {
      ev.preventDefault();
      ev.stopPropagation();
      ev.stopImmediatePropagation?.();
      closeContextMenu();
      return;
    }
    if (ev.key === 'ArrowDown') {
      ev.preventDefault();
      syncFocus(focusIdx + 1);
    } else if (ev.key === 'ArrowUp') {
      ev.preventDefault();
      syncFocus(focusIdx - 1);
    } else if (ev.key === 'Home') {
      ev.preventDefault();
      syncFocus(0);
    } else if (ev.key === 'End') {
      ev.preventDefault();
      syncFocus(focusables().length - 1);
    } else if (!ev.ctrlKey && !ev.metaKey && !ev.altKey && ev.key.length === 1) {
      const pressed = ev.key.toLowerCase();
      const pool = openSubItems || items;
      const hit = pool.find(
        (it) => (!it.type || it.type === 'item') && !it.disabled && it.shortcut?.toLowerCase() === pressed
      );
      if (hit) {
        ev.preventDefault();
        ev.stopPropagation();
        hit.onClick?.(ev);
        closeContextMenu();
      }
    }
  };

  const onPointerDown = (ev) => {
    if (!root.contains(ev.target) && !(openSubEl && openSubEl.contains(ev.target))) {
      closeContextMenu();
    }
  };

  const onDismiss = () => closeContextMenu();
  document.addEventListener('cancel', onDialogCancel, true);
  document.addEventListener('keydown', onKeyDown, true);
  document.addEventListener('pointerdown', onPointerDown, true);
  window.addEventListener('scroll', onDismiss, true);
  window.addEventListener('resize', onDismiss);

  _activeMenuCleanup = () => {
    closeSub();
    root.remove();
    document.removeEventListener('cancel', onDialogCancel, true);
    document.removeEventListener('keydown', onKeyDown, true);
    document.removeEventListener('pointerdown', onPointerDown, true);
    window.removeEventListener('scroll', onDismiss, true);
    window.removeEventListener('resize', onDismiss);
    if (triggerEl && typeof triggerEl.focus === 'function') {
      requestAnimationFrame(() => triggerEl.focus({ preventScroll: true }));
    }
  };
}

export function openMenuFromButton(buttonEl, spec) {
  if (!buttonEl || !spec?.items?.length) return;
  const r = buttonEl.getBoundingClientRect();
  openContextMenu({ x: r.right - 4, y: r.bottom, header: spec.header, items: spec.items, triggerEl: buttonEl });
}

export function bindContextMenus(resolver, { longPressMs = 450 } = {}) {
  /* Desktop & trackpad right-click */
  document.addEventListener('contextmenu', (e) => {
    if (e.ctrlKey || e.metaKey) return; /* Power-user native DevTools escape hatch */
    const target = e.target.closest?.('[data-gf-context]');
    if (!target) return;
    const spec = resolver(target, e);
    if (!spec || !spec.items?.length) return;
    e.preventDefault();
    openContextMenu({ x: e.clientX, y: e.clientY, header: spec.header, items: spec.items, triggerEl: target });
  });

  /* iPhone / iPadOS Touch Long-Press Support (450ms hold with >10px scroll cancel) */
  let touchTimer = null;
  let startX = 0;
  let startY = 0;
  const clearTouch = () => {
    if (touchTimer !== null) {
      window.clearTimeout(touchTimer);
      touchTimer = null;
    }
  };

  document.addEventListener(
    'pointerdown',
    (e) => {
      if (e.pointerType !== 'touch') return;
      if (e.target.closest?.('button, a, input, select, textarea, .gf-context-menu')) return;
      const target = e.target.closest?.('[data-gf-context]');
      if (!target) return;
      clearTouch();
      startX = e.clientX;
      startY = e.clientY;
      touchTimer = window.setTimeout(() => {
        touchTimer = null;
        const spec = resolver(target, e);
        if (!spec || !spec.items?.length) return;
        openContextMenu({ x: startX, y: startY, header: spec.header, items: spec.items, triggerEl: target });
      }, longPressMs);
    },
    { passive: true }
  );
  document.addEventListener(
    'pointermove',
    (e) => {
      if (touchTimer === null || e.pointerType !== 'touch') return;
      if (Math.hypot(e.clientX - startX, e.clientY - startY) > 10) clearTouch();
    },
    { passive: true }
  );
  document.addEventListener('pointerup', clearTouch, { passive: true });
  document.addEventListener('pointercancel', clearTouch, { passive: true });
  window.addEventListener('scroll', clearTouch, { passive: true, capture: true });
}

/* 5. Native <dialog> Backdrop-Click Dismissal Helper */
export function bindDialogBackdrops(selector = 'dialog.gf-drawer, dialog.gf-cmd-dialog, dialog.gf-confirm-dialog, dialog.gf-shortcuts-dialog') {
  document.addEventListener('click', (e) => {
    const dlg = e.target;
    if (!dlg || dlg.tagName !== 'DIALOG' || !dlg.open || !dlg.matches(selector)) return;
    const r = dlg.getBoundingClientRect();
    const outside = e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    if (outside) dlg.close();
  });
}

/* 6. Ctrl+K / Cmd+K Command Palette */
export function initCommandPalette({ dialogId = 'cmdDialog', getItems, onSelect } = {}) {
  const dlg = document.getElementById(dialogId);
  if (!dlg) return null;
  const input = dlg.querySelector('input[type="search"]');
  const listEl = dlg.querySelector('[data-gf-cmd-results]');
  let idx = 0;
  let current = [];

  const render = () => {
    const q = (input?.value || '').trim().toLowerCase();
    const all = (typeof getItems === 'function' ? getItems() : getItems) || [];
    current = q ? all.filter((it) => `${it.label} ${it.category || ''} ${it.subtitle || ''}`.toLowerCase().includes(q)) : all;
    idx = Math.min(idx, Math.max(0, current.length - 1));
    if (!listEl) return;
    listEl.innerHTML = current.length
      ? current
          .map(
            (it, i) =>
              `<button type="button" role="option" aria-selected="${i === idx}" data-cmd-idx="${i}" class="gf-menu-item${i === idx ? ' is-active' : ''}">` +
              `<span class="gf-menu-item-main"><span>${escapeHtml(it.label)}</span></span>` +
              `<span class="gf-menu-item-right">${it.category ? `<kbd>${escapeHtml(it.category)}</kbd>` : ''}</span>` +
              `</button>`
          )
          .join('')
      : '<div class="gf-state-box">No matching commands or views.</div>';
  };

  const open = () => {
    if (!dlg.open) dlg.showModal();
    if (input) {
      input.value = '';
      idx = 0;
      render();
      input.focus();
    }
  };

  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      dlg.open ? dlg.close() : open();
    }
  });
  document.addEventListener('click', (e) => {
    if (e.target.closest?.('[data-gf-cmd-open], .gf-cmd-trigger')) open();
  });
  dlg.addEventListener('click', (e) => {
    if (e.target === dlg) dlg.close();
    const row = e.target.closest?.('[data-cmd-idx]');
    if (row) {
      const picked = current[Number(row.dataset.cmdIdx)];
      dlg.close();
      if (picked) (picked.onSelect || onSelect)?.(picked);
    }
  });
  input?.addEventListener('input', () => {
    idx = 0;
    render();
  });
  input?.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' && current.length) {
      e.preventDefault();
      idx = (idx + 1) % current.length;
      render();
    } else if (e.key === 'ArrowUp' && current.length) {
      e.preventDefault();
      idx = (idx - 1 + current.length) % current.length;
      render();
    } else if (e.key === 'Enter' && current[idx]) {
      e.preventDefault();
      const picked = current[idx];
      dlg.close();
      (picked.onSelect || onSelect)?.(picked);
    }
  });
  return { open, close: () => dlg.close() };
}

/* 7. Kiosk Mode (?kiosk=1), TimePicker Popover, Explore Split & Sortable Tables */
export function initKioskMode(shellSelector = '.gf-shell') {
  const shell = document.querySelector(shellSelector);
  if (!shell) return null;
  const sync = () => {
    const sp = new URLSearchParams(window.location.search);
    shell.dataset.kiosk = sp.has('kiosk') && sp.get('kiosk') !== '0' ? 'true' : 'false';
  };
  const toggle = () => {
    const sp = new URLSearchParams(window.location.search);
    if (sp.has('kiosk')) sp.delete('kiosk');
    else sp.set('kiosk', '1');
    const qs = sp.toString();
    window.history.replaceState(null, '', qs ? `?${qs}` : window.location.pathname);
    sync();
  };
  sync();
  document.addEventListener('click', (e) => {
    if (e.target.closest?.('[data-gf-kiosk-toggle]')) toggle();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && shell.dataset.kiosk === 'true' && !_activeMenuCleanup) {
      const sp = new URLSearchParams(window.location.search);
      sp.delete('kiosk');
      const qs = sp.toString();
      window.history.replaceState(null, '', qs ? `?${qs}` : window.location.pathname);
      sync();
    }
  });
  return { sync, toggle };
}

export function initTimePicker({
  triggerSelector = '[data-gf-timepicker]',
  ranges = [
    { value: '15m', label: 'Last 15 minutes' },
    { value: '1h', label: 'Last 1 hour' },
    { value: '6h', label: 'Last 6 hours' },
    { value: '24h', label: 'Last 24 hours' },
    { value: '7d', label: 'Last 7 days' },
    { value: '30d', label: 'Last 30 days' },
  ],
  onChange,
} = {}) {
  let pop = null;
  const close = () => {
    if (pop) {
      pop.remove();
      pop = null;
    }
  };
  document.addEventListener('click', (e) => {
    const btn = e.target.closest?.(triggerSelector);
    if (!btn) {
      if (pop && !pop.contains(e.target)) close();
      return;
    }
    if (pop) {
      close();
      return;
    }
    pop = document.createElement('div');
    pop.className = 'gf-timepicker-popover';
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', 'Select time range');
    const cur = new URLSearchParams(window.location.search).get('range') || btn.dataset.range || '1h';
    pop.innerHTML =
      `<div class="gf-menu-group-label">Quick time ranges</div>` +
      `<div class="gf-time-quick-grid">` +
      ranges
        .map(
          (r) =>
            `<button type="button" class="gf-menu-item${r.value === cur ? ' is-active' : ''}" data-range-pick="${escapeHtml(r.value)}">` +
            `<span>${escapeHtml(r.label)}</span></button>`
        )
        .join('') +
      `</div>`;
    document.body.appendChild(pop);
    const br = btn.getBoundingClientRect();
    const pr = pop.getBoundingClientRect();
    pop.style.left = `${Math.max(8, Math.min(br.right - pr.width, window.innerWidth - pr.width - 8))}px`;
    pop.style.top = `${Math.min(br.bottom + 6, window.innerHeight - pr.height - 8)}px`;
    pop.addEventListener('click', (ev) => {
      const pick = ev.target.closest?.('[data-range-pick]');
      if (!pick) return;
      const val = pick.dataset.rangePick;
      const found = ranges.find((x) => x.value === val);
      btn.dataset.range = val;
      const lbl = btn.querySelector('[data-gf-timepicker-label]') || btn;
      if (found) lbl.textContent = found.label;
      const sp = new URLSearchParams(window.location.search);
      sp.set('range', val);
      window.history.replaceState(null, '', `?${sp.toString()}`);
      onChange?.(val, found);
      close();
    });
  });
  return { close };
}

export function initExploreSplit(selector = '.gf-explore-split') {
  for (const split of document.querySelectorAll(selector)) {
    const divider = split.querySelector('.gf-explore-divider');
    if (!divider) continue;
    divider.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      divider.setPointerCapture?.(e.pointerId);
      divider.classList.add('is-dragging');
      const onMove = (ev) => {
        const r = split.getBoundingClientRect();
        const pct = Math.min(78, Math.max(22, ((ev.clientX - r.left) / Math.max(1, r.width)) * 100));
        split.style.setProperty('--gf-split-left', `${pct.toFixed(1)}%`);
      };
      const onUp = () => {
        divider.classList.remove('is-dragging');
        divider.removeEventListener('pointermove', onMove);
        divider.removeEventListener('pointerup', onUp);
      };
      divider.addEventListener('pointermove', onMove);
      divider.addEventListener('pointerup', onUp);
    });
  }
}

export function initSortableTables(tableSelector = 'table.gf-table[data-gf-sortable]') {
  document.addEventListener('click', (e) => {
    const btn = e.target.closest?.('.gf-th-sort');
    if (!btn) return;
    const th = btn.closest('th');
    const table = btn.closest(tableSelector);
    const tbody = table?.querySelector('tbody');
    if (!th || !table || !tbody) return;
    const colIdx = Array.from(th.parentElement.children).indexOf(th);
    const nextDir = th.getAttribute('aria-sort') === 'ascending' ? 'descending' : 'ascending';
    for (const sib of th.parentElement.querySelectorAll('th')) sib.removeAttribute('aria-sort');
    th.setAttribute('aria-sort', nextDir);
    const rows = Array.from(tbody.querySelectorAll('tr'));
    rows.sort((a, b) => {
      const av = (a.children[colIdx]?.dataset?.sortValue ?? a.children[colIdx]?.textContent ?? '').trim();
      const bv = (b.children[colIdx]?.dataset?.sortValue ?? b.children[colIdx]?.textContent ?? '').trim();
      const an = Number(av);
      const bn = Number(bv);
      const cmp = !Number.isNaN(an) && !Number.isNaN(bn) && av !== '' && bv !== '' ? an - bn : av.localeCompare(bv);
      return nextDir === 'ascending' ? cmp : -cmp;
    });
    for (const r of rows) tbody.appendChild(r);
  });
}

/* 8. Top-Layer popover="manual" Toast Stack & ConfirmModal */
let _toastHost = null;

export function showGrafanaToast(message, { tone = 'ok', durationMs = 2400 } = {}) {
  if (!_toastHost || !document.body.contains(_toastHost)) {
    _toastHost = document.createElement('div');
    _toastHost.className = 'gf-toast-stack';
    _toastHost.setAttribute('popover', 'manual');
    _toastHost.setAttribute('role', 'status');
    _toastHost.setAttribute('aria-live', 'polite');
    document.body.appendChild(_toastHost);
  }
  const item = document.createElement('div');
  item.className = `gf-toast gf-toast--${tone}`;
  item.textContent = String(message ?? '');
  _toastHost.appendChild(item);
  try {
    _toastHost.showPopover?.();
  } catch (_e) {}
  window.setTimeout(() => {
    item.remove();
    if (_toastHost && !_toastHost.children.length) {
      try {
        _toastHost.hidePopover?.();
      } catch (_e) {}
    }
  }, durationMs);
}

export function openConfirmModal({
  title = 'Confirm action',
  body = 'Are you sure you want to proceed?',
  confirmLabel = 'Confirm',
  danger = true,
  onConfirm,
} = {}) {
  const dlg = document.createElement('dialog');
  dlg.className = 'gf-confirm-dialog';
  dlg.setAttribute('aria-label', title);
  dlg.innerHTML =
    `<div class="gf-dialog-header"><h2>${escapeHtml(title)}</h2></div>` +
    `<div class="gf-dialog-body"><p style="margin:0">${escapeHtml(body)}</p></div>` +
    `<div class="gf-dialog-footer">` +
    `<button type="button" class="gf-btn" data-gf-cancel>Cancel</button>` +
    `<button type="button" class="gf-btn ${danger ? 'gf-btn--danger' : 'gf-btn--primary'}" data-gf-ok>${escapeHtml(confirmLabel)}</button>` +
    `</div>`;
  document.body.appendChild(dlg);
  const cleanup = () => dlg.remove();
  dlg.addEventListener('close', cleanup);
  dlg.querySelector('[data-gf-cancel]')?.addEventListener('click', () => dlg.close());
  dlg.querySelector('[data-gf-ok]')?.addEventListener('click', () => {
    onConfirm?.();
    dlg.close();
  });
  dlg.showModal();
  return dlg;
}

/* 9. Input-Safe Grafana Global Keyboard Chords & '?' Shortcuts Cheat-Sheet Modal */
export function initKeyboardShortcuts({ chords = {}, enableHelpModal = true } = {}) {
  const builtinDesc = [
    { keys: 'Ctrl+K', desc: 'Open Command Palette' },
    { keys: 'd k', desc: 'Toggle kiosk fullscreen mode' },
    { keys: '?', desc: 'Show keyboard shortcuts' },
    { keys: 'Esc', desc: 'Dismiss menu, modal, or kiosk mode' },
  ];
  let prefix = '';
  let prefixTimer = null;
  let helpDlg = null;

  const openHelp = () => {
    if (!helpDlg) {
      helpDlg = document.createElement('dialog');
      helpDlg.className = 'gf-shortcuts-dialog';
      helpDlg.setAttribute('aria-label', 'Keyboard shortcuts');
      const customRows = Object.entries(chords)
        .filter(([, v]) => typeof v === 'object' && v?.description)
        .map(([k, v]) => ({ keys: k, desc: v.description }));
      const all = [...builtinDesc, ...customRows];
      helpDlg.innerHTML =
        `<div class="gf-dialog-header"><h2>Keyboard shortcuts</h2>` +
        `<button type="button" class="gf-btn" data-gf-help-close>Close</button></div>` +
        `<div class="gf-dialog-body"><div class="gf-kv-list">` +
        all.map((r) => `<div class="gf-kv-row"><span>${escapeHtml(r.desc)}</span><kbd>${escapeHtml(r.keys)}</kbd></div>`).join('') +
        `</div></div>`;
      document.body.appendChild(helpDlg);
      helpDlg.querySelector('[data-gf-help-close]')?.addEventListener('click', () => helpDlg.close());
      helpDlg.addEventListener('click', (ev) => {
        if (ev.target === helpDlg) helpDlg.close();
      });
    }
    if (!helpDlg.open) helpDlg.showModal();
  };

  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const tag = e.target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) return;
    if (_activeMenuCleanup) return;

    if (e.key === '?' && enableHelpModal) {
      e.preventDefault();
      helpDlg?.open ? helpDlg.close() : openHelp();
      return;
    }

    const key = e.key.toLowerCase();
    const twoKey = prefix ? `${prefix} ${key}` : '';
    if (twoKey === 'd k') {
      e.preventDefault();
      prefix = '';
      document.querySelector('[data-gf-kiosk-toggle]')?.click();
      return;
    }
    const handler = (twoKey && chords[twoKey]) || chords[key];
    if (handler) {
      e.preventDefault();
      prefix = '';
      (typeof handler === 'function' ? handler : handler.onTrigger)?.(e);
      return;
    }
    if (key.length === 1) {
      prefix = key;
      window.clearTimeout(prefixTimer);
      prefixTimer = window.setTimeout(() => {
        prefix = '';
      }, 650);
    }
  });

  return { openHelp };
}

/* 10. Apache ECharts Saga Theme Helper */
export function getGrafanaEChartsTheme(mode = 'dark') {
  const dark = mode !== 'light';
  return {
    color: dark
      ? ['#73BF69', '#F2CC0C', '#5794F2', '#FF9830', '#F2495C', '#B877D9']
      : ['#56A64B', '#E0B400', '#3274D9', '#FF780A', '#E02F44', '#A352CC'],
    backgroundColor: 'transparent',
    textStyle: {
      fontFamily: "Inter, 'Inter Variable', sans-serif",
      color: dark ? 'rgba(204, 204, 220, 0.74)' : 'rgba(36, 41, 46, 0.78)',
    },
    grid: { top: 16, right: 12, bottom: 26, left: 44 },
    tooltip: {
      backgroundColor: dark ? '#22252b' : '#ffffff',
      borderColor: dark ? 'rgba(204, 204, 220, 0.16)' : 'rgba(36, 41, 46, 0.14)',
      textStyle: { color: dark ? '#ccccdc' : '#24292e', fontSize: 13 },
    },
  };
}
