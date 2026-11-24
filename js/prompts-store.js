/**
 * Cisco AI Prompt Navigator — Data Store
 * Handles prompt CRUD, LocalStorage persistence, pinned favorites, theme & rail state.
 */

const STORAGE_KEY_PROMPTS = 'cisco_prompts_custom_v1';
const STORAGE_KEY_DELETED = 'cisco_prompts_deleted_v1';
const STORAGE_KEY_PINNED = 'cisco_prompts_pinned_v1';
const STORAGE_KEY_WIZARD = 'cisco_prompts_wizard_v1';
const STORAGE_KEY_THEME = 'cisco_prompts_theme_v1';
const STORAGE_KEY_THEME_LEGACY = 'cisco_prompts_theme';
const STORAGE_KEY_RAIL = 'cisco_prompts_rail_collapsed_v1';

export const CANONICAL_ROLES = [
  'Account Executive Spotlight',
  'Workplace Productivity (Everyone)',
  'Sales & Renewals',
  'People Leaders & HR',
  'Finance, Procurement & Operations',
  'Communications, Marketing & UX Design'
];

export const ROLE_SHORT_LABELS = {
  'Workplace Productivity (Everyone)': 'Workplace Productivity',
  'Sales & Renewals': 'Sales & Renewals',
  'People Leaders & HR': 'People Leaders & HR',
  'Finance, Procurement & Operations': 'Finance & Operations',
  'Communications, Marketing & UX Design': 'Comms, Marketing & UX'
};

class PromptsStore {
  constructor() {
    this.defaultPrompts = [];
    this.customPrompts = new Map();
    this.deletedPromptIds = new Set();
    this.pinnedIds = new Set();
    this.listeners = [];
  }

  async init() {
    try {
      const res = await fetch('data/default-prompts.json');
      if (res.ok) {
        this.defaultPrompts = await res.json();
      }
    } catch (err) {
      console.error('Error fetching default prompts:', err);
      this.defaultPrompts = [];
    }

    try {
      const storedCustom = localStorage.getItem(STORAGE_KEY_PROMPTS);
      if (storedCustom) {
        const arr = JSON.parse(storedCustom);
        if (Array.isArray(arr)) {
          arr.forEach(p => {
            if (p && p.id) this.customPrompts.set(p.id, p);
          });
        }
      }

      const storedDeleted = localStorage.getItem(STORAGE_KEY_DELETED);
      if (storedDeleted) {
        const arr = JSON.parse(storedDeleted);
        if (Array.isArray(arr)) {
          arr.forEach(id => this.deletedPromptIds.add(id));
        }
      }

      const storedPinned = localStorage.getItem(STORAGE_KEY_PINNED);
      if (storedPinned) {
        const arr = JSON.parse(storedPinned);
        if (Array.isArray(arr)) {
          arr.forEach(id => this.pinnedIds.add(id));
        }
      }
    } catch (err) {
      console.error('Error hydrating localStorage state:', err);
    }

    this.notify();
  }

  isSpotlightPrompt(prompt) {
    return Boolean(prompt && (prompt.is_ae_top10 === true || prompt.role === 'Account Executive Spotlight'));
  }

  getAllPrompts() {
    const list = [];
    const seen = new Set();

    // Custom additions/overrides first
    for (const [id, prompt] of this.customPrompts.entries()) {
      if (!this.deletedPromptIds.has(id)) {
        list.push({ ...prompt, is_custom: true, is_pinned: this.pinnedIds.has(id) });
        seen.add(id);
      }
    }

    // Remaining defaults
    for (const prompt of this.defaultPrompts) {
      if (!seen.has(prompt.id) && !this.deletedPromptIds.has(prompt.id)) {
        list.push({ ...prompt, is_custom: false, is_pinned: this.pinnedIds.has(prompt.id) });
        seen.add(prompt.id);
      }
    }

    return list;
  }

  getPromptById(id) {
    if (this.deletedPromptIds.has(id)) return null;
    const raw = this.customPrompts.has(id)
      ? this.customPrompts.get(id)
      : this.defaultPrompts.find(p => p.id === id) || null;
    if (!raw) return null;
    return {
      ...raw,
      is_custom: this.customPrompts.has(id),
      is_pinned: this.pinnedIds.has(id)
    };
  }

  savePrompt(prompt) {
    const existing = prompt.id ? this.getPromptById(prompt.id) : null;
    const id = prompt.id || ('custom_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7));

    // Preserve existing structured `fields` metadata unless explicitly passed
    const merged = {
      ...(existing && Array.isArray(existing.fields) ? { fields: existing.fields } : {}),
      ...prompt,
      id
    };
    delete merged.is_custom;
    delete merged.is_pinned;

    this.deletedPromptIds.delete(id);
    this.customPrompts.set(id, merged);
    this._persist();
    this.notify();
    return this.getPromptById(id);
  }

  deletePrompt(id) {
    this.customPrompts.delete(id);
    this.deletedPromptIds.add(id);
    this.pinnedIds.delete(id);
    this._persist();
    this.notify();
  }

  resetToDefaults() {
    this.customPrompts.clear();
    this.deletedPromptIds.clear();
    localStorage.removeItem(STORAGE_KEY_PROMPTS);
    localStorage.removeItem(STORAGE_KEY_DELETED);
    this.notify();
  }

  isPinned(id) {
    return this.pinnedIds.has(id);
  }

  togglePin(id) {
    if (this.pinnedIds.has(id)) {
      this.pinnedIds.delete(id);
    } else {
      this.pinnedIds.add(id);
    }
    this._persistPins();
    this.notify();
    return this.pinnedIds.has(id);
  }

  getPinnedCount() {
    const activeIds = new Set(this.getAllPrompts().map(p => p.id));
    let count = 0;
    for (const id of this.pinnedIds) {
      if (activeIds.has(id)) count += 1;
    }
    return count;
  }

  exportToJSON() {
    const all = this.getAllPrompts().map(({ is_custom, is_pinned, ...rest }) => rest);
    const blob = new Blob([JSON.stringify(all, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `cisco_prompts_${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 500);
  }

  importFromJSON(jsonArray, mode = 'merge') {
    if (!Array.isArray(jsonArray)) {
      throw new Error('Invalid JSON: must be an array of prompt objects.');
    }

    if (mode === 'replace') {
      this.customPrompts.clear();
      this.deletedPromptIds.clear();
      this.defaultPrompts.forEach(p => this.deletedPromptIds.add(p.id));
    }

    let importedCount = 0;
    for (const item of jsonArray) {
      if (!item || !item.title || !item.template) continue;
      const id = item.id || ('imported_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7));
      const clean = { ...item, id };
      delete clean.is_custom;
      delete clean.is_pinned;
      this.customPrompts.set(id, clean);
      this.deletedPromptIds.delete(id);
      importedCount += 1;
    }

    this._persist();
    this.notify();
    return importedCount;
  }

  _persist() {
    try {
      localStorage.setItem(STORAGE_KEY_PROMPTS, JSON.stringify(Array.from(this.customPrompts.values())));
      localStorage.setItem(STORAGE_KEY_DELETED, JSON.stringify(Array.from(this.deletedPromptIds)));
      this._persistPins();
    } catch (err) {
      console.error('Failed to persist prompts:', err);
    }
  }

  _persistPins() {
    try {
      localStorage.setItem(STORAGE_KEY_PINNED, JSON.stringify(Array.from(this.pinnedIds)));
    } catch (err) {
      console.error('Failed to persist pins:', err);
    }
  }

  subscribe(callback) {
    this.listeners.push(callback);
    return () => {
      this.listeners = this.listeners.filter(cb => cb !== callback);
    };
  }

  notify() {
    const all = this.getAllPrompts();
    this.listeners.forEach(cb => cb(all));
  }

  getWizardState() {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_KEY_WIZARD));
    } catch {
      return null;
    }
  }

  setWizardState(state) {
    localStorage.setItem(STORAGE_KEY_WIZARD, JSON.stringify(state));
  }

  getTheme() {
    return localStorage.getItem(STORAGE_KEY_THEME) || localStorage.getItem(STORAGE_KEY_THEME_LEGACY) || 'dark';
  }

  setTheme(theme) {
    localStorage.setItem(STORAGE_KEY_THEME, theme);
    localStorage.setItem(STORAGE_KEY_THEME_LEGACY, theme);
    document.documentElement.setAttribute('data-theme', theme);
    document.documentElement.classList.toggle('dark', theme === 'dark');
    document.documentElement.classList.toggle('light', theme === 'light');
  }

  getRailCollapsed() {
    return localStorage.getItem(STORAGE_KEY_RAIL) === 'true';
  }

  setRailCollapsed(collapsed) {
    localStorage.setItem(STORAGE_KEY_RAIL, String(Boolean(collapsed)));
  }
}

export const store = new PromptsStore();
