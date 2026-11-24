/**
 * Cisco AI Prompt Navigator — Dedicated Library Manager View & Prompt Editor Modal
 * Supports in-browser CRUD, JSON import/export, and factory reset.
 */

import { CANONICAL_ROLES, ROLE_SHORT_LABELS, store } from './prompts-store.js';
import { icon } from './icons.js';
import { escapeHtml, getBotMeta, showToast } from './webex.js';

class LibraryManager {
  constructor() {
    this.editModalEl = null;
    this.editingPromptId = null;
    this.searchTerm = '';
  }

  init() {
    this.editModalEl = document.getElementById('edit-prompt-modal');

    document.getElementById('db-add-new-btn')?.addEventListener('click', () => this.openAddModal());

    document.getElementById('db-export-btn')?.addEventListener('click', () => {
      store.exportToJSON();
      showToast('Prompt library exported as JSON.', 'success');
    });

    const importInput = document.getElementById('db-import-file');
    document.getElementById('db-import-btn')?.addEventListener('click', () => importInput?.click());
    importInput?.addEventListener('change', (e) => this.handleFileImport(e));

    document.getElementById('db-reset-btn')?.addEventListener('click', () => {
      if (confirm('Reset the prompt library back to factory defaults? All custom additions and edits will be cleared.')) {
        store.resetToDefaults();
        showToast('Library restored to factory defaults.', 'info');
      }
    });

    document.getElementById('close-edit-prompt-btn')?.addEventListener('click', () => this.closeEditModal());
    document.getElementById('cancel-edit-prompt-btn')?.addEventListener('click', () => this.closeEditModal());

    this.editModalEl?.addEventListener('click', (e) => {
      if (e.target === this.editModalEl) this.closeEditModal();
    });

    document.getElementById('edit-prompt-form')?.addEventListener('submit', (e) => this.handleSavePrompt(e));
  }

  isEditModalOpen() {
    return Boolean(this.editModalEl && this.editModalEl.classList.contains('active'));
  }

  setSearchTerm(term) {
    this.searchTerm = (term || '').toLowerCase().trim();
  }

  renderTable() {
    const tbody = document.getElementById('db-table-body');
    const statsEl = document.getElementById('db-stats-badge');
    if (!tbody) return;

    const all = store.getAllPrompts();
    const filtered = all.filter(p => {
      if (!this.searchTerm) return true;
      const q = this.searchTerm;
      return (
        (p.title && p.title.toLowerCase().includes(q)) ||
        (p.role && p.role.toLowerCase().includes(q)) ||
        (p.category && p.category.toLowerCase().includes(q)) ||
        (Array.isArray(p.connectors) && p.connectors.some(c => c.toLowerCase().includes(q))) ||
        (Array.isArray(p.tags) && p.tags.some(t => t.toLowerCase().includes(q)))
      );
    });

    if (statsEl) {
      const customCount = store.customPrompts.size;
      statsEl.textContent = customCount > 0
        ? `${filtered.length} of ${all.length} prompts · ${customCount} custom`
        : `${filtered.length} prompt${filtered.length === 1 ? '' : 's'}`;
    }

    if (filtered.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="5" style="text-align:center;padding:36px 16px;color:var(--mds-text-muted);">
            No prompts match "${escapeHtml(this.searchTerm)}".
          </td>
        </tr>
      `;
      return;
    }

    tbody.innerHTML = filtered.map(p => {
      const bot = getBotMeta(p.target_bot);
      const roleLabel = ROLE_SHORT_LABELS[p.role] || p.role || 'General';
      const customTag = p.is_custom ? '<span class="custom-pill">Custom</span>' : '';
      const connectors = Array.isArray(p.connectors) && p.connectors.length > 0
        ? p.connectors.slice(0, 3).map(c => `<span class="connector-tag">${escapeHtml(c)}</span>`).join(' ')
        : '<span style="color:var(--mds-text-muted);">—</span>';

      return `
        <tr>
          <td>
            <div class="table-prompt-title">${escapeHtml(p.title)} ${customTag}</div>
            <div class="table-prompt-cat">${escapeHtml(p.category || 'General')}</div>
          </td>
          <td style="color:var(--mds-text-secondary);white-space:nowrap;">${escapeHtml(roleLabel)}</td>
          <td>
            <span class="bot-badge ${bot.badgeClass}">
              <span class="bot-dot ${bot.dotClass}"></span>
              ${escapeHtml(bot.name)}
            </span>
          </td>
          <td><div style="display:flex;flex-wrap:wrap;gap:4px;">${connectors}</div></td>
          <td style="text-align:right;white-space:nowrap;">
            <div class="table-actions">
              <button class="btn btn-secondary btn-sm edit-prompt-btn" type="button" data-id="${escapeHtml(p.id)}" title="Edit prompt">
                ${icon('pencil', 13)}
                <span>Edit</span>
              </button>
              <button class="btn btn-danger-ghost btn-sm btn-icon-only delete-prompt-btn" type="button" data-id="${escapeHtml(p.id)}" title="Delete prompt" aria-label="Delete prompt">
                ${icon('trash', 14)}
              </button>
            </div>
          </td>
        </tr>
      `;
    }).join('');

    tbody.querySelectorAll('.edit-prompt-btn').forEach(btn => {
      btn.addEventListener('click', () => this.openEditModal(btn.getAttribute('data-id')));
    });

    tbody.querySelectorAll('.delete-prompt-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-id');
        if (confirm('Delete this prompt from your browser library?')) {
          store.deletePrompt(id);
          showToast('Prompt deleted.', 'info');
        }
      });
    });
  }

  openAddModal() {
    this.editingPromptId = null;
    document.getElementById('edit-modal-title').textContent = 'Add Prompt';
    document.getElementById('edit-prompt-title').value = '';
    document.getElementById('edit-prompt-role').value = CANONICAL_ROLES[1];
    document.getElementById('edit-prompt-category').value = '';
    document.getElementById('edit-prompt-bot').value = 'circuit';
    document.getElementById('edit-prompt-connectors').value = 'Webex';
    document.getElementById('edit-prompt-desc').value = '';
    document.getElementById('edit-prompt-template').value = '';
    document.getElementById('edit-prompt-tags').value = '';
    document.getElementById('edit-prompt-ae').checked = false;
    this.editModalEl.classList.add('active');
    setTimeout(() => document.getElementById('edit-prompt-title').focus(), 140);
  }

  openEditModal(promptId) {
    const prompt = store.getPromptById(promptId);
    if (!prompt) return;

    this.editingPromptId = promptId;
    document.getElementById('edit-modal-title').textContent = 'Edit Prompt';
    document.getElementById('edit-prompt-title').value = prompt.title || '';

    const roleSelect = document.getElementById('edit-prompt-role');
    if (prompt.role && !Array.from(roleSelect.options).some(o => o.value === prompt.role)) {
      const opt = document.createElement('option');
      opt.value = prompt.role;
      opt.textContent = prompt.role;
      roleSelect.appendChild(opt);
    }
    roleSelect.value = prompt.role || CANONICAL_ROLES[1];

    document.getElementById('edit-prompt-category').value = prompt.category || '';
    document.getElementById('edit-prompt-bot').value = prompt.target_bot || 'circuit';
    document.getElementById('edit-prompt-connectors').value = Array.isArray(prompt.connectors) ? prompt.connectors.join(', ') : '';
    document.getElementById('edit-prompt-desc').value = prompt.description || '';
    document.getElementById('edit-prompt-template').value = prompt.template || '';
    document.getElementById('edit-prompt-tags').value = Array.isArray(prompt.tags) ? prompt.tags.join(', ') : '';
    document.getElementById('edit-prompt-ae').checked = store.isSpotlightPrompt(prompt);

    this.editModalEl.classList.add('active');
    setTimeout(() => document.getElementById('edit-prompt-title').focus(), 140);
  }

  closeEditModal() {
    this.editModalEl?.classList.remove('active');
    this.editingPromptId = null;
  }

  handleSavePrompt(e) {
    e.preventDefault();
    const title = document.getElementById('edit-prompt-title').value.trim();
    const role = document.getElementById('edit-prompt-role').value.trim();
    const category = document.getElementById('edit-prompt-category').value.trim() || 'General';
    const target_bot = document.getElementById('edit-prompt-bot').value;
    const connectors = document.getElementById('edit-prompt-connectors').value
      .split(',')
      .map(s => s.trim())
      .filter(Boolean);
    const description = document.getElementById('edit-prompt-desc').value.trim();
    const template = document.getElementById('edit-prompt-template').value.trim();
    const tags = document.getElementById('edit-prompt-tags').value
      .split(',')
      .map(s => s.trim().toLowerCase())
      .filter(Boolean);
    const is_ae_top10 = document.getElementById('edit-prompt-ae').checked || role === 'Account Executive Spotlight';

    if (!title || !template) {
      showToast('Title and Prompt Template are required.', 'error');
      return;
    }

    const botLabel =
      target_bot === 'my_agent'
        ? 'My Agent (Skills & Tools)'
        : target_bot === 'both'
          ? 'Circuit AI & My Agent'
          : 'Circuit AI Chat';

    store.savePrompt({
      id: this.editingPromptId || undefined,
      title,
      role,
      category,
      target_bot,
      bot_label: botLabel,
      connectors: connectors.length > 0 ? connectors : ['Webex'],
      description,
      template,
      tags,
      is_ae_top10
    });

    showToast(this.editingPromptId ? 'Prompt updated.' : 'Prompt added to library.', 'success');
    this.closeEditModal();
  }

  handleFileImport(e) {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const parsed = JSON.parse(ev.target.result);
        if (!Array.isArray(parsed)) {
          throw new Error('JSON file must contain an array of prompt objects.');
        }
        const merge = confirm('Click OK to merge imported prompts into your library.\nClick Cancel to replace the entire library.');
        const count = store.importFromJSON(parsed, merge ? 'merge' : 'replace');
        showToast(`Imported ${count} prompt${count === 1 ? '' : 's'}.`, 'success');
      } catch (err) {
        showToast(`Import failed: ${err.message}`, 'error', 4000);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  }
}

export const libraryManager = new LibraryManager();
