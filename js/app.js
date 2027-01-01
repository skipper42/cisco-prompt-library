/**
 * Cisco AI Prompt Navigator — Grafana 12.4 Saga Application Controller
 * Dockable 300px MegaMenu, 2-level 48px SingleTopBar, $variable pills,
 * Ctrl+K Command Palette, right-click + iOS long-press ContextMenus,
 * ?kiosk mode, ? keyboard shortcuts, and 100% preserved D1 + GA4 telemetry.
 */

import { CANONICAL_ROLES, ROLE_SHORT_LABELS, store } from './prompts-store.js?v=20270101b';
import { promptBuilder } from './prompt-builder.js?v=20270101b';
import { feedbackDialog } from './feedback.js?v=20270101b';
import { libraryManager } from './editor.js?v=20270101b';
import { hydrateIcons, icon } from './icons.js?v=20270101b';
import { copyToClipboard, escapeHtml, openWebexBot, showToast } from './webex.js?v=20270101b';
import {
  initAnalytics,
  trackFilterApply,
  trackPromptEvent,
  trackRoleTab,
  trackSearch,
  trackThemeToggle,
  trackViewChange
} from './app-signals.js?v=20270101b';
import {
  bindContextMenus,
  bindDialogBackdrops,
  initCommandPalette,
  initGrafanaTheme,
  initKeyboardShortcuts,
  initKioskMode,
  initMegaMenu,
  initSortableTables,
  openMenuFromButton
} from './grafana-ui.js?v=20270101b';

const VIEW_META = {
  spotlight: {
    crumb: 'AE spotlight',
    title: 'Account executive spotlight'
  },
  catalog: {
    crumb: 'Prompt catalog',
    title: 'Prompt catalog'
  },
  pinned: {
    crumb: 'Pinned prompts',
    title: 'Pinned prompts'
  },
  library: {
    crumb: 'Library manager',
    title: 'Prompt library manager'
  }
};

class App {
  constructor() {
    this.activeView = 'spotlight';
    this.selectedRole = 'all';
    this.selectedCategory = 'all';
    this.selectedConnector = 'all';
    this.searchTerm = '';
    this.megaMenu = null;
    this.shortcuts = null;
  }

  async init() {
    hydrateIcons(document);
    initAnalytics();

    let themeBooted = false;
    initGrafanaTheme({
      storageKey: 'gf-theme',
      defaultMode: 'dark',
      onChange: (mode) => {
        const iconEl = document.getElementById('theme-icon');
        if (iconEl) iconEl.innerHTML = icon(mode === 'dark' ? 'sun' : 'moon', 16);
        if (themeBooted) trackThemeToggle(mode);
        themeBooted = true;
      }
    });

    this.megaMenu = initMegaMenu({
      dockKey: 'gf-nav-megamenu-docked',
      bookmarksKey: 'gf-nav-prompt-bookmarks'
    });
    initKioskMode('.gf-shell');
    bindDialogBackdrops();
    initSortableTables();

    promptBuilder.init();
    feedbackDialog.init();
    libraryManager.init();

    await store.init();

    this.setupNavigation();
    this.setupFilters();
    this.setupContextMenus();
    this.setupCommandPalette();
    this.setupShortcuts();

    store.subscribe(() => this.render());

    this.syncViewFromHash(false);
    window.addEventListener('hashchange', () => this.syncViewFromHash(true));
    this.render();
  }

  setupNavigation() {
    document.addEventListener('click', (e) => {
      const navEl = e.target.closest?.('[data-nav]');
      if (navEl) {
        e.preventDefault();
        const nextView = navEl.getAttribute('data-nav');
        if (nextView === 'catalog') this.selectedRole = 'all';
        this.setView(nextView, true, 'nav');
        return;
      }

      const roleEl = e.target.closest?.('[data-role-nav]');
      if (roleEl) {
        e.preventDefault();
        const role = roleEl.getAttribute('data-role-nav');
        this.selectedRole = role || 'all';
        window.history.replaceState(null, '', `#role=${encodeURIComponent(this.selectedRole)}`);
        this.setView('catalog', false, 'role_tree');
        trackRoleTab(this.selectedRole);
        this.render();
        return;
      }
    });

    const openSuggest = (src) => (e) => {
      feedbackDialog.openSuggestion(e.currentTarget, src);
    };
    document.getElementById('suggest-prompt-btn')?.addEventListener('click', openSuggest('topbar'));
    document.getElementById('rail-suggest-btn')?.addEventListener('click', openSuggest('megamenu'));
  }

  setupFilters() {
    const searchInput = document.getElementById('global-search-input');
    const categorySel = document.getElementById('category-filter-select');
    const connectorSel = document.getElementById('connector-filter-select');
    const clearCatBtn = document.getElementById('clear-category-btn');
    const clearConnBtn = document.getElementById('clear-connector-btn');
    const resetBtn = document.getElementById('toolbar-reset-btn');

    searchInput?.addEventListener('input', (e) => {
      this.searchTerm = e.target.value;
      libraryManager.setSearchTerm(this.searchTerm);
      trackSearch(this.searchTerm);
      this.render();
    });

    categorySel?.addEventListener('change', (e) => {
      this.selectedCategory = e.target.value || 'all';
      trackFilterApply('category', this.selectedCategory);
      this.render();
    });

    connectorSel?.addEventListener('change', (e) => {
      this.selectedConnector = e.target.value || 'all';
      trackFilterApply('connector', this.selectedConnector);
      this.render();
    });

    clearCatBtn?.addEventListener('click', () => {
      this.selectedCategory = 'all';
      if (categorySel) categorySel.value = 'all';
      this.render();
    });

    clearConnBtn?.addEventListener('click', () => {
      this.selectedConnector = 'all';
      if (connectorSel) connectorSel.value = 'all';
      this.render();
    });

    resetBtn?.addEventListener('click', () => this.resetFilters());
  }

  resetFilters() {
    this.searchTerm = '';
    this.selectedCategory = 'all';
    this.selectedConnector = 'all';
    if (this.activeView === 'catalog') this.selectedRole = 'all';
    const searchInput = document.getElementById('global-search-input');
    const catSel = document.getElementById('category-filter-select');
    const connSel = document.getElementById('connector-filter-select');
    if (searchInput) searchInput.value = '';
    if (catSel) catSel.value = 'all';
    if (connSel) connSel.value = 'all';
    libraryManager.setSearchTerm('');
    this.render();
  }

  buildPromptMenuSpec(prompt, triggerEl = null) {
    const pinned = store.isPinned(prompt.id);
    return {
      header: {
        title: prompt.title,
        subtitle: ROLE_SHORT_LABELS[prompt.role] || prompt.role || 'General'
      },
      items: [
        {
          label: 'Customize & preview',
          icon: icon('sliders', 15),
          shortcut: 'o',
          onClick: () => promptBuilder.open(prompt, triggerEl)
        },
        {
          label: 'Copy raw prompt',
          icon: icon('copy', 15),
          shortcut: 'c',
          onClick: () => this.quickCopy(prompt, 'context_menu')
        },
        {
          label: 'Copy & open Webex',
          icon: icon('send', 15),
          shortcut: 'w',
          onClick: () => this.quickCopyAndWebex(prompt, 'context_menu')
        },
        { type: 'divider' },
        {
          label: pinned ? 'Unpin prompt' : 'Pin to favorites',
          icon: icon('star', 15),
          shortcut: 'p',
          active: pinned,
          onClick: () => this.togglePin(prompt, 'context_menu')
        },
        {
          label: 'Send feedback to Webex',
          icon: icon('messageSquare', 15),
          shortcut: 'f',
          onClick: () => feedbackDialog.openForPrompt(prompt, triggerEl, 'context_menu')
        }
      ]
    };
  }

  setupContextMenus() {
    bindContextMenus((target) => {
      const kind = target.dataset.gfContext;
      const id = target.dataset.promptId;
      if (!id) return null;
      const prompt = store.getPromptById(id);
      if (!prompt) return null;
      if (kind === 'prompt' || kind === 'library-row') {
        return this.buildPromptMenuSpec(prompt, target);
      }
      return null;
    });
  }

  setupCommandPalette() {
    initCommandPalette({
      dialogId: 'cmdDialog',
      getItems: () => {
        const navItems = [
          { label: 'Go to AE spotlight', category: 'View', onSelect: () => this.setView('spotlight', true, 'cmd_palette') },
          { label: 'Go to Prompt catalog', category: 'View', onSelect: () => { this.selectedRole = 'all'; this.setView('catalog', true, 'cmd_palette'); } },
          { label: 'Go to Pinned prompts', category: 'View', onSelect: () => this.setView('pinned', true, 'cmd_palette') },
          { label: 'Go to Library manager', category: 'View', onSelect: () => this.setView('library', true, 'cmd_palette') },
          { label: 'Suggest a new prompt', category: 'Action', onSelect: () => feedbackDialog.openSuggestion(null, 'cmd_palette') }
        ];
        const promptItems = store.getAllPrompts().map(p => ({
          label: p.title,
          subtitle: `${p.role || ''} ${p.category || ''} ${(p.connectors || []).join(' ')} ${(p.tags || []).join(' ')}`,
          category: ROLE_SHORT_LABELS[p.role] || p.role || 'Prompt',
          onSelect: () => promptBuilder.open(p)
        }));
        return [...navItems, ...promptItems];
      }
    });
  }

  setupShortcuts() {
    this.shortcuts = initKeyboardShortcuts({
      chords: {
        'g s': { description: 'Go to AE spotlight', onTrigger: () => this.setView('spotlight', true, 'shortcut') },
        'g c': { description: 'Go to Prompt catalog', onTrigger: () => { this.selectedRole = 'all'; this.setView('catalog', true, 'shortcut'); } },
        'g p': { description: 'Go to Pinned prompts', onTrigger: () => this.setView('pinned', true, 'shortcut') },
        'g l': { description: 'Go to Library manager', onTrigger: () => this.setView('library', true, 'shortcut') },
        '/': { description: 'Focus filter input', onTrigger: () => document.getElementById('global-search-input')?.focus() }
      }
    });

    document.getElementById('shortcuts-btn')?.addEventListener('click', () => {
      this.shortcuts?.openHelp();
    });
  }

  syncViewFromHash(track = false) {
    const hash = (window.location.hash || '').replace(/^#/, '');
    if (hash.startsWith('role=')) {
      this.selectedRole = decodeURIComponent(hash.slice(5)) || 'all';
      this.setView('catalog', false, 'hash', track);
      return;
    }
    const view = VIEW_META[hash] ? hash : 'spotlight';
    if (view === 'catalog') this.selectedRole = 'all';
    this.setView(view, false, 'hash', track);
  }

  setView(viewName, updateHash = true, sourceUi = 'nav', shouldTrack = true) {
    const valid = VIEW_META[viewName] ? viewName : 'spotlight';
    const changed = valid !== this.activeView;
    this.activeView = valid;

    if (updateHash && window.location.hash !== `#${valid}`) {
      window.history.replaceState(null, '', `#${valid}`);
    }
    if (shouldTrack && changed) {
      trackViewChange(valid, sourceUi);
    }
    this.render();
  }

  getFilteredPrompts() {
    const all = store.getAllPrompts();
    const q = this.searchTerm.trim().toLowerCase();

    return all.filter(p => {
      if (this.activeView === 'spotlight' && !store.isSpotlightPrompt(p)) return false;
      if (this.activeView === 'pinned' && !p.is_pinned) return false;
      if (this.activeView === 'catalog' && this.selectedRole !== 'all' && p.role !== this.selectedRole) return false;
      if (this.selectedCategory !== 'all' && (p.category || 'General') !== this.selectedCategory) return false;
      if (this.selectedConnector !== 'all') {
        const conns = Array.isArray(p.connectors) ? p.connectors : [];
        if (!conns.includes(this.selectedConnector)) return false;
      }
      if (q) {
        const hay = [
          p.title,
          p.description,
          p.role,
          p.category,
          ...(Array.isArray(p.connectors) ? p.connectors : []),
          ...(Array.isArray(p.tags) ? p.tags : [])
        ].join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  renderRoleTree(all) {
    const list = document.getElementById('navCatalogRoles');
    if (!list) return;

    const roles = CANONICAL_ROLES.filter(r => r !== 'Account Executive Spotlight');
    list.innerHTML = roles.map(role => {
      const count = all.filter(p => p.role === role).length;
      const shortLbl = ROLE_SHORT_LABELS[role] || role;
      const active = this.activeView === 'catalog' && this.selectedRole === role;
      const href = `#role=${encodeURIComponent(role)}`;
      return `
        <li class="gf-nav-row">
          <div class="gf-nav-link-wrap${active ? ' is-active' : ''}">
            <a class="gf-nav-link" href="${href}" data-role-nav="${escapeHtml(role)}"${active ? ' aria-current="page"' : ''}>
              <span>${escapeHtml(shortLbl)}</span>
              <span class="gf-nav-badge">${count}</span>
            </a>
          </div>
        </li>
      `;
    }).join('');
  }

  populateVariableSelects(all) {
    const catSel = document.getElementById('category-filter-select');
    const connSel = document.getElementById('connector-filter-select');
    if (!catSel || !connSel) return;

    const categories = Array.from(new Set(all.map(p => p.category || 'General'))).sort();
    const connectors = Array.from(new Set(all.flatMap(p => Array.isArray(p.connectors) ? p.connectors : []))).sort();

    catSel.innerHTML = `<option value="all">All</option>` +
      categories.map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
    catSel.value = categories.includes(this.selectedCategory) ? this.selectedCategory : 'all';

    connSel.innerHTML = `<option value="all">All</option>` +
      connectors.map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
    connSel.value = connectors.includes(this.selectedConnector) ? this.selectedConnector : 'all';

    const catFiltered = this.selectedCategory !== 'all';
    const connFiltered = this.selectedConnector !== 'all';
    document.getElementById('var-pill-category')?.classList.toggle('is-filtered', catFiltered);
    document.getElementById('var-pill-connector')?.classList.toggle('is-filtered', connFiltered);
    document.getElementById('clear-category-btn').hidden = !catFiltered;
    document.getElementById('clear-connector-btn').hidden = !connFiltered;
    document.getElementById('toolbar-reset-btn').hidden = !(catFiltered || connFiltered || this.searchTerm.trim() !== '');
  }

  async quickCopy(prompt, sourceUi = 'card') {
    const ok = await copyToClipboard(prompt.template || '');
    if (ok) {
      trackPromptEvent('prompt_copy', prompt, sourceUi, { was_customized: 'no' });
    }
    showToast(ok ? 'Prompt copied to clipboard.' : 'Failed to copy to clipboard.', ok ? 'success' : 'error');
  }

  async quickCopyAndWebex(prompt, sourceUi = 'card') {
    await copyToClipboard(prompt.template || '');
    trackPromptEvent('prompt_webex_launch', prompt, sourceUi, { was_customized: 'no' });
    openWebexBot();
    showToast('Copied! Opening Webex (MyAgent), press Paste.', 'success', 3800);
  }

  togglePin(prompt, sourceUi = 'card') {
    const pinned = store.togglePin(prompt.id);
    trackPromptEvent('prompt_pin', prompt, pinned ? `${sourceUi}_pin` : `${sourceUi}_unpin`);
    showToast(pinned ? 'Prompt pinned to favorites.' : 'Prompt unpinned.', 'info', 2000);
  }

  render() {
    const all = store.getAllPrompts();
    const spotlightCount = all.filter(p => store.isSpotlightPrompt(p)).length;
    const pinnedCount = store.getPinnedCount();

    // Update nav counts
    document.getElementById('count-spotlight').textContent = String(spotlightCount);
    document.getElementById('count-all').textContent = String(all.length);
    document.getElementById('count-pinned').textContent = String(pinnedCount);
    document.getElementById('count-library').textContent = String(all.length);

    // Sync active states in MegaMenu and Segmented control
    for (const v of Object.keys(VIEW_META)) {
      const wrap = document.getElementById(`nav-wrap-${v}`);
      const link = document.getElementById(`nav-${v}`);
      const isActive = v === this.activeView && !(v === 'catalog' && this.selectedRole !== 'all');
      const hasChild = v === 'catalog' && this.activeView === 'catalog' && this.selectedRole !== 'all';
      wrap?.classList.toggle('is-active', isActive);
      wrap?.classList.toggle('has-active-child', hasChild);
      if (link) {
        if (isActive) link.setAttribute('aria-current', 'page');
        else link.removeAttribute('aria-current');
      }
    }

    document.querySelectorAll('.gf-segmented button[data-nav]').forEach(btn => {
      btn.setAttribute('aria-pressed', String(btn.getAttribute('data-nav') === this.activeView));
    });

    this.renderRoleTree(all);
    this.populateVariableSelects(all);

    // Update Breadcrumbs & Page Title
    const meta = VIEW_META[this.activeView];
    const roleSuffix = this.activeView === 'catalog' && this.selectedRole !== 'all'
      ? ` · ${ROLE_SHORT_LABELS[this.selectedRole] || this.selectedRole}`
      : '';
    document.getElementById('breadcrumb-current').textContent = `${meta.crumb}${roleSuffix}`;
    document.getElementById('view-title').textContent = `${meta.title}${roleSuffix}`;

    const isLibrary = this.activeView === 'library';
    document.getElementById('view-catalog').hidden = isLibrary;
    document.getElementById('view-library').hidden = !isLibrary;

    let showing = 0;
    if (isLibrary) {
      showing = libraryManager.renderTable();
    } else {
      const filtered = this.getFilteredPrompts();
      showing = filtered.length;
      this.renderPromptCards(filtered);
    }

    document.getElementById('kpi-showing').textContent = String(showing);
    document.getElementById('kpi-total').textContent = String(all.length);
    document.getElementById('kpi-pinned').textContent = String(pinnedCount);
  }

  renderPromptCards(prompts) {
    const grid = document.getElementById('prompts-grid');
    if (!grid) return;

    if (prompts.length === 0) {
      const isPinnedEmpty = this.activeView === 'pinned' && !this.searchTerm && this.selectedCategory === 'all' && this.selectedConnector === 'all';
      grid.innerHTML = `
        <div class="gf-panel" style="grid-column: 1 / -1;">
          <div class="gf-state-box">
            <strong>${isPinnedEmpty ? 'No pinned prompts yet' : 'No matching prompts found'}</strong>
            <span>${
              isPinnedEmpty
                ? 'Click the star icon on any prompt card to save your recurring MyAgent workflows here.'
                : 'Try adjusting your search query, $category, or $connector filter.'
            }</span>
            ${
              isPinnedEmpty
                ? '<button type="button" class="gf-btn gf-btn--primary" data-nav="spotlight">Browse AE spotlight</button>'
                : '<button type="button" class="gf-btn" id="empty-reset-btn">Clear filters</button>'
            }
          </div>
        </div>
      `;
      document.getElementById('empty-reset-btn')?.addEventListener('click', () => this.resetFilters());
      return;
    }

    grid.innerHTML = prompts.map(p => {
      const roleShort = ROLE_SHORT_LABELS[p.role] || p.role || 'General';
      const connectors = Array.isArray(p.connectors) && p.connectors.length > 0
        ? p.connectors.slice(0, 4).map(c => `<span class="connector-tag gf-mono">${escapeHtml(c)}</span>`).join('')
        : '';
      const customBadge = p.is_custom ? '<span class="custom-tag">Custom</span>' : '';
      const pinFill = p.is_pinned ? 'currentColor' : 'none';

      return `
        <article class="gf-card gf-card--interactive prompt-card" data-gf-context="prompt" data-prompt-id="${escapeHtml(p.id)}" tabindex="0">
          <div class="prompt-card-top">
            <div class="prompt-card-meta-row">
              <span class="prompt-role-badge">${escapeHtml(roleShort)}</span>
              ${customBadge}
            </div>
            <div class="prompt-card-tools">
              <button type="button" class="gf-icon-btn pin-btn${p.is_pinned ? ' pinned' : ''}" data-action="pin" title="${p.is_pinned ? 'Unpin prompt' : 'Pin prompt'}" aria-label="${p.is_pinned ? 'Unpin prompt' : 'Pin prompt'}" aria-pressed="${p.is_pinned}">
                ${icon('star', 15, '', pinFill)}
              </button>
              <button type="button" class="gf-icon-btn" data-action="menu" title="Prompt actions (right-click)" aria-label="Prompt actions">⋮</button>
            </div>
          </div>

          <h2 class="prompt-card-title">${escapeHtml(p.title)}</h2>
          <p class="prompt-card-desc">${escapeHtml(p.description || '')}</p>

          ${connectors ? `<div class="prompt-card-connectors">${connectors}</div>` : ''}

          <div class="prompt-card-footer">
            <button type="button" class="gf-btn gf-btn--primary" data-action="open">
              ${icon('sliders', 14)}
              <span>Customize</span>
            </button>
            <div class="prompt-card-actions">
              <button type="button" class="gf-btn" data-action="copy" title="Copy raw prompt">
                ${icon('copy', 14)}
                <span>Copy</span>
              </button>
              <button type="button" class="gf-icon-btn" data-action="webex" title="Copy and open MyAgent in Webex" aria-label="Copy and open MyAgent in Webex">
                ${icon('send', 15)}
              </button>
            </div>
          </div>
        </article>
      `;
    }).join('');

    grid.querySelectorAll('.prompt-card').forEach(card => {
      const id = card.getAttribute('data-prompt-id');
      const prompt = store.getPromptById(id);
      if (!prompt) return;

      card.addEventListener('click', (e) => {
        const actionBtn = e.target.closest?.('[data-action]');
        if (actionBtn) {
          e.stopPropagation();
          const act = actionBtn.getAttribute('data-action');
          if (act === 'open') promptBuilder.open(prompt, actionBtn);
          else if (act === 'copy') this.quickCopy(prompt, 'card');
          else if (act === 'webex') this.quickCopyAndWebex(prompt, 'card');
          else if (act === 'pin') this.togglePin(prompt, 'card');
          else if (act === 'menu') openMenuFromButton(actionBtn, this.buildPromptMenuSpec(prompt, actionBtn));
          return;
        }
        promptBuilder.open(prompt, card);
      });

      card.addEventListener('keydown', (e) => {
        if ((e.key === 'Enter' || e.key === ' ') && e.target === card) {
          e.preventDefault();
          promptBuilder.open(prompt, card);
        }
      });
    });
  }
}

document.addEventListener('DOMContentLoaded', () => {
  const app = new App();
  app.init();
});
