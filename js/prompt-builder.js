/**
 * Cisco AI Prompt Navigator — Native <dialog> Slide-Over Prompt Builder Drawer
 * Freeform variable substitution with live preview, focus restoration & Webex handoff.
 */

import { store } from './prompts-store.js?v=20261128e';
import { feedbackDialog } from './feedback.js?v=20261128e';
import { icon } from './icons.js?v=20261128e';
import { copyToClipboard, escapeHtml, getBotMeta, openWebexBot, showToast } from './webex.js?v=20261128e';
import { getDwellBucket, trackPromptEvent } from './app-signals.js?v=20261128e';

class PromptBuilder {
  constructor() {
    this.dialogEl = null;
    this.currentPrompt = null;
    this.fieldValues = {};
    this.triggerEl = null;
    this.wasCustomized = false;
    this.actionOutcome = 'abandoned'; // 'abandoned' | 'copied' | 'webex'
    this.openedAtMs = 0;
  }

  init() {
    this.dialogEl = document.getElementById('prompt-builder-drawer');
    if (!this.dialogEl) return;

    document.getElementById('close-builder-btn')?.addEventListener('click', () => this.close());

    // Backdrop click dismissal (native <dialog> outer click)
    this.dialogEl.addEventListener('click', (e) => {
      if (e.target === this.dialogEl) {
        const rect = this.dialogEl.getBoundingClientRect();
        const outside =
          e.clientX < rect.left ||
          e.clientX > rect.right ||
          e.clientY < rect.top ||
          e.clientY > rect.bottom;
        if (outside) this.close();
      }
    });

    // Focus restoration + drawer outcome telemetry on close (copied vs webex vs abandoned)
    this.dialogEl.addEventListener('close', () => {
      if (this.currentPrompt) {
        const secs = Math.max(1, Math.round((Date.now() - this.openedAtMs) / 1000));
        trackPromptEvent('prompt_drawer_close', this.currentPrompt, this.actionOutcome, {
          was_customized: this.wasCustomized ? 'yes' : 'no',
          dwell_seconds: secs,
          dwell_bucket: getDwellBucket(secs)
        });
      }
      const trigger = this.triggerEl;
      this.triggerEl = null;
      this.currentPrompt = null;
      if (trigger && typeof trigger.focus === 'function') {
        requestAnimationFrame(() => trigger.focus({ preventScroll: true }));
      }
    });

    document.getElementById('builder-copy-btn')?.addEventListener('click', () => this.handleCopy());
    document.getElementById('builder-copy-webex-btn')?.addEventListener('click', () => this.handleCopyAndOpenWebex());

    document.getElementById('builder-pin-btn')?.addEventListener('click', () => {
      if (!this.currentPrompt) return;
      const pinned = store.togglePin(this.currentPrompt.id);
      this._syncPinButton(pinned);
      trackPromptEvent('prompt_pin', this.currentPrompt, pinned ? 'drawer_pin' : 'drawer_unpin');
      showToast(pinned ? 'Prompt pinned to favorites.' : 'Prompt unpinned.', 'info', 2000);
    });

    const openFeedback = (e) => {
      if (!this.currentPrompt) return;
      const promptRef = this.currentPrompt;
      feedbackDialog.openForPrompt(promptRef, e.currentTarget, 'drawer');
    };

    document.getElementById('builder-feedback-btn')?.addEventListener('click', openFeedback);
    document.getElementById('builder-footer-feedback-btn')?.addEventListener('click', openFeedback);
  }

  open(prompt, triggerEl = null) {
    if (!prompt || !this.dialogEl) return;
    this.currentPrompt = prompt;
    this.fieldValues = {};
    this.triggerEl = triggerEl;
    this.wasCustomized = false;
    this.actionOutcome = 'abandoned';
    this.openedAtMs = Date.now();

    const bot = getBotMeta();
    document.getElementById('builder-title').textContent = prompt.title;

    const descEl = document.getElementById('builder-desc');
    descEl.textContent = prompt.description || '';
    descEl.hidden = !prompt.description;

    const badgeEl = document.getElementById('builder-bot-badge');
    badgeEl.className = `bot-pill ${bot.pillClass}`;
    badgeEl.innerHTML = `<span class="bot-dot ${bot.dotClass}"></span>${escapeHtml(bot.name)}`;

    document.getElementById('builder-bot-email').textContent = bot.email;
    this._syncPinButton(store.isPinned(prompt.id));

    // Extract placeholders and merge configured field metadata
    const templateVars = this._extractVariables(prompt.template);
    const fieldsMap = new Map();
    if (Array.isArray(prompt.fields)) {
      prompt.fields.forEach(f => { if (f && f.name) fieldsMap.set(f.name, f); });
    }

    const fields = templateVars.map(varName => {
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

    if (fields.length === 0) {
      container.innerHTML = `<p style="font-size:13.5px;color:var(--mds-text-muted);">No variables required — copy this prompt directly or open Webex to paste it.</p>`;
    } else {
      fields.forEach((field, idx) => {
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
            <span class="form-var-code mono">{${escapeHtml(field.name)}}</span>
          </label>
          ${controlHtml}
        `;
        container.appendChild(group);
      });

      container.querySelectorAll('[data-var]').forEach(input => {
        input.addEventListener('input', (e) => {
          this.fieldValues[e.target.getAttribute('data-var')] = e.target.value;
          if (!this.wasCustomized) {
            this.wasCustomized = true;
            trackPromptEvent('prompt_customize', this.currentPrompt, 'drawer', { was_customized: 'yes' });
          }
          this.updateLivePreview();
        });
      });
    }

    this.updateLivePreview();
    if (!this.dialogEl.open) {
      this.dialogEl.showModal();
    }
    trackPromptEvent('prompt_open', prompt, 'drawer');

    const firstInput = container.querySelector('input, textarea');
    if (firstInput) requestAnimationFrame(() => firstInput.focus());
  }

  close() {
    if (this.dialogEl?.open) this.dialogEl.close();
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
    if (ok && this.currentPrompt) {
      if (this.actionOutcome === 'abandoned') this.actionOutcome = 'copied';
      trackPromptEvent('prompt_copy', this.currentPrompt, 'drawer', {
        was_customized: this.wasCustomized ? 'yes' : 'no'
      });
    }
    showToast(ok ? 'Prompt copied to clipboard.' : 'Failed to copy to clipboard.', ok ? 'success' : 'error');
  }

  async handleCopyAndOpenWebex() {
    if (!this.currentPrompt) return;
    await copyToClipboard(this.getGeneratedPromptText(false));
    this.actionOutcome = 'webex';
    trackPromptEvent('prompt_webex_launch', this.currentPrompt, 'drawer', {
      was_customized: this.wasCustomized ? 'yes' : 'no'
    });
    const bot = getBotMeta();
    openWebexBot();
    showToast(`Copied! Opening Webex (${bot.name}) — press Paste`, 'success', 3800);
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
