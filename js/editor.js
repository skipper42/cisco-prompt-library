/**
 * Cisco AI Prompt Navigator — Grafana Saga Library Manager View & Native <dialog> Editor
 */

import { CANONICAL_ROLES, ROLE_SHORT_LABELS, store } from './prompts-store.js?v=20270101a';
import { icon } from './icons.js?v=20270101a';
import { escapeHtml, showToast } from './webex.js?v=20270101a';
import { trackPromptEvent } from './app-signals.js?v=20270101a';
import { openConfirmModal } from './grafana-ui.js?v=20270101a';

class LibraryManager {
  constructor() {
    this.editDialogEl = null;
    this.editingPromptId = null;
    this.searchTerm = '';
  }

  init() {
    this.editDialogEl = document.getElementById('edit-prompt-modal');

    document.getElementById('db-add-new-btn')?.addEventListener('click', () => this.openAddModal());
    document.getElementById('close-edit-prompt-btn')?.addEventListener('click', () => this.closeEditModal());
    document.getElementById('cancel-edit-prompt-btn')?.addEventListener('click', () => this.closeEditModal());

    document.getElementById('db-export-btn')?.addEventListener('click', () => {
      store.exportToJSON();
      showToast('Prompt library exported as JSON.', 'success');
    });

    const importInput = document.getElementById('db-import-file');
    document.getElementById('db-import-btn')?.addEventListener('click', () => importInput?.click());
    importInput?.addEventListener('change', (e) => this.handleFileImport(e));

    document.getElementById('db-reset-btn')?.addEventListener('click', () => {
      openConfirmModal({
        title: 'Reset prompt library',
        body: 'Restore factory curated prompts? All custom browser additions and edits will be cleared.',
        confirmLabel: 'Reset defaults',
        danger: true,
        onConfirm: () => {
          store.resetToDefaults();
          showToast('Library restored to factory defaults.', 'info');
        }
      });
    });

    document.getElementById('edit-prompt-form')?.addEventListener('submit', (e) => this.handleSavePrompt(e));
  }

  setSearchTerm(term) {
    this.searchTerm = (term || '').toLowerCase().trim();
  }

  renderTable() {
    const tbody = document.getElementById('db-table-body');
    if (!tbody) return 0;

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

    if (filtered.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="4" class="gf-state-box">
            No prompts match "${escapeHtml(this.searchTerm)}".
          </td>
        </tr>
      `;
      return 0;
    }

    tbody.innerHTML = filtered.map(p => {
      const roleLabel = ROLE_SHORT_LABELS[p.role] || p.role || 'General';
      const customTag = p.is_custom ? '<span class="custom-tag">Custom</span>' : '';
      const connectors = Array.isArray(p.connectors) && p.connectors.length > 0
        ? p.connectors.slice(0, 3).map(c => `<span class="connector-tag gf-mono">${escapeHtml(c)}</span>`).join(' ')
        : '<span style="color:var(--gf-text-muted);">None</span>';

      return `
        <tr data-gf-context="library-row" data-prompt-id="${escapeHtml(p.id)}">
          <td data-sort-value="${escapeHtml(p.title)}">
            <div class="table-title">${escapeHtml(p.title)} ${customTag}</div>
            <div class="table-sub">${escapeHtml(p.category || 'General')}</div>
          </td>
          <td data-sort-value="${escapeHtml(roleLabel)}" style="color:var(--gf-text-secondary);white-space:nowrap;">${escapeHtml(roleLabel)}</td>
          <td><div class="prompt-card-connectors">${connectors}</div></td>
          <td class="col-right" style="white-space:nowrap;">
            <div class="table-actions">
              <button class="gf-btn edit-prompt-btn" type="button" data-id="${escapeHtml(p.id)}" title="Edit prompt">
                ${icon('pencil', 13)}
                <span>Edit</span>
              </button>
              <button class="gf-icon-btn delete-prompt-btn" type="button" data-id="${escapeHtml(p.id)}" title="Delete prompt" aria-label="Delete prompt">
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
        const target = store.getPromptById(id);
        openConfirmModal({
          title: 'Delete prompt',
          body: `Remove "${target?.title || 'this prompt'}" from your local browser library?`,
          confirmLabel: 'Delete',
          danger: true,
          onConfirm: () => {
            store.deletePrompt(id);
            if (target) trackPromptEvent('prompt_delete', target, 'library');
            showToast('Prompt deleted.', 'info');
          }
        });
      });
    });

    return filtered.length;
  }

  openAddModal() {
    this.editingPromptId = null;
    document.getElementById('edit-modal-title').textContent = 'Add prompt';
    document.getElementById('edit-prompt-title').value = '';
    document.getElementById('edit-prompt-role').value = CANONICAL_ROLES[1];
    document.getElementById('edit-prompt-category').value = '';
    document.getElementById('edit-prompt-connectors').value = 'Webex';
    document.getElementById('edit-prompt-desc').value = '';
    document.getElementById('edit-prompt-template').value = '';
    document.getElementById('edit-prompt-tags').value = '';
    document.getElementById('edit-prompt-ae').checked = false;
    this.editDialogEl.showModal();
    requestAnimationFrame(() => document.getElementById('edit-prompt-title').focus());
  }

  openEditModal(promptId) {
    const prompt = store.getPromptById(promptId);
    if (!prompt) return;

    this.editingPromptId = promptId;
    document.getElementById('edit-modal-title').textContent = 'Edit prompt';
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
    document.getElementById('edit-prompt-connectors').value = Array.isArray(prompt.connectors) ? prompt.connectors.join(', ') : '';
    document.getElementById('edit-prompt-desc').value = prompt.description || '';
    document.getElementById('edit-prompt-template').value = prompt.template || '';
    document.getElementById('edit-prompt-tags').value = Array.isArray(prompt.tags) ? prompt.tags.join(', ') : '';
    document.getElementById('edit-prompt-ae').checked = store.isSpotlightPrompt(prompt);

    this.editDialogEl.showModal();
    requestAnimationFrame(() => document.getElementById('edit-prompt-title').focus());
  }

  closeEditModal() {
    if (this.editDialogEl?.open) this.editDialogEl.close();
    this.editingPromptId = null;
  }

  handleSavePrompt(e) {
    e.preventDefault();
    const title = document.getElementById('edit-prompt-title').value.trim();
    const role = document.getElementById('edit-prompt-role').value.trim();
    const category = document.getElementById('edit-prompt-category').value.trim() || 'General';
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
      showToast('Title and prompt template are required.', 'error');
      return;
    }

    const saved = store.savePrompt({
      id: this.editingPromptId || undefined,
      title,
      role,
      category,
      target_bot: 'my_agent',
      bot_label: 'MyAgent',
      connectors: connectors.length > 0 ? connectors : ['Webex'],
      description,
      template,
      tags,
      is_ae_top10
    });

    trackPromptEvent(this.editingPromptId ? 'prompt_edit' : 'prompt_create', saved, 'library');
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
        openConfirmModal({
          title: 'Import prompts',
          body: `Merge ${parsed.length} prompt(s) into your existing browser library?`,
          confirmLabel: 'Merge prompts',
          danger: false,
          onConfirm: () => {
            const count = store.importFromJSON(parsed, 'merge');
            showToast(`Imported ${count} prompt${count === 1 ? '' : 's'}.`, 'success');
          }
        });
      } catch (err) {
        showToast(`Import failed: ${err.message}`, 'error', 4000);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  }
}

export const libraryManager = new LibraryManager();
