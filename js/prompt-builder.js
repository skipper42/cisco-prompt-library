/**
 * Cisco AI Prompt Navigator — Slide-Over Prompt Builder Drawer (blur 60px)
 * Freeform variable substitution with live highlighted preview & Webex handoff.
 */

import { store } from './prompts-store.js';
import { icon } from './icons.js';
import { copyToClipboard, escapeHtml, getBotMeta, openWebexBot, showToast } from './webex.js';

class PromptBuilder {
  constructor() {
    this.currentPrompt = null;
    this.fieldValues = {};
    this.scrimEl = null;
  }

  init() {
    this.scrimEl = document.getElementById('prompt-builder-drawer');
    if (!this.scrimEl) return;

    document.getElementById('close-builder-btn')?.addEventListener('click', () => this.close());

    this.scrimEl.addEventListener('click', (e) => {
      if (e.target === this.scrimEl) this.close();
    });

    document.getElementById('builder-copy-btn')?.addEventListener('click', () => this.handleCopy());
    document.getElementById('builder-copy-webex-btn')?.addEventListener('click', () => this.handleCopyAndOpenWebex());

    document.getElementById('builder-pin-btn')?.addEventListener('click', () => {
      if (!this.currentPrompt) return;
      const pinned = store.togglePin(this.currentPrompt.id);
      this._syncPinButton(pinned);
      showToast(pinned ? 'Prompt pinned to favorites.' : 'Prompt unpinned.', 'info', 2000);
    });
  }

  isOpen() {
    return Boolean(this.scrimEl && this.scrimEl.classList.contains('active'));
  }

  open(prompt) {
    if (!prompt || !this.scrimEl) return;
    this.currentPrompt = prompt;
    this.fieldValues = {};

    const botMeta = getBotMeta(prompt.target_bot);
    const titleEl = document.getElementById('builder-title');
    const descEl = document.getElementById('builder-desc');
    const badgeEl = document.getElementById('builder-bot-badge');
    const emailEl = document.getElementById('builder-bot-email');

    if (titleEl) titleEl.textContent = prompt.title;
    if (descEl) {
      descEl.textContent = prompt.description || '';
      descEl.style.display = prompt.description ? 'block' : 'none';
    }
    if (badgeEl) {
      badgeEl.className = `bot-badge ${botMeta.badgeClass}`;
      badgeEl.innerHTML = `<span class="bot-dot ${botMeta.dotClass}"></span>${escapeHtml(botMeta.name)}`;
    }
    if (emailEl) emailEl.textContent = botMeta.email;

    this._syncPinButton(store.isPinned(prompt.id));

    // Extract variables from template and merge with any configured field metadata
    const templateVars = this._extractVariables(prompt.template);
    const fieldsMap = new Map();
    if (Array.isArray(prompt.fields)) {
      prompt.fields.forEach(f => {
        if (f && f.name) fieldsMap.set(f.name, f);
      });
    }

    const fieldsToRender = templateVars.map(varName => {
      const existing = fieldsMap.get(varName);
      if (existing) {
        this.fieldValues[varName] = existing.default || '';
        return existing;
      }
      this.fieldValues[varName] = '';
      return {
        name: varName,
        label: varName.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase()),
        placeholder: `Enter ${varName.replace(/_/g, ' ')}...`,
        default: ''
      };
    });

    const container = document.getElementById('builder-fields-container');
    container.innerHTML = '';

    if (fieldsToRender.length === 0) {
      container.innerHTML = `
        <p style="font-size:13px;color:var(--mds-text-muted);padding:4px 0;">
          No custom variables required. Copy this prompt directly or open Webex to paste it.
        </p>
      `;
    } else {
      fieldsToRender.forEach((field, idx) => {
        const group = document.createElement('div');
        group.className = 'form-group';
        const inputId = `builder-field-${idx}`;
        const isLong =
          (field.default && field.default.length > 60) ||
          /notes|question|threat|context|details|summary|email|agenda|body/i.test(field.name);

        const controlHtml = isLong
          ? `<textarea id="${inputId}" class="form-textarea" data-var="${escapeHtml(field.name)}" placeholder="${escapeHtml(field.placeholder || '')}" rows="3">${escapeHtml(this.fieldValues[field.name])}</textarea>`
          : `<input id="${inputId}" type="text" class="form-input" data-var="${escapeHtml(field.name)}" placeholder="${escapeHtml(field.placeholder || '')}" value="${escapeHtml(this.fieldValues[field.name])}">`;

        group.innerHTML = `
          <label class="form-label" for="${inputId}">
            <span>${escapeHtml(field.label)}</span>
            <span class="form-var-code">{${escapeHtml(field.name)}}</span>
          </label>
          ${controlHtml}
        `;
        container.appendChild(group);
      });

      container.querySelectorAll('[data-var]').forEach(input => {
        input.addEventListener('input', (e) => {
          const varName = e.target.getAttribute('data-var');
          this.fieldValues[varName] = e.target.value;
          this.updateLivePreview();
        });
      });
    }

    this.updateLivePreview();
    this.scrimEl.classList.add('active');
    document.body.style.overflow = 'hidden';

    // Focus first parameter input for fast keyboard workflow
    const firstInput = container.querySelector('input, textarea');
    if (firstInput) setTimeout(() => firstInput.focus(), 180);
  }

  close() {
    if (!this.scrimEl) return;
    this.scrimEl.classList.remove('active');
    document.body.style.overflow = '';
    this.currentPrompt = null;
  }

  _syncPinButton(pinned) {
    const pinBtn = document.getElementById('builder-pin-btn');
    if (!pinBtn) return;
    pinBtn.classList.toggle('pinned', pinned);
    pinBtn.title = pinned ? 'Unpin prompt' : 'Pin prompt';
    pinBtn.setAttribute('aria-pressed', String(pinned));
    pinBtn.innerHTML = icon('star', 17, '', pinned ? 'currentColor' : 'none');
  }

  getGeneratedPromptText(asHtml = false) {
    if (!this.currentPrompt || !this.currentPrompt.template) return '';
    let result = this.currentPrompt.template;

    if (asHtml) {
      result = escapeHtml(result);
      for (const [key, val] of Object.entries(this.fieldValues)) {
        const hasVal = Boolean(val && val.trim() !== '');
        const displayVal = hasVal ? escapeHtml(val) : `{${key}}`;
        const cls = hasVal ? 'var-highlight' : 'var-highlight var-empty';
        const regex = new RegExp(`\\{${key}\\}`, 'g');
        result = result.replace(regex, `<span class="${cls}">${displayVal}</span>`);
      }
      return result;
    }

    for (const [key, val] of Object.entries(this.fieldValues)) {
      const replacement = val && val.trim() !== '' ? val : `{${key}}`;
      const regex = new RegExp(`\\{${key}\\}`, 'g');
      result = result.replace(regex, replacement);
    }
    return result;
  }

  updateLivePreview() {
    const previewEl = document.getElementById('builder-preview-text');
    if (previewEl) {
      previewEl.innerHTML = this.getGeneratedPromptText(true);
    }
  }

  async handleCopy() {
    const ok = await copyToClipboard(this.getGeneratedPromptText(false));
    showToast(ok ? 'Prompt copied to clipboard.' : 'Failed to copy to clipboard.', ok ? 'success' : 'error');
  }

  async handleCopyAndOpenWebex() {
    if (!this.currentPrompt) return;
    await copyToClipboard(this.getGeneratedPromptText(false));
    const botMeta = getBotMeta(this.currentPrompt.target_bot);
    openWebexBot(this.currentPrompt.target_bot);
    showToast(`Copied! Opening Webex (${botMeta.name}) — press Paste`, 'success', 3800);
  }

  _extractVariables(template) {
    if (!template) return [];
    const matches = template.match(/\{([a-zA-Z0-9_]+)\}/g);
    if (!matches) return [];
    const seen = new Set();
    matches.forEach(m => seen.add(m.slice(1, -1)));
    return Array.from(seen);
  }
}

export const promptBuilder = new PromptBuilder();
