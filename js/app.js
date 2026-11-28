/**
 * Cisco AI Prompt Navigator — Elevated Cisco Magnetic / OneCD UI Controller (v2)
 * Hybrid Collapsible Left Rail (+ Collapsed SCC Flyout + Mobile Drawer),
 * Frosted Filters Popover, Native <dialog> Builder & Feedback, and 100% Intact GA4 Telemetry.
 */

import { ROLE_SHORT_LABELS, STORAGE_KEY_THEME, store } from './prompts-store.js?v=20261128e';
import { promptBuilder } from './prompt-builder.js?v=20261128e';
import { feedbackDialog } from './feedback.js?v=20261128e';
import { libraryManager } from './editor.js?v=20261128e';
import { hydrateIcons, icon } from './icons.js?v=20261128e';
import { copyToClipboard, escapeHtml, getBotMeta, openWebexBot, showToast } from './webex.js?v=20261128e';
import { initAnalytics, trackFilterApply, trackPromptEvent, trackRoleTab, trackSearch, trackThemeToggle, trackViewChange } from './app-signals.js?v=20261128e';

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
    this.catalogAccordionOpen = true;
    this.flyoutCloseTimer = null;
  }

  async init() {
    hydrateIcons(document);
    this.setupThemeSync();
    initAnalytics();

    promptBuilder.init();
    feedbackDialog.init();
    libraryManager.init();

    await store.init();

    this.setupScrollHeader();
    this.setupRail();
    this.setupSearchAndFilters();
    this.setupKeyboardShortcuts();

    store.subscribe(() => this.render());

    this.syncViewFromHash(false);
    window.addEventListener('hashchange', () => this.syncViewFromHash(true));
    this.render();
  }

  setupScrollHeader() {
    const topbar = document.getElementById('topbar');
    if (!topbar) return;
    window.addEventListener('scroll', () => {
      topbar.classList.toggle('is-scrolled', window.scrollY > 8);
    }, { passive: true });
  }

  setupThemeSync() {
    const apply = () => {
      const theme = store.getTheme();
      store.setTheme(theme);
      this.updateThemeToggleUI(theme);
    };
    apply();

    document.getElementById('theme-toggle-btn')?.addEventListener('click', () => {
      const next = store.getTheme() === 'dark' ? 'light' : 'dark';
      store.setTheme(next);
      this.updateThemeToggleUI(next);
      trackThemeToggle(next);
    });

    window.addEventListener('storage', (e) => {
      if (e.key === STORAGE_KEY_THEME || e.key === null) apply();
    });
  }

  updateThemeToggleUI(theme) {
    const btn = document.getElementById('theme-toggle-btn');
    const iconEl = document.getElementById('theme-icon');
    if (iconEl) iconEl.innerHTML = icon(theme === 'dark' ? 'sun' : 'moon', 16);
    if (btn) btn.setAttribute('aria-label', theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode');
  }

  /* ========================================================================
     Hybrid Collapsible Magnetic Left Rail + Floating SCC Flyout + Mobile Drawer
     ======================================================================== */
  setupRail() {
    const shell = document.getElementById('workspace-shell');
    const collapseBtn = document.getElementById('rail-collapse-btn');
    const collapseIcon = document.getElementById('rail-collapse-icon');
    const mobileBtn = document.getElementById('mobile-menu-btn');
    const mobileIcon = document.getElementById('mobile-menu-icon');
    const mobileLabel = document.getElementById('mobile-menu-label');
    const backdrop = document.getElementById('rail-backdrop');
    const catalogBtn = document.getElementById('nav-catalog');
    const flyout = document.getElementById('rail-catalog-flyout');

    const applyCollapsed = (collapsed) => {
      shell.classList.toggle('rail-collapsed', collapsed);
      if (collapseIcon) collapseIcon.innerHTML = icon(collapsed ? 'panelLeftOpen' : 'panelLeftClose', 16);
      if (collapseBtn) collapseBtn.title = collapsed ? 'Expand navigation rail' : 'Collapse navigation rail';
      if (!collapsed) this.closeFlyout();
    };

    applyCollapsed(store.getRailCollapsed());

    collapseBtn?.addEventListener('click', () => {
      const next = !shell.classList.contains('rail-collapsed');
      store.setRailCollapsed(next);
      applyCollapsed(next);
    });

    const setMobileRail = (open) => {
      shell.classList.toggle('mobile-rail-open', open);
      backdrop.classList.toggle('active', open);
      mobileBtn?.setAttribute('aria-expanded', String(open));
      mobileBtn?.setAttribute('aria-label', open ? 'Close navigation menu' : 'Open navigation menu');
      if (mobileIcon) mobileIcon.innerHTML = icon(open ? 'x' : 'menu', 16);
      if (mobileLabel) mobileLabel.textContent = open ? 'Close' : 'Menu';
    };
    this.closeMobileRail = () => setMobileRail(false);

    mobileBtn?.addEventListener('click', () => {
      setMobileRail(!shell.classList.contains('mobile-rail-open'));
    });
    backdrop?.addEventListener('click', () => setMobileRail(false));

    const navSource = () => (window.innerWidth <= 900 ? 'mobile_menu' : 'left_rail');

    document.getElementById('brand-home-btn')?.addEventListener('click', () => {
      this.navigateTo('spotlight', 'all', 'topbar');
    });

    document.getElementById('nav-spotlight')?.addEventListener('click', () => this.navigateTo('spotlight', 'all', navSource()));
    document.getElementById('nav-pinned')?.addEventListener('click', () => this.navigateTo('pinned', 'all', navSource()));
    document.getElementById('nav-library')?.addEventListener('click', () => this.navigateTo('library', 'all', navSource()));

    document.getElementById('suggest-prompt-btn')?.addEventListener('click', (e) => {
      feedbackDialog.openSuggestion(e.currentTarget, 'topbar');
    });

    document.getElementById('mobile-suggest-btn')?.addEventListener('click', (e) => {
      setMobileRail(false);
      feedbackDialog.openSuggestion(mobileBtn || e.currentTarget, 'mobile_menu');
    });

    // Catalog parent button: inline accordion when expanded, floating SCC flyout when collapsed
    catalogBtn?.addEventListener('click', (e) => {
      const isCollapsedDesktop = shell.classList.contains('rail-collapsed') && window.innerWidth > 900;
      if (isCollapsedDesktop) {
        e.stopPropagation();
        clearTimeout(this.flyoutCloseTimer);
        this.openFlyout(catalogBtn);
        return;
      }

      if (this.activeView !== 'catalog') {
        this.catalogAccordionOpen = true;
        this.navigateTo('catalog', 'all', navSource());
      } else {
        this.catalogAccordionOpen = !this.catalogAccordionOpen;
        this.syncRailAccordion();
      }
    });

    catalogBtn?.addEventListener('mouseenter', () => {
      if (shell.classList.contains('rail-collapsed') && window.innerWidth > 900) {
        clearTimeout(this.flyoutCloseTimer);
        this.openFlyout(catalogBtn);
      }
    });
    catalogBtn?.addEventListener('mouseleave', () => {
      if (shell.classList.contains('rail-collapsed')) this.scheduleFlyoutClose();
    });
    flyout?.addEventListener('mouseenter', () => clearTimeout(this.flyoutCloseTimer));
    flyout?.addEventListener('mouseleave', () => this.scheduleFlyoutClose());

    document.addEventListener('click', (e) => {
      if (!flyout.classList.contains('open')) return;
      if (!flyout.contains(e.target) && !catalogBtn.contains(e.target)) this.closeFlyout();
    });
  }

  openFlyout(anchorEl) {
    const flyout = document.getElementById('rail-catalog-flyout');
    if (!flyout || !anchorEl) return;
    const rect = anchorEl.getBoundingClientRect();
    const maxTop = window.innerHeight - 320;
    flyout.style.top = `${Math.max(66, Math.min(rect.top, maxTop))}px`;
    flyout.classList.add('open');
  }

  closeFlyout() {
    document.getElementById('rail-catalog-flyout')?.classList.remove('open');
  }

  scheduleFlyoutClose() {
    clearTimeout(this.flyoutCloseTimer);
    this.flyoutCloseTimer = setTimeout(() => this.closeFlyout(), 180);
  }

  syncRailAccordion() {
    const subnav = document.getElementById('rail-catalog-subnav');
    const btn = document.getElementById('nav-catalog');
    if (!subnav || !btn) return;
    subnav.classList.toggle('collapsed', !this.catalogAccordionOpen);
    btn.setAttribute('aria-expanded', String(this.catalogAccordionOpen));
  }

  syncViewFromHash(shouldRender) {
    const raw = window.location.hash.replace('#', '').trim().toLowerCase();
    if (['spotlight', 'catalog', 'pinned', 'library'].includes(raw)) {
      this.activeView = raw;
      if (shouldRender) this.render();
    }
  }

  navigateTo(view, role = 'all', sourceUi = 'left_rail') {
    this.activeView = view;
    if (view === 'catalog') {
      this.selectedRole = role;
      this.catalogAccordionOpen = true;
    } else {
      this.selectedRole = 'all';
    }
    this.selectedCategory = 'all';
    this.selectedConnectors.clear();
    this.closeFlyout();
    this.closeFiltersPopover();
    this.closeMobileRail?.();
    if (window.location.hash !== `#${view}`) {
      history.replaceState(null, '', `#${view}`);
    }
    trackViewChange(view, sourceUi);
    if (view === 'catalog' && role !== 'all') trackRoleTab(role);
    this.render();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  /* ========================================================================
     Single Global Search & Frosted Filters Popover
     ======================================================================== */
  setupSearchAndFilters() {
    const desktopInput = document.getElementById('global-search-input');
    const desktopClear = document.getElementById('clear-search-btn');
    const mobileInput = document.getElementById('mobile-search-input');
    const mobileClear = document.getElementById('mobile-clear-search-btn');

    const syncSearch = (rawValue) => {
      this.searchTerm = rawValue.toLowerCase().trim();
      if (desktopInput && desktopInput.value !== rawValue) desktopInput.value = rawValue;
      if (mobileInput && mobileInput.value !== rawValue) mobileInput.value = rawValue;
      desktopClear?.classList.toggle('visible', Boolean(this.searchTerm));
      mobileClear?.classList.toggle('visible', Boolean(this.searchTerm));
      libraryManager.setSearchTerm(this.searchTerm);
      trackSearch(this.searchTerm);
      this.render();
    };

    desktopInput?.addEventListener('input', (e) => syncSearch(e.target.value));
    mobileInput?.addEventListener('input', (e) => syncSearch(e.target.value));
    desktopClear?.addEventListener('click', () => { syncSearch(''); desktopInput?.focus(); });
    mobileClear?.addEventListener('click', () => { syncSearch(''); mobileInput?.focus(); });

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
      if (!popover.contains(e.target) && !popoverBtn.contains(e.target)) this.closeFiltersPopover();
    });

    document.getElementById('category-filter-select')?.addEventListener('change', (e) => {
      this.selectedCategory = e.target.value;
      if (this.selectedCategory !== 'all') trackFilterApply('category_filter', this.selectedCategory);
      this.render();
    });

    const resetAll = () => {
      this.selectedCategory = 'all';
      this.selectedConnectors.clear();
      syncSearch('');
      this.closeFiltersPopover();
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
        const target = window.innerWidth <= 900
          ? document.getElementById('mobile-search-input')
          : document.getElementById('global-search-input');
        target?.focus();
        target?.select();
        return;
      }

      if (e.key === 'Escape') {
        if (document.getElementById('filters-popover')?.classList.contains('open')) {
          this.closeFiltersPopover();
        }
        if (document.getElementById('rail-catalog-flyout')?.classList.contains('open')) {
          this.closeFlyout();
        }
        this.closeMobileRail?.();
      }
    });
  }

  /* ========================================================================
     Rendering Pipeline
     ======================================================================== */
  render() {
    const allPrompts = store.getAllPrompts();
    const pinnedCount = store.getPinnedCount();
    this.renderRailNavigation(allPrompts, pinnedCount);

    document.getElementById('kpi-total').textContent = String(allPrompts.length);
    document.getElementById('kpi-pinned').textContent = String(pinnedCount);

    const catalogPanel = document.getElementById('view-catalog');
    const libraryPanel = document.getElementById('view-library');

    if (this.activeView === 'library') {
      catalogPanel.hidden = true;
      libraryPanel.hidden = false;
      this.renderViewHeader();
      libraryManager.setSearchTerm(this.searchTerm);
      const shown = libraryManager.renderTable();
      document.getElementById('kpi-showing').textContent = String(shown);
      return;
    }

    catalogPanel.hidden = false;
    libraryPanel.hidden = true;

    const basePrompts = this.getViewBasePrompts(allPrompts);
    this.renderFilterPopoverFacets(basePrompts);
    const filtered = this.applyActiveFilters(basePrompts);

    document.getElementById('kpi-showing').textContent = String(filtered.length);
    this.renderViewHeader();
    this.renderActiveFilterChips();
    this.renderPromptsGrid(filtered);
  }

  getViewBasePrompts(allPrompts) {
    if (this.activeView === 'spotlight') return allPrompts.filter(p => store.isSpotlightPrompt(p));
    if (this.activeView === 'pinned') return allPrompts.filter(p => p.is_pinned);
    if (this.activeView === 'catalog' && this.selectedRole !== 'all') {
      return allPrompts.filter(p => p.role === this.selectedRole);
    }
    return allPrompts;
  }

  applyActiveFilters(prompts) {
    return prompts.filter(p => {
      if (this.selectedCategory !== 'all' && p.category !== this.selectedCategory) return false;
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

  renderRailNavigation(allPrompts, pinnedCount) {
    const aeCount = allPrompts.filter(p => store.isSpotlightPrompt(p)).length;
    const setText = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = String(val); };

    setText('count-spotlight', aeCount);
    setText('count-all', allPrompts.length);
    setText('count-pinned', pinnedCount);
    setText('count-library', allPrompts.length);

    document.getElementById('nav-spotlight')?.classList.toggle('active', this.activeView === 'spotlight');
    document.getElementById('nav-catalog')?.classList.toggle('active', this.activeView === 'catalog');
    document.getElementById('nav-pinned')?.classList.toggle('active', this.activeView === 'pinned');
    document.getElementById('nav-library')?.classList.toggle('active', this.activeView === 'library');

    this.syncRailAccordion();

    const roleCounts = new Map();
    allPrompts.forEach(p => {
      if (p.role && p.role !== 'Account Executive Spotlight') {
        roleCounts.set(p.role, (roleCounts.get(p.role) || 0) + 1);
      }
    });

    const entries = [
      { role: 'all', label: 'All Prompts', count: allPrompts.length },
      ...Array.from(roleCounts.entries()).map(([role, count]) => ({
        role,
        label: ROLE_SHORT_LABELS[role] || role,
        count
      }))
    ];

    const subnav = document.getElementById('rail-catalog-subnav');
    if (subnav) {
      subnav.innerHTML = entries.map(e => {
        const isActive = this.activeView === 'catalog' && this.selectedRole === e.role;
        return `
          <button class="rail-subitem ${isActive ? 'active' : ''}" type="button" data-role="${escapeHtml(e.role)}">
            <span class="rail-subitem-text">${escapeHtml(e.label)}</span>
            <span class="rail-item-count">${e.count}</span>
          </button>
        `;
      }).join('');
      subnav.querySelectorAll('.rail-subitem').forEach(btn => {
        btn.addEventListener('click', () => {
          this.navigateTo('catalog', btn.getAttribute('data-role'), window.innerWidth <= 900 ? 'mobile_menu' : 'left_rail');
        });
      });
    }

    const flyoutList = document.getElementById('rail-flyout-list');
    if (flyoutList) {
      flyoutList.innerHTML = entries.map(e => {
        const isActive = this.activeView === 'catalog' && this.selectedRole === e.role;
        return `
          <button class="flyout-item ${isActive ? 'active' : ''}" type="button" role="menuitem" data-role="${escapeHtml(e.role)}">
            <span>${escapeHtml(e.label)}</span>
            <span class="rail-item-count">${e.count}</span>
          </button>
        `;
      }).join('');
      flyoutList.querySelectorAll('.flyout-item').forEach(btn => {
        btn.addEventListener('click', () => {
          this.navigateTo('catalog', btn.getAttribute('data-role'), 'rail_flyout');
        });
      });
    }
  }

  renderViewHeader() {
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
      <button type="button" class="facet-chip" aria-pressed="${this.selectedConnectors.has(name)}" data-connector="${escapeHtml(name)}">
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
          ['global-search-input', 'mobile-search-input'].forEach(id => {
            const el = document.getElementById(id);
            if (el) el.value = '';
          });
          document.getElementById('clear-search-btn')?.classList.remove('visible');
          document.getElementById('mobile-clear-search-btn')?.classList.remove('visible');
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
        <div class="mds-card empty-state">
          <div class="empty-icon">${icon(isPinnedEmpty ? 'star' : 'searchX', 20)}</div>
          <h3>${isPinnedEmpty ? 'No pinned prompts yet' : 'No matching prompts'}</h3>
          <p>${isPinnedEmpty
            ? 'Star any prompt card to keep it handy here for recurring MyAgent workflows.'
            : 'Try clearing a filter or broadening your search term.'}</p>
          <button class="btn btn-secondary btn-sm" id="empty-action-btn" type="button">
            ${isPinnedEmpty ? 'Browse Full Catalog' : 'Reset Filters'}
          </button>
        </div>
      `;
      document.getElementById('empty-action-btn')?.addEventListener('click', () => {
        if (isPinnedEmpty) this.navigateTo('catalog', 'all', 'empty_state');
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
      <article class="mds-card mds-card--interactive prompt-card" data-id="${escapeHtml(p.id)}" tabindex="0">
        <div>
          <div class="card-head">
            <span class="cat-pill" title="${escapeHtml(p.category || 'General')}">${escapeHtml(p.category || 'General')}</span>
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
          <button class="btn btn-primary btn-sm use-prompt-btn" type="button">
            ${icon('play', 12, '', 'currentColor')}
            <span>Customize</span>
          </button>

          <div class="card-actions">
            <button class="btn btn-secondary btn-sm btn-icon quick-copy-btn" type="button" title="Copy raw prompt" aria-label="Copy prompt">
              ${icon('copy', 14)}
            </button>
            <button class="btn btn-secondary btn-sm btn-icon quick-webex-btn" type="button" title="Copy &amp; open Webex (${escapeHtml(bot.name)})" aria-label="Copy and open Webex">
              ${icon('send', 14)}
            </button>
            <button class="btn btn-secondary btn-sm btn-icon quick-feedback-btn" type="button" title="Send feedback on this prompt" aria-label="Send feedback on ${escapeHtml(p.title)}">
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
