/**
 * Cisco AI Prompt Navigator — Native <dialog> Feedback & Prompt Suggestion Module
 * Posts JSON to the same-origin Cloudflare Worker (/api/feedback -> Webex Space).
 */

import { store } from './prompts-store.js?v=20261128e';
import { getBotMeta, showToast } from './webex.js?v=20261128e';
import { trackFeedback, trackFeedbackOpen } from './app-signals.js?v=20261128e';

const FEEDBACK_ENDPOINT =
  window.location.hostname === 'nav.yappit.org'
    ? '/api/feedback'
    : 'https://nav.yappit.org/api/feedback';

class FeedbackDialog {
  constructor() {
    this.dialogEl = null;
    this.mode = 'feedback'; // 'feedback' | 'suggestion'
    this.activePrompt = null;
    this.sentiment = 'needs_tweak';
    this.triggerEl = null;
  }

  init() {
    this.dialogEl = document.getElementById('feedback-dialog');
    if (!this.dialogEl) return;

    document.getElementById('close-feedback-btn')?.addEventListener('click', () => this.close());
    document.getElementById('cancel-feedback-btn')?.addEventListener('click', () => this.close());

    // Backdrop click dismissal
    this.dialogEl.addEventListener('click', (e) => {
      if (e.target === this.dialogEl) this.close();
    });

    this.dialogEl.addEventListener('close', () => {
      const trigger = this.triggerEl;
      this.triggerEl = null;
      if (trigger && typeof trigger.focus === 'function') {
        requestAnimationFrame(() => trigger.focus({ preventScroll: true }));
      }
    });

    // Sentiment toggle buttons
    this.dialogEl.querySelectorAll('.sentiment-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        this.sentiment = btn.getAttribute('data-sentiment');
        this._syncSentimentButtons();
      });
    });

    document.getElementById('feedback-form')?.addEventListener('submit', (e) => this.handleSubmit(e));
  }

  openForPrompt(prompt, triggerEl = null, sourceUi = 'card') {
    if (!this.dialogEl || !prompt) return;
    this.mode = 'feedback';
    this.activePrompt = prompt;
    this.sentiment = 'needs_tweak';
    this.triggerEl = triggerEl;
    trackFeedbackOpen('feedback', prompt, sourceUi);

    const setText = (id, text) => { const el = document.getElementById(id); if (el) el.textContent = text; };
    const setHidden = (id, hidden) => { const el = document.getElementById(id); if (el) el.hidden = hidden; };

    setText('feedback-eyebrow', 'Webex Prompt Feedback');
    setText('feedback-modal-title', 'Share Feedback on Prompt');
    setHidden('feedback-prompt-context', false);
    setHidden('feedback-sentiment-wrap', false);
    setHidden('suggestion-fields-wrap', true);

    setText('feedback-context-title', prompt.title);
    setText('feedback-context-meta', `${prompt.role || 'General'} · ${prompt.category || 'General'}`);

    setText('feedback-comment-label', 'Comments or Suggested Refinement');
    const commentEl = document.getElementById('feedback-comment');
    if (commentEl) {
      commentEl.placeholder = 'What worked well, what was missing, or how should we improve this prompt?';
      commentEl.required = false;
      commentEl.value = '';
    }

    const suggestTitleEl = document.getElementById('suggest-title');
    if (suggestTitleEl) suggestTitleEl.required = false;
    const senderEl = document.getElementById('feedback-sender');
    if (senderEl) senderEl.value = store.getSavedSender();
    const honeypotEl = document.getElementById('feedback-honeypot');
    if (honeypotEl) honeypotEl.value = '';
    setText('submit-feedback-label', 'Send to Webex');
    this._clearStatus();
    this._syncSentimentButtons();

    this.dialogEl.showModal();
    if (commentEl) requestAnimationFrame(() => commentEl.focus());
  }

  openSuggestion(triggerEl = null, sourceUi = 'topbar') {
    if (!this.dialogEl) return;
    this.mode = 'suggestion';
    this.activePrompt = null;
    this.triggerEl = triggerEl;
    trackFeedbackOpen('suggestion', null, sourceUi);

    document.getElementById('feedback-eyebrow').textContent = 'Team Prompt Backlog';
    document.getElementById('feedback-modal-title').textContent = 'Suggest a New Prompt';
    document.getElementById('feedback-prompt-context').hidden = true;
    document.getElementById('feedback-sentiment-wrap').hidden = true;
    document.getElementById('suggestion-fields-wrap').hidden = false;

    const titleEl = document.getElementById('suggest-title');
    titleEl.value = '';
    titleEl.required = true;

    document.getElementById('feedback-comment-label').textContent = 'Use Case or Draft Prompt';
    const commentEl = document.getElementById('feedback-comment');
    commentEl.placeholder = 'Describe the workflow this prompt should solve, or paste a draft prompt template...';
    commentEl.required = true;
    commentEl.value = '';

    document.getElementById('feedback-sender').value = store.getSavedSender();
    document.getElementById('feedback-honeypot').value = '';
    document.getElementById('submit-feedback-label').textContent = 'Submit Suggestion';
    this._clearStatus();

    this.dialogEl.showModal();
    requestAnimationFrame(() => titleEl.focus());
  }

  close() {
    if (this.dialogEl?.open) this.dialogEl.close();
  }

  _syncSentimentButtons() {
    this.dialogEl?.querySelectorAll('.sentiment-btn').forEach(btn => {
      btn.setAttribute('aria-pressed', String(btn.getAttribute('data-sentiment') === this.sentiment));
    });
  }

  _showError(msg) {
    const el = document.getElementById('feedback-status');
    if (!el) return;
    el.textContent = msg;
    el.hidden = false;
  }

  _clearStatus() {
    const el = document.getElementById('feedback-status');
    if (el) {
      el.hidden = true;
      el.textContent = '';
    }
  }

  async handleSubmit(e) {
    e.preventDefault();
    this._clearStatus();

    const submitBtn = document.getElementById('submit-feedback-btn');
    const submitLabel = document.getElementById('submit-feedback-label');
    const sender = document.getElementById('feedback-sender').value.trim();
    const comment = document.getElementById('feedback-comment').value.trim();
    const honeypot = document.getElementById('feedback-honeypot').value;

    if (sender) store.setSavedSender(sender);

    let payload;
    const bot = getBotMeta();
    if (this.mode === 'suggestion') {
      const title = document.getElementById('suggest-title').value.trim();
      const role = document.getElementById('suggest-role').value;
      if (!title || !comment) {
        this._showError('Please provide both a prompt title and use case / draft.');
        return;
      }
      payload = {
        type: 'suggestion',
        title,
        role,
        target_bot: bot.name,
        comment,
        sender,
        website: honeypot,
        page_url: window.location.href
      };
    } else {
      payload = {
        type: 'feedback',
        prompt_id: this.activePrompt?.id || '',
        prompt_title: this.activePrompt?.title || '',
        role: this.activePrompt?.role || '',
        target_bot: bot.name,
        sentiment: this.sentiment,
        comment,
        sender,
        website: honeypot,
        page_url: window.location.href
      };
    }

    const origLabel = submitLabel.textContent;
    submitBtn.disabled = true;
    submitLabel.textContent = 'Sending...';

    try {
      const res = await fetch(FEEDBACK_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.ok) {
        throw new Error(body.error || `Request failed (${res.status})`);
      }

      if (this.mode === 'suggestion') {
        trackFeedback('suggestion', { title: payload.title, role: payload.role });
      } else {
        trackFeedback('feedback', this.activePrompt, this.sentiment);
      }
      this.close();
      showToast(
        this.mode === 'suggestion'
          ? 'Prompt suggestion sent to the team Webex Space.'
          : 'Feedback sent to the team Webex Space. Thank you!',
        'success',
        3600
      );
    } catch (err) {
      this._showError(`Could not send feedback right now: ${err.message}`);
    } finally {
      submitBtn.disabled = false;
      submitLabel.textContent = origLabel;
    }
  }
}

export const feedbackDialog = new FeedbackDialog();
