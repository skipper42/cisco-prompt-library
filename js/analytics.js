/**
 * Cisco AI Prompt Navigator — Zero-PII Google Analytics 4 (G-TYGPY7VR7K) Helper
 * Safe no-op if gtag is blocked by ad blockers or offline.
 * Never transmits names, emails, or custom variable inputs.
 */

const MAX_STR = 100;
let searchDebounceTimer = null;

function clean(val) {
  if (val === null || val === undefined) return '';
  return String(val).trim().slice(0, MAX_STR);
}

export function trackEvent(eventName, params = {}) {
  try {
    if (typeof window.gtag !== 'function') return;
    window.gtag('event', eventName, params);
  } catch {
    // Silent no-op
  }
}

export function trackPromptEvent(eventName, prompt, sourceUi = 'card') {
  if (!prompt) return;
  trackEvent(eventName, {
    prompt_id: clean(prompt.id),
    prompt_title: clean(prompt.title),
    prompt_role: clean(prompt.role || 'General'),
    prompt_category: clean(prompt.category || 'General'),
    source_ui: clean(sourceUi)
  });
}

export function trackViewChange(view, sourceUi = 'topbar') {
  trackEvent('view_change', {
    prompt_category: clean(view),
    source_ui: clean(sourceUi)
  });
}

export function trackRoleTab(role) {
  trackEvent('role_tab_select', {
    prompt_role: clean(role || 'all'),
    source_ui: 'role_tabs'
  });
}

export function trackSearch(rawTerm) {
  clearTimeout(searchDebounceTimer);
  const term = clean(rawTerm);
  // Skip empty/1-char inputs and guard against accidental email PII in search box
  if (term.length < 2 || term.includes('@')) return;
  searchDebounceTimer = setTimeout(() => {
    trackEvent('search', { search_term: term });
  }, 800);
}

export function trackFeedback(mode, promptOrMeta, sentiment = '') {
  if (mode === 'suggestion') {
    trackEvent('suggestion_submit', {
      prompt_role: clean(promptOrMeta?.role || 'General'),
      source_ui: 'feedback_dialog'
    });
    return;
  }
  trackEvent('feedback_submit', {
    prompt_id: clean(promptOrMeta?.id),
    prompt_title: clean(promptOrMeta?.title),
    prompt_role: clean(promptOrMeta?.role || 'General'),
    prompt_category: clean(promptOrMeta?.category || 'General'),
    feedback_sentiment: clean(sentiment),
    source_ui: 'feedback_dialog'
  });
}
