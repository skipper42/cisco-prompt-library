/**
 * Cisco AI Prompt Navigator — Atlas Design Main Controller
 * Horizontal Atlas topbar, roving-tabindex Role tabs, single compact toolbar,
 * Filters popover, native <dialog> Builder drawer & Webex Feedback pipeline.
 */

import { ROLE_SHORT_LABELS, STORAGE_KEY_THEME, store } from './prompts-store.js?v=20261128b';
import { promptBuilder } from './prompt-builder.js?v=20261128b';
import { feedbackDialog } from './feedback.js?v=20261128b';
import { libraryManager } from './editor.js?v=20261128b';
import { hydrateIcons, icon } from './icons.js?v=20261128b';
import { copyToClipboard, escapeHtml, getBotMeta, openWebexBot, showToast } from './webex.js?v=20261128b';
import { initAnalytics, trackFilterApply, trackPromptEvent, trackRoleTab, trackSearch, trackThemeToggle, trackViewChange } from './analytics.js?v=20261128b';

const VIEW_META = {
  spotlight: {
    eyebrow: 'Account Executive Focus',
    title: 'Account Executive Spotlight',
    subtitle: ''
  },
  catalog: {
    eyebrow: 'Cisco Internal AI Workflows',
    title: 'Full Prompt Catalog',
    subtitle: 'Curated prompts across every Cisco role for MyAgent.'
  },
  pinned: {
    eyebrow: 'Saved Shortcuts',
    title: 'Pinned Prompts',
    subtitle: 'Quick access to prompts you starred for recurring workflows.'
  },
  library: {
    eyebrow: 'Local Customization',
    title: 'Prompt Library Manager',
    subtitle: 'Add, edit, export, or import custom prompts saved in your browser storage.'
  }
};

class App {
  constructor() {
    this.activeView = 'spotlight'; // 'spotlight' | 'catalog' | 'pinned' | 'library'
    this.selectedRole = 'all';
    this.selectedCategory = 'all';
    this.selectedConnectors = new Set();
    this.searchTerm = '';
  }

  async init() {
    hydrateIcons(document);
    this.setupThemeSync();
    initAnalytics();

    promptBuilder.init();
    feedbackDialog.init();
    libraryManager.init();

    await store.init();

    this.setupTopbarNav();
    this.setupSearchAndFilters();
    this.setupKeyboardShortcuts();

    store.subscribe(() => this.render());

    // Respect initial URL hash (#catalog, #pinned, #library, #spotlight)
    this.syncViewFromHash(false);
    window.addEventListener('hashchange', () => this.syncViewFromHash(true));

    this.render();
  }

  /* ========================================================================
     Atlas Dual-Theme Engine (OS sync + cross-tab storage sync)
     ======================================================================== */
  setupThemeSync() {
    const apply = () => {
      const theme = store.getTheme();
      document.documentElement.dataset.theme = theme;
      document.documentElement.style.colorScheme = theme;
      this.updateThemeToggleUI(theme);
    };

    apply();

    document.getElementById('theme-toggle-btn')?.addEventListener('click', () => {
      const next = store.getTheme() === 'dark' ? 'light' : 'dark';
      store.setTheme(next);
      this.updateThemeToggleUI(next);
      trackThemeToggle(next);
    });

    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
      if (!localStorage.getItem(STORAGE_KEY_THEME)) apply();
    });

    window.addEventListener('storage', (e) => {
      if (e.key === STORAGE_KEY_THEME || e.key === null) apply();
    });
  }

  updateThemeToggleUI(theme) {
    const btn = document.getElementById('theme-toggle-btn');
    const iconEl = document.getElementById('theme-icon');
    if (iconEl) iconEl.innerHTML = icon(theme === 'dark' ? 'sun' : 'moon', 17);
    if (btn) btn.setAttribute('aria-label', theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode');
  }

  /* ========================================================================
     Edge-to-Edge Horizontal Atlas Topbar Navigation
     ======================================================================== */
  setupTopbarNav() {
    document.querySelectorAll('a[data-view]').forEach(link => {
      link.addEventListener('click', (e) => {
        e.preventDefault();
        const view = link.getAttribute('data-view');
        const sourceUi = link.closest('#mobile-nav-panel') ? 'mobile_menu' : 'topbar';
        this.setMobileMenuOpen(false);
        this.navigateTo(view, sourceUi);
      });
    });

    document.getElementById('suggest-prompt-btn')?.addEventListener('click', (e) => {
      feedbackDialog.openSuggestion(e.currentTarget, 'topbar');
    });

    document.getElementById('mobile-suggest-btn')?.addEventListener('click', (e) => {
      this.setMobileMenuOpen(false);
      feedbackDialog.openSuggestion(document.getElementById('mobile-menu-btn') || e.currentTarget, 'mobile_menu');
    });

    document.getElementById('mobile-menu-btn')?.addEventListener('click', () => {
      const panel = document.getElementById('mobile-nav-panel');
      this.setMobileMenuOpen(Boolean(panel?.hidden));
    });

    document.getElementById('mobile-nav-backdrop')?.addEventListener('click', () => {
      this.setMobileMenuOpen(false);
    });
  }

  setMobileMenuOpen(open) {
    const panel = document.getElementById('mobile-nav-panel');
    const backdrop = document.getElementById('mobile-nav-backdrop');
    const btn = document.getElementById('mobile-menu-btn');
    const iconEl = document.getElementById('mobile-menu-icon');
    const labelEl = document.getElementById('mobile-menu-label');
    if (!panel || !btn) return;

    panel.hidden = !open;
    if (backdrop) backdrop.hidden = !open;
    btn.setAttribute('aria-expanded', String(open));
    btn.setAttribute('aria-label', open ? 'Close navigation menu' : 'Open navigation menu');
    if (iconEl) iconEl.innerHTML = icon(open ? 'x' : 'menu', 17);
    if (labelEl) labelEl.textContent = open ? 'Close' : 'Menu';
  }

  syncViewFromHash(shouldRender) {
    const raw = window.location.hash.replace('#', '').trim().toLowerCase();
    if (['spotlight', 'catalog', 'pinned', 'library'].includes(raw)) {
      this.activeView = raw;
      if (shouldRender) this.render();
    }
  }

  navigateTo(view, sourceUi = 'topbar') {
    this.activeView = view;
    this.selectedCategory = 'all';
    this.selectedConnectors.clear();
    if (view !== 'catalog') this.selectedRole = 'all';
    this.closeFiltersPopover();
    if (window.location.hash !== `#${view}`) {
      history.replaceState(null, '', `#${view}`);
    }
    trackViewChange(view, sourceUi);
    this.render();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  /* ========================================================================
     Single Compact Toolbar: Segmented Bot Switch, Pill Search & Filters Popover
     ======================================================================== */
  setupSearchAndFilters() {
    const searchInput = document.getElementById('global-search-input');
    const clearBtn = document.getElementById('clear-search-btn');

    searchInput?.addEventListener('input', (e) => {
      this.searchTerm = e.target.value.toLowerCase().trim();
      clearBtn?.classList.toggle('visible', Boolean(this.searchTerm));
      trackSearch(this.searchTerm);
      this.render();
    });

    clearBtn?.addEventListener('click', () => {
      if (!searchInput) return;
      searchInput.value = '';
      this.searchTerm = '';
      clearBtn.classList.remove('visible');
      searchInput.focus();
      this.render();
    });

    // Filters Popover
    const popoverBtn = document.getElementById('filters-popover-btn');
    const popover = document.getElementById('filters-popover');

    popoverBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = !popover.classList.contains('open');
      popover.classList.toggle('open', willOpen);
      popoverBtn.setAttribute('aria-expanded', String(willOpen));
    });

    document.addEventListener('click', (e) => {
      if (!popover?.classList.contains('open')) return;
      if (!popover.contains(e.target) && !popoverBtn.contains(e.target)) {
        this.closeFiltersPopover();
      }
    });

    document.getElementById('category-filter-select')?.addEventListener('change', (e) => {
      this.selectedCategory = e.target.value;
      if (this.selectedCategory !== 'all') trackFilterApply('category_filter', this.selectedCategory);
      this.render();
    });

    const resetAll = () => {
      this.selectedCategory = 'all';
      this.selectedConnectors.clear();
      this.searchTerm = '';
      if (searchInput) searchInput.value = '';
      clearBtn?.classList.remove('visible');
      this.closeFiltersPopover();
      this.render();
    };

    document.getElementById('toolbar-reset-btn')?.addEventListener('click', resetAll);
    document.getElementById('popover-reset-btn')?.addEventListener('click', () => {
      this.selectedCategory = 'all';
      this.selectedConnectors.clear();
      this.render();
    });
  }

  closeFiltersPopover() {
    document.getElementById('filters-popover')?.classList.remove('open');
    document.getElementById('filters-popover-btn')?.setAttribute('aria-expanded', 'false');
  }

  setupKeyboardShortcuts() {
    document.addEventListener('keydown', (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        const target = this.activeView === 'library'
          ? document.getElementById('library-search-input')
          : document.getElementById('global-search-input');
        target?.focus();
        target?.select();
        return;
      }

      if (e.key === 'Escape') {
        if (!document.getElementById('mobile-nav-panel')?.hidden) {
          this.setMobileMenuOpen(false);
        }
        if (document.getElementById('filters-popover')?.classList.contains('open')) {
          this.closeFiltersPopover();
        }
      }
    });
  }

  /* ========================================================================
     Rendering Pipeline
     ======================================================================== */
  render() {
    const allPrompts = store.getAllPrompts();
    const pinnedCount = store.getPinnedCount();

    // Sync desktop & mobile nav active state + pinned badges
    document.querySelectorAll('a[data-view]:not(.atlas-wordmark)').forEach(a => {
      if (a.getAttribute('data-view') === this.activeView) {
        a.setAttribute('aria-current', 'page');
      } else {
        a.removeAttribute('aria-current');
      }
    });

    ['nav-pinned-count', 'mobile-pinned-count'].forEach(id => {
      const badge = document.getElementById(id);
      if (badge) {
        badge.textContent = String(pinnedCount);
        badge.hidden = pinnedCount === 0;
      }
    });

    document.getElementById('kpi-total').textContent = String(allPrompts.length);
    document.getElementById('kpi-pinned').textContent = String(pinnedCount);

    const catalogPanel = document.getElementById('view-catalog');
    const libraryPanel = document.getElementById('view-library');

    if (this.activeView === 'library') {
      catalogPanel.hidden = true;
      libraryPanel.hidden = false;
      this.renderPageHeader();
      const shown = libraryManager.renderTable();
      document.getElementById('kpi-showing').textContent = String(shown);
      return;
    }

    catalogPanel.hidden = false;
    libraryPanel.hidden = true;

    this.renderRoleTabs(allPrompts);
    const basePrompts = this.getViewBasePrompts(allPrompts);
    this.renderFilterPopoverFacets(basePrompts);
    const filtered = this.applyActiveFilters(basePrompts);

    document.getElementById('kpi-showing').textContent = String(filtered.length);
    this.renderPageHeader();
    this.renderActiveFilterChips();
    this.renderPromptsGrid(filtered);
  }

  renderPageHeader() {
    const meta = VIEW_META[this.activeView] || VIEW_META.catalog;
    const eyebrow = document.getElementById('page-eyebrow');
    const title = document.getElementById('view-title');
    const subtitle = document.getElementById('view-subtitle');

    if (this.activeView === 'catalog' && this.selectedRole !== 'all') {
      eyebrow.textContent = 'Role Catalog';
      title.textContent = ROLE_SHORT_LABELS[this.selectedRole] || this.selectedRole;
      subtitle.textContent = `Curated prompts tailored for ${this.selectedRole}.`;
      subtitle.hidden = false;
    } else {
      eyebrow.textContent = meta.eyebrow;
      title.textContent = meta.title;
      subtitle.textContent = meta.subtitle || '';
      subtitle.hidden = !meta.subtitle;
    }
  }

  renderRoleTabs(allPrompts) {
    const wrap = document.getElementById('role-tabs-wrap');
    const tablist = document.getElementById('role-tablist');
    if (!wrap || !tablist) return;

    if (this.activeView !== 'catalog') {
      wrap.hidden = true;
      return;
    }

    wrap.hidden = false;
    const roleCounts = new Map();
    allPrompts.forEach(p => {
      if (p.role && p.role !== 'Account Executive Spotlight') {
        roleCounts.set(p.role, (roleCounts.get(p.role) || 0) + 1);
      }
    });

    const entries = [
      { role: 'all', label: 'All Roles', count: allPrompts.length },
      ...Array.from(roleCounts.entries()).map(([role, count]) => ({
        role,
        label: ROLE_SHORT_LABELS[role] || role,
        count
      }))
    ];

    tablist.innerHTML = entries.map(e => {
      const selected = this.selectedRole === e.role;
      return `
        <button
          type="button"
          role="tab"
          aria-selected="${selected}"
          tabindex="${selected ? '0' : '-1'}"
          data-role="${escapeHtml(e.role)}"
        >
          <span>${escapeHtml(e.label)}</span>
          <span class="tab-count mono">${e.count}</span>
        </button>
      `;
    }).join('');

    const tabs = Array.from(tablist.querySelectorAll('[role="tab"]'));
    tabs.forEach((tab, idx) => {
      tab.addEventListener('click', () => {
        this.selectedRole = tab.getAttribute('data-role');
        this.selectedCategory = 'all';
        this.selectedConnectors.clear();
        trackRoleTab(this.selectedRole);
        this.render();
      });

      // Roving tabIndex keyboard navigation (ArrowLeft / ArrowRight / Home / End)
      tab.addEventListener('keydown', (e) => {
        let nextIdx = null;
        if (e.key === 'ArrowRight') nextIdx = (idx + 1) % tabs.length;
        else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + tabs.length) % tabs.length;
        else if (e.key === 'Home') nextIdx = 0;
        else if (e.key === 'End') nextIdx = tabs.length - 1;
        if (nextIdx !== null) {
          e.preventDefault();
          const nextTab = tabs[nextIdx];
          this.selectedRole = nextTab.getAttribute('data-role');
          this.selectedCategory = 'all';
          this.selectedConnectors.clear();
          this.render();
          document.querySelector(`#role-tablist [data-role="${CSS.escape(this.selectedRole)}"]`)?.focus();
        }
      });
    });
  }

  getViewBasePrompts(allPrompts) {
    if (this.activeView === 'spotlight') {
      return allPrompts.filter(p => store.isSpotlightPrompt(p));
    }
    if (this.activeView === 'pinned') {
      return allPrompts.filter(p => p.is_pinned);
    }
    if (this.activeView === 'catalog' && this.selectedRole !== 'all') {
      return allPrompts.filter(p => p.role === this.selectedRole);
    }
    return allPrompts;
  }

  applyActiveFilters(prompts) {
    return prompts.filter(p => {
      if (this.selectedCategory !== 'all' && p.category !== this.selectedCategory) {
        return false;
      }
      if (this.selectedConnectors.size > 0) {
        const pConns = new Set(Array.isArray(p.connectors) ? p.connectors : []);
        if (!Array.from(this.selectedConnectors).some(c => pConns.has(c))) return false;
      }
      if (this.searchTerm) {
        const q = this.searchTerm;
        const hit =
          (p.title && p.title.toLowerCase().includes(q)) ||
          (p.description && p.description.toLowerCase().includes(q)) ||
          (p.category && p.category.toLowerCase().includes(q)) ||
          (p.role && p.role.toLowerCase().includes(q)) ||
          (Array.isArray(p.connectors) && p.connectors.some(c => c.toLowerCase().includes(q))) ||
          (Array.isArray(p.tags) && p.tags.some(t => t.toLowerCase().includes(q)));
        if (!hit) return false;
      }
      return true;
    });
  }

  renderFilterPopoverFacets(basePrompts) {
    const catSelect = document.getElementById('category-filter-select');
    const connGrid = document.getElementById('connector-filter-grid');
    if (!catSelect || !connGrid) return;

    const categories = Array.from(new Set(basePrompts.map(p => p.category).filter(Boolean))).sort();
    if (this.selectedCategory !== 'all' && !categories.includes(this.selectedCategory)) {
      this.selectedCategory = 'all';
    }

    catSelect.innerHTML = `<option value="all">All Categories (${categories.length})</option>` +
      categories.map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
    catSelect.value = this.selectedCategory;

    const connectorCounts = new Map();
    basePrompts.forEach(p => {
      if (Array.isArray(p.connectors)) {
        p.connectors.forEach(c => connectorCounts.set(c, (connectorCounts.get(c) || 0) + 1));
      }
    });

    const sortedConns = Array.from(connectorCounts.entries()).sort((a, b) => b[1] - a[1]);
    connGrid.innerHTML = sortedConns.map(([name, count]) => `
      <button
        type="button"
        class="facet-chip"
        aria-pressed="${this.selectedConnectors.has(name)}"
        data-connector="${escapeHtml(name)}"
      >
        <span>${escapeHtml(name)}</span>
        <span class="mono" style="opacity:0.7;">${count}</span>
      </button>
    `).join('');

    connGrid.querySelectorAll('.facet-chip').forEach(chip => {
      chip.addEventListener('click', () => {
        const name = chip.getAttribute('data-connector');
        if (this.selectedConnectors.has(name)) {
          this.selectedConnectors.delete(name);
        } else {
          this.selectedConnectors.add(name);
          trackFilterApply('connector_filter', name);
        }
        this.render();
      });
    });

    const popoverCount = (this.selectedCategory !== 'all' ? 1 : 0) + this.selectedConnectors.size;
    const badge = document.getElementById('filters-active-badge');
    if (badge) badge.textContent = popoverCount > 0 ? String(popoverCount) : '';

    const hasAny = popoverCount > 0 || Boolean(this.searchTerm);
    const resetBtn = document.getElementById('toolbar-reset-btn');
    if (resetBtn) resetBtn.hidden = !hasAny;
  }

  renderActiveFilterChips() {
    const bar = document.getElementById('active-filters-bar');
    if (!bar) return;

    const chips = [];
    if (this.selectedCategory !== 'all') {
      chips.push({ type: 'category', value: this.selectedCategory, label: `Category: ${this.selectedCategory}` });
    }
    for (const c of this.selectedConnectors) {
      chips.push({ type: 'connector', value: c, label: `Connector: ${c}` });
    }
    if (this.searchTerm) {
      chips.push({ type: 'search', value: this.searchTerm, label: `Search: "${this.searchTerm}"` });
    }

    bar.innerHTML = chips.map(ch => `
      <span class="active-token">
        <span>${escapeHtml(ch.label)}</span>
        <button type="button" data-remove-type="${ch.type}" data-remove-val="${escapeHtml(ch.value)}" aria-label="Remove ${escapeHtml(ch.label)}">
          ${icon('x', 12)}
        </button>
      </span>
    `).join('');

    bar.querySelectorAll('button[data-remove-type]').forEach(btn => {
      btn.addEventListener('click', () => {
        const type = btn.getAttribute('data-remove-type');
        const val = btn.getAttribute('data-remove-val');
        if (type === 'category') this.selectedCategory = 'all';
        if (type === 'connector') this.selectedConnectors.delete(val);
        if (type === 'search') {
          this.searchTerm = '';
          const input = document.getElementById('global-search-input');
          if (input) input.value = '';
          document.getElementById('clear-search-btn')?.classList.remove('visible');
        }
        this.render();
      });
    });
  }

  renderPromptsGrid(prompts) {
    const grid = document.getElementById('prompts-grid');
    if (!grid) return;

    if (prompts.length === 0) {
      const isPinnedEmpty = this.activeView === 'pinned' && !this.searchTerm && this.selectedCategory === 'all' && this.selectedConnectors.size === 0;
      grid.innerHTML = `
        <div class="empty-state">
          <div class="empty-icon">${icon(isPinnedEmpty ? 'star' : 'searchX', 20)}</div>
          <h3>${isPinnedEmpty ? 'No pinned prompts yet' : 'No matching prompts'}</h3>
          <p>${isPinnedEmpty
            ? 'Star any prompt card to keep it handy here for recurring Cisco AI workflows.'
            : 'Try clearing a filter or broadening your search term.'}</p>
          <button class="btn btn-secondary" id="empty-action-btn" type="button">
            ${isPinnedEmpty ? 'Browse Full Catalog' : 'Reset Filters'}
          </button>
        </div>
      `;
      document.getElementById('empty-action-btn')?.addEventListener('click', () => {
        if (isPinnedEmpty) this.navigateTo('catalog');
        else document.getElementById('toolbar-reset-btn')?.click();
      });
      return;
    }

    grid.innerHTML = prompts.map(p => this.renderPromptCard(p)).join('');

    grid.querySelectorAll('.prompt-card').forEach(card => {
      const id = card.getAttribute('data-id');
      const prompt = store.getPromptById(id);
      if (!prompt) return;

      card.addEventListener('click', () => promptBuilder.open(prompt, card));

      card.querySelector('.pin-btn')?.addEventListener('click', (e) => {
        e.stopPropagation();
        const pinned = store.togglePin(prompt.id);
        trackPromptEvent('prompt_pin', prompt, pinned ? 'card_pin' : 'card_unpin');
        showToast(pinned ? 'Pinned to favorites.' : 'Removed from pinned.', 'info', 1800);
      });

      card.querySelector('.use-prompt-btn')?.addEventListener('click', (e) => {
        e.stopPropagation();
        promptBuilder.open(prompt, e.currentTarget);
      });

      card.querySelector('.quick-copy-btn')?.addEventListener('click', async (e) => {
        e.stopPropagation();
        const ok = await copyToClipboard(prompt.template);
        if (ok) trackPromptEvent('prompt_copy', prompt, 'card', { was_customized: 'no' });
        showToast(ok ? 'Prompt copied to clipboard.' : 'Copy failed.', ok ? 'success' : 'error');
      });

      card.querySelector('.quick-webex-btn')?.addEventListener('click', async (e) => {
        e.stopPropagation();
        await copyToClipboard(prompt.template);
        trackPromptEvent('prompt_webex_launch', prompt, 'card', { was_customized: 'no' });
        openWebexBot();
        const bot = getBotMeta();
        showToast(`Copied! Opening Webex (${bot.name}) — press Paste`, 'success', 3800);
      });

      card.querySelector('.quick-feedback-btn')?.addEventListener('click', (e) => {
        e.stopPropagation();
        feedbackDialog.openForPrompt(prompt, e.currentTarget, 'card');
      });
    });
  }

  renderPromptCard(p) {
    const bot = getBotMeta();
    const connectors = Array.isArray(p.connectors) && p.connectors.length > 0
      ? `<div class="card-connectors">${p.connectors.map(c => `<span class="connector-tag mono">${escapeHtml(c)}</span>`).join('')}</div>`
      : '';

    return `
      <article class="prompt-card" data-id="${escapeHtml(p.id)}" tabindex="0">
        <div>
          <div class="card-head">
            <div class="card-pills">
              <span class="cat-pill" title="${escapeHtml(p.category || 'General')}">${escapeHtml(p.category || 'General')}</span>
            </div>
            <button class="pin-btn ${p.is_pinned ? 'pinned' : ''}" type="button" title="${p.is_pinned ? 'Unpin prompt' : 'Pin prompt'}" aria-label="${p.is_pinned ? 'Unpin prompt' : 'Pin prompt'}">
              ${icon('star', 16, '', p.is_pinned ? 'currentColor' : 'none')}
            </button>
          </div>

          <div class="card-body">
            <h2 class="card-title">${escapeHtml(p.title)}</h2>
            <p class="card-desc">${escapeHtml(p.description || '')}</p>
            ${connectors}
          </div>
        </div>

        <div class="card-footer">
          <button class="btn btn-primary use-prompt-btn" type="button">
            ${icon('play', 12, '', 'currentColor')}
            <span>Customize</span>
          </button>

          <div class="card-actions">
            <button class="btn btn-secondary btn-icon quick-copy-btn" type="button" title="Copy raw prompt" aria-label="Copy prompt">
              ${icon('copy', 14)}
            </button>
            <button class="btn btn-secondary btn-icon quick-webex-btn" type="button" title="Copy &amp; open Webex (${escapeHtml(bot.name)})" aria-label="Copy and open Webex">
              ${icon('send', 14)}
            </button>
            <button class="btn btn-secondary btn-icon quick-feedback-btn" type="button" title="Send feedback on this prompt" aria-label="Send feedback on ${escapeHtml(p.title)}">
              ${icon('messageSquare', 14)}
            </button>
          </div>
        </div>
      </article>
    `;
  }
}

document.addEventListener('DOMContentLoaded', () => {
  const app = new App();
  app.init();
});
