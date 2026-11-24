/**
 * Cisco AI Prompt Navigator — Main Controller (Cisco Magnetic / OneCD UI)
 * Coordinates Hybrid Left Rail (+ Collapsed Flyout), Single Compact Toolbar,
 * Frosted Filters Popover, Slide-Over Builder Drawer, Dedicated Library View,
 * First-Visit Onboarding Picker, Favorites, and Keyboard Shortcuts.
 */

import { ROLE_SHORT_LABELS, store } from './prompts-store.js';
import { promptBuilder } from './prompt-builder.js';
import { libraryManager } from './editor.js';
import { hydrateIcons, icon } from './icons.js';
import { copyToClipboard, escapeHtml, getBotMeta, openWebexBot, showToast } from './webex.js';

const VIEW_COPY = {
  spotlight: {
    title: 'Account Executive Spotlight',
    subtitle: 'High-leverage prompts for CCW deals, MBR prep, Cisco Ready inventory, and inbox triage.'
  },
  catalog: {
    title: 'Full Prompt Catalog',
    subtitle: 'Curated prompts across all Cisco functions for Circuit AI Chat and My Agent.'
  },
  pinned: {
    title: 'Pinned Prompts',
    subtitle: 'Quick access to prompts you starred for recurring workflows.'
  }
};

class App {
  constructor() {
    this.activeView = 'spotlight'; // 'spotlight' | 'catalog' | 'pinned' | 'library'
    this.selectedRole = 'all';     // applies when activeView === 'catalog'
    this.selectedBot = 'all';      // 'all' | 'circuit' | 'my_agent'
    this.selectedCategory = 'all';
    this.selectedConnectors = new Set();
    this.searchTerm = '';
    this.catalogAccordionOpen = true;
    this.flyoutCloseTimer = null;
  }

  async init() {
    hydrateIcons(document);

    // Theme bootstrap
    const savedTheme = store.getTheme();
    store.setTheme(savedTheme);
    this.setupThemeToggle();

    // Submodules
    promptBuilder.init();
    libraryManager.init();

    // Load data
    await store.init();

    // Wire UI components
    this.setupScrollHeader();
    this.setupRail();
    this.setupWizard();
    this.setupSearchAndFilters();
    this.setupKeyboardShortcuts();

    store.subscribe(() => this.render());

    // Hydrate saved mode or open first-visit onboarding picker
    const savedWizard = store.getWizardState();
    if (savedWizard && savedWizard.mode) {
      this.activeView = savedWizard.mode === 'full_library' ? 'catalog' : 'spotlight';
      this.render();
    } else {
      this.activeView = 'spotlight';
      this.render();
      this.openWizard();
    }
  }

  setupScrollHeader() {
    const topbar = document.getElementById('topbar');
    if (!topbar) return;
    window.addEventListener('scroll', () => {
      topbar.classList.toggle('is-scrolled', window.scrollY > 8);
    }, { passive: true });
  }

  setupThemeToggle() {
    const btn = document.getElementById('theme-toggle-btn');
    this.updateThemeIcon(store.getTheme());
    btn?.addEventListener('click', () => {
      const next = store.getTheme() === 'dark' ? 'light' : 'dark';
      store.setTheme(next);
      this.updateThemeIcon(next);
    });
  }

  updateThemeIcon(theme) {
    const el = document.getElementById('theme-icon');
    if (!el) return;
    el.innerHTML = icon(theme === 'dark' ? 'sun' : 'moon', 16);
  }

  /* ========================================================================
     Hybrid Collapsible Magnetic Left Rail + Floating SCC Flyout + Mobile Drawer
     ======================================================================== */
  setupRail() {
    const shell = document.getElementById('workspace-shell');
    const collapseBtn = document.getElementById('rail-collapse-btn');
    const collapseIcon = document.getElementById('rail-collapse-icon');
    const mobileBtn = document.getElementById('mobile-menu-btn');
    const backdrop = document.getElementById('rail-backdrop');
    const catalogBtn = document.getElementById('nav-catalog');
    const flyout = document.getElementById('rail-catalog-flyout');

    const applyCollapsed = (collapsed) => {
      shell.classList.toggle('rail-collapsed', collapsed);
      if (collapseIcon) {
        collapseIcon.innerHTML = icon(collapsed ? 'panelLeftOpen' : 'panelLeftClose', 16);
      }
      if (collapseBtn) {
        collapseBtn.title = collapsed ? 'Expand navigation rail' : 'Collapse navigation rail';
      }
      if (!collapsed) this.closeFlyout();
    };

    applyCollapsed(store.getRailCollapsed());

    collapseBtn?.addEventListener('click', () => {
      const next = !shell.classList.contains('rail-collapsed');
      store.setRailCollapsed(next);
      applyCollapsed(next);
    });

    // Mobile drawer toggle
    const setMobileRail = (open) => {
      shell.classList.toggle('mobile-rail-open', open);
      backdrop.classList.toggle('active', open);
      mobileBtn?.setAttribute('aria-expanded', String(open));
    };
    this.closeMobileRail = () => setMobileRail(false);

    mobileBtn?.addEventListener('click', () => {
      setMobileRail(!shell.classList.contains('mobile-rail-open'));
    });
    backdrop?.addEventListener('click', () => setMobileRail(false));

    // Brand click -> Spotlight
    document.getElementById('brand-home-btn')?.addEventListener('click', () => {
      this.navigateTo('spotlight');
    });

    // Direct nav items
    document.getElementById('nav-spotlight')?.addEventListener('click', () => this.navigateTo('spotlight'));
    document.getElementById('nav-pinned')?.addEventListener('click', () => this.navigateTo('pinned'));
    document.getElementById('nav-library')?.addEventListener('click', () => this.navigateTo('library'));

    // Catalog parent button: inline accordion when expanded, floating flyout when collapsed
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
        this.navigateTo('catalog', 'all');
      } else {
        this.catalogAccordionOpen = !this.catalogAccordionOpen;
        this.syncRailAccordion();
      }
    });

    // Collapsed 74px rail hover flyout (SCC/cdFMC behavior)
    catalogBtn?.addEventListener('mouseenter', () => {
      if (shell.classList.contains('rail-collapsed') && window.innerWidth > 900) {
        clearTimeout(this.flyoutCloseTimer);
        this.openFlyout(catalogBtn);
      }
    });

    catalogBtn?.addEventListener('mouseleave', () => {
      if (shell.classList.contains('rail-collapsed')) {
        this.scheduleFlyoutClose();
      }
    });

    flyout?.addEventListener('mouseenter', () => clearTimeout(this.flyoutCloseTimer));
    flyout?.addEventListener('mouseleave', () => this.scheduleFlyoutClose());

    document.addEventListener('click', (e) => {
      if (!flyout.classList.contains('open')) return;
      if (!flyout.contains(e.target) && !catalogBtn.contains(e.target)) {
        this.closeFlyout();
      }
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

  navigateTo(view, role = 'all') {
    this.activeView = view;
    if (view === 'catalog') {
      this.selectedRole = role;
      this.catalogAccordionOpen = true;
    }
    this.selectedCategory = 'all';
    this.selectedConnectors.clear();
    this.closeFlyout();
    this.closeFiltersPopover();
    this.closeMobileRail?.();
    this.render();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  /* ========================================================================
     First-Visit Magnetic Onboarding Picker
     ======================================================================== */
  setupWizard() {
    const modal = document.getElementById('wizard-modal');
    if (!modal) return;

    document.getElementById('restart-wizard-btn')?.addEventListener('click', () => this.openWizard());
    document.getElementById('close-wizard-btn')?.addEventListener('click', () => this.closeWizard());

    modal.addEventListener('click', (e) => {
      if (e.target === modal) this.closeWizard();
    });

    document.getElementById('wizard-opt-ae')?.addEventListener('click', () => {
      store.setWizardState({ mode: 'ae_spotlight', timestamp: Date.now() });
      this.closeWizard();
      this.navigateTo('spotlight');
    });

    document.getElementById('wizard-opt-all')?.addEventListener('click', () => {
      store.setWizardState({ mode: 'full_library', timestamp: Date.now() });
      this.closeWizard();
      this.navigateTo('catalog', 'all');
    });
  }

  openWizard() {
    const all = store.getAllPrompts();
    const aeCount = all.filter(p => store.isSpotlightPrompt(p)).length;
    const aeCta = document.getElementById('wizard-ae-cta');
    const allCta = document.getElementById('wizard-all-cta');
    if (aeCta) aeCta.textContent = `Open AE Spotlight (${aeCount})`;
    if (allCta) allCta.textContent = `Browse All ${all.length} Prompts`;

    document.getElementById('wizard-modal')?.classList.add('active');
  }

  closeWizard() {
    document.getElementById('wizard-modal')?.classList.remove('active');
  }

  isWizardOpen() {
    return Boolean(document.getElementById('wizard-modal')?.classList.contains('active'));
  }

  /* ========================================================================
     Single Global Search, Bot Segmented Pills & Frosted Filters Popover
     ======================================================================== */
  setupSearchAndFilters() {
    const searchInput = document.getElementById('global-search-input');
    const clearBtn = document.getElementById('clear-search-btn');

    searchInput?.addEventListener('input', (e) => {
      this.searchTerm = e.target.value.toLowerCase().trim();
      clearBtn?.classList.toggle('visible', Boolean(this.searchTerm));
      libraryManager.setSearchTerm(this.searchTerm);
      this.render();
    });

    clearBtn?.addEventListener('click', () => {
      if (!searchInput) return;
      searchInput.value = '';
      this.searchTerm = '';
      clearBtn.classList.remove('visible');
      libraryManager.setSearchTerm('');
      searchInput.focus();
      this.render();
    });

    // Bot pills
    document.querySelectorAll('.seg-pill[data-bot]').forEach(btn => {
      btn.addEventListener('click', () => {
        this.selectedBot = btn.getAttribute('data-bot');
        document.querySelectorAll('.seg-pill[data-bot]').forEach(b => {
          b.classList.toggle('active', b === btn);
        });
        this.render();
      });
    });

    // Filters popover toggle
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
      this.render();
    });

    const resetAllFilters = () => {
      this.selectedBot = 'all';
      this.selectedCategory = 'all';
      this.selectedConnectors.clear();
      this.searchTerm = '';
      if (searchInput) searchInput.value = '';
      clearBtn?.classList.remove('visible');
      libraryManager.setSearchTerm('');
      document.querySelectorAll('.seg-pill[data-bot]').forEach(b => {
        b.classList.toggle('active', b.getAttribute('data-bot') === 'all');
      });
      this.closeFiltersPopover();
      this.render();
    };

    document.getElementById('toolbar-reset-btn')?.addEventListener('click', resetAllFilters);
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
      // Cmd/Ctrl + K -> focus global search
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        const input = document.getElementById('global-search-input');
        input?.focus();
        input?.select();
        return;
      }

      if (e.key === 'Escape') {
        if (libraryManager.isEditModalOpen()) {
          libraryManager.closeEditModal();
        } else if (promptBuilder.isOpen()) {
          promptBuilder.close();
        } else if (this.isWizardOpen()) {
          this.closeWizard();
        } else if (document.getElementById('filters-popover')?.classList.contains('open')) {
          this.closeFiltersPopover();
        } else if (document.getElementById('rail-catalog-flyout')?.classList.contains('open')) {
          this.closeFlyout();
        } else {
          this.closeMobileRail?.();
        }
      }
    });
  }

  /* ========================================================================
     Rendering Pipeline
     ======================================================================== */
  render() {
    const allPrompts = store.getAllPrompts();
    this.renderRailNavigation(allPrompts);

    const catalogPanel = document.getElementById('view-catalog');
    const libraryPanel = document.getElementById('view-library');

    if (this.activeView === 'library') {
      catalogPanel.hidden = true;
      libraryPanel.hidden = false;
      libraryManager.setSearchTerm(this.searchTerm);
      libraryManager.renderTable();
      return;
    }

    catalogPanel.hidden = false;
    libraryPanel.hidden = true;

    // 1. Base scope for active view
    const basePrompts = this.getViewBasePrompts(allPrompts);

    // 2. Populate dynamic Category & Connector facets from current view scope
    this.renderFilterPopoverFacets(basePrompts);

    // 3. Apply toolbar + popover + search filters
    const filtered = this.applyActiveFilters(basePrompts);

    // 4. Update view heading, counts & active filter chips
    this.renderViewHeader(filtered.length);
    this.renderActiveFilterChips();

    // 5. Render prompt cards grid
    this.renderPromptsGrid(filtered);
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
      if (this.selectedBot !== 'all') {
        if (p.target_bot !== this.selectedBot && p.target_bot !== 'both') return false;
      }

      if (this.selectedCategory !== 'all' && p.category !== this.selectedCategory) {
        return false;
      }

      if (this.selectedConnectors.size > 0) {
        const pConns = new Set(Array.isArray(p.connectors) ? p.connectors : []);
        const hasAny = Array.from(this.selectedConnectors).some(c => pConns.has(c));
        if (!hasAny) return false;
      }

      if (this.searchTerm) {
        const q = this.searchTerm;
        const match =
          (p.title && p.title.toLowerCase().includes(q)) ||
          (p.description && p.description.toLowerCase().includes(q)) ||
          (p.category && p.category.toLowerCase().includes(q)) ||
          (p.role && p.role.toLowerCase().includes(q)) ||
          (Array.isArray(p.connectors) && p.connectors.some(c => c.toLowerCase().includes(q))) ||
          (Array.isArray(p.tags) && p.tags.some(t => t.toLowerCase().includes(q)));
        if (!match) return false;
      }

      return true;
    });
  }

  renderRailNavigation(allPrompts) {
    const aeCount = allPrompts.filter(p => store.isSpotlightPrompt(p)).length;
    const pinnedCount = store.getPinnedCount();

    const setText = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.textContent = String(val);
    };

    setText('count-spotlight', aeCount);
    setText('count-all', allPrompts.length);
    setText('count-pinned', pinnedCount);
    setText('count-library', allPrompts.length);

    // Highlight active primary rail item
    document.getElementById('nav-spotlight')?.classList.toggle('active', this.activeView === 'spotlight');
    document.getElementById('nav-catalog')?.classList.toggle('active', this.activeView === 'catalog');
    document.getElementById('nav-pinned')?.classList.toggle('active', this.activeView === 'pinned');
    document.getElementById('nav-library')?.classList.toggle('active', this.activeView === 'library');

    this.syncRailAccordion();

    // Build role list (non-Spotlight roles cleanly nested under Catalog)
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

    // Expanded inline subnav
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
          this.navigateTo('catalog', btn.getAttribute('data-role'));
        });
      });
    }

    // Collapsed 74px floating SCC flyout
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
          this.navigateTo('catalog', btn.getAttribute('data-role'));
        });
      });
    }
  }

  renderViewHeader(visibleCount) {
    const titleEl = document.getElementById('view-title');
    const subEl = document.getElementById('view-subtitle');
    const countEl = document.getElementById('results-count-meta');

    if (this.activeView === 'catalog' && this.selectedRole !== 'all') {
      if (titleEl) titleEl.textContent = ROLE_SHORT_LABELS[this.selectedRole] || this.selectedRole;
      if (subEl) subEl.textContent = `Role-specific prompts for ${this.selectedRole}.`;
    } else {
      const meta = VIEW_COPY[this.activeView] || VIEW_COPY.catalog;
      if (titleEl) titleEl.textContent = meta.title;
      if (subEl) subEl.textContent = meta.subtitle;
    }

    if (countEl) {
      countEl.textContent = `${visibleCount} prompt${visibleCount === 1 ? '' : 's'}`;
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
    connGrid.innerHTML = sortedConns.map(([name, count]) => {
      const active = this.selectedConnectors.has(name) ? 'active' : '';
      return `<button class="facet-chip ${active}" type="button" data-connector="${escapeHtml(name)}">${escapeHtml(name)} <span class="mono" style="opacity:0.7;">${count}</span></button>`;
    }).join('');

    connGrid.querySelectorAll('.facet-chip').forEach(chip => {
      chip.addEventListener('click', () => {
        const name = chip.getAttribute('data-connector');
        if (this.selectedConnectors.has(name)) {
          this.selectedConnectors.delete(name);
        } else {
          this.selectedConnectors.add(name);
        }
        this.render();
      });
    });

    const popoverCount = (this.selectedCategory !== 'all' ? 1 : 0) + this.selectedConnectors.size;
    const badge = document.getElementById('filters-active-badge');
    if (badge) badge.textContent = popoverCount > 0 ? String(popoverCount) : '';

    const hasAnyFilter = popoverCount > 0 || this.selectedBot !== 'all' || Boolean(this.searchTerm);
    const resetBtn = document.getElementById('toolbar-reset-btn');
    if (resetBtn) resetBtn.hidden = !hasAnyFilter;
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
      const isPinnedEmpty = this.activeView === 'pinned' && !this.searchTerm && this.selectedBot === 'all' && this.selectedCategory === 'all' && this.selectedConnectors.size === 0;
      grid.innerHTML = `
        <div class="mds-card empty-state">
          <div class="empty-state-icon">${icon(isPinnedEmpty ? 'star' : 'searchX', 20)}</div>
          <h3>${isPinnedEmpty ? 'No pinned prompts yet' : 'No matching prompts'}</h3>
          <p>${isPinnedEmpty
            ? 'Star any prompt card to keep it handy here for recurring Cisco AI workflows.'
            : 'Try clearing a filter or broadening your search term.'}</p>
          <button class="btn btn-secondary btn-sm" id="empty-action-btn" type="button">
            ${isPinnedEmpty ? 'Browse Full Catalog' : 'Reset Filters'}
          </button>
        </div>
      `;
      document.getElementById('empty-action-btn')?.addEventListener('click', () => {
        if (isPinnedEmpty) {
          this.navigateTo('catalog', 'all');
        } else {
          document.getElementById('toolbar-reset-btn')?.click();
        }
      });
      return;
    }

    grid.innerHTML = prompts.map(p => this.renderPromptCard(p)).join('');

    grid.querySelectorAll('.prompt-card').forEach(card => {
      const id = card.getAttribute('data-id');
      const prompt = store.getPromptById(id);
      if (!prompt) return;

      card.addEventListener('click', () => promptBuilder.open(prompt));

      card.querySelector('.pin-btn')?.addEventListener('click', (e) => {
        e.stopPropagation();
        const pinned = store.togglePin(prompt.id);
        showToast(pinned ? 'Pinned to favorites.' : 'Removed from pinned.', 'info', 1800);
      });

      card.querySelector('.use-prompt-btn')?.addEventListener('click', (e) => {
        e.stopPropagation();
        promptBuilder.open(prompt);
      });

      card.querySelector('.quick-copy-btn')?.addEventListener('click', async (e) => {
        e.stopPropagation();
        const ok = await copyToClipboard(prompt.template);
        showToast(ok ? 'Prompt copied to clipboard.' : 'Copy failed.', ok ? 'success' : 'error');
      });

      card.querySelector('.quick-webex-btn')?.addEventListener('click', async (e) => {
        e.stopPropagation();
        await copyToClipboard(prompt.template);
        openWebexBot(prompt.target_bot);
        const bot = getBotMeta(prompt.target_bot);
        showToast(`Copied! Opening Webex (${bot.name}) — press Paste`, 'success', 3800);
      });
    });
  }

  renderPromptCard(p) {
    const botKey = p.target_bot || 'circuit';
    const bot = getBotMeta(botKey);
    const connectors = Array.isArray(p.connectors) && p.connectors.length > 0
      ? `<div class="card-connectors">${p.connectors.map(c => `<span class="connector-tag">${escapeHtml(c)}</span>`).join('')}</div>`
      : '';

    return `
      <article class="mds-card mds-card--bar mds-card--interactive prompt-card" data-id="${escapeHtml(p.id)}" data-bot="${escapeHtml(botKey)}">
        <div class="card-top">
          <div class="card-badges">
            <span class="bot-badge ${bot.badgeClass}">
              <span class="bot-dot ${bot.dotClass}"></span>
              ${escapeHtml(bot.name)}
            </span>
            <span class="cat-badge" title="${escapeHtml(p.category || 'General')}">${escapeHtml(p.category || 'General')}</span>
          </div>
          <button class="pin-btn ${p.is_pinned ? 'pinned' : ''}" type="button" title="${p.is_pinned ? 'Unpin prompt' : 'Pin prompt'}" aria-label="${p.is_pinned ? 'Unpin prompt' : 'Pin prompt'}">
            ${icon('star', 15, '', p.is_pinned ? 'currentColor' : 'none')}
          </button>
        </div>

        <div class="card-body">
          <h2 class="card-title">${escapeHtml(p.title)}</h2>
          <p class="card-desc">${escapeHtml(p.description || '')}</p>
          ${connectors}
        </div>

        <div class="card-footer">
          <button class="btn btn-primary btn-sm use-prompt-btn" type="button">
            ${icon('play', 12, '', 'currentColor')}
            <span>Customize</span>
          </button>

          <div class="card-quick-actions">
            <button class="btn btn-secondary btn-sm btn-icon-only quick-copy-btn" type="button" title="Copy raw prompt" aria-label="Copy prompt">
              ${icon('copy', 14)}
            </button>
            <button class="btn btn-secondary btn-sm btn-icon-only quick-webex-btn" type="button" title="Copy &amp; open Webex (${escapeHtml(bot.name)})" aria-label="Copy and open Webex">
              ${icon('send', 14)}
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
