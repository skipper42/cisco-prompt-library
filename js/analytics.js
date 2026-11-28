/**
 * Cisco AI Prompt Navigator — First-Party Zero-PII Analytics Client
 * Sends all events to https://nav.yappit.org/api/e (Cloudflare Worker -> GA4 MP).
 * Works even with ad blockers (uBlock Origin, Brave, strict corporate filters).
 * Zero third-party browser requests, zero PII ever collected or transmitted.
 */

const ENDPOINT =
  window.location.hostname === 'nav.yappit.org'
    ? '/api/e'
    : null; // Only transmit live from production nav.yappit.org

const CLIENT_ID_KEY = 'nav_anon_cid_v1';
const SESSION_ID_KEY = 'nav_anon_sid_v1';
const MAX_STR = 100;

let searchDebounceTimer = null;
let pageStartMs = Date.now();
let interactionCount = 0;
let engagedSent = false;
let exitSentForVisit = false;

function clean(val, max = MAX_STR) {
  if (val === null || val === undefined) return '';
  const s = String(val).trim().slice(0, max);
  if (s.includes('@') && !s.startsWith('https://')) return '';
  return s;
}

function getClientId() {
  try {
    let cid = localStorage.getItem(CLIENT_ID_KEY);
    if (!cid) {
      const rand = Math.floor(1000000000 + Math.random() * 9000000000);
      const ts = Math.floor(Date.now() / 1000);
      cid = `${rand}.${ts}`;
      localStorage.setItem(CLIENT_ID_KEY, cid);
    }
    return cid;
  } catch {
    return `${Math.floor(1000000000 + Math.random() * 9000000000)}.${Math.floor(Date.now() / 1000)}`;
  }
}

function getSessionId() {
  try {
    let sid = sessionStorage.getItem(SESSION_ID_KEY);
    if (!sid) {
      sid = String(Math.floor(Date.now() / 1000));
      sessionStorage.setItem(SESSION_ID_KEY, sid);
    }
    return Number(sid);
  } catch {
    return Math.floor(Date.now() / 1000);
  }
}

export function getDwellBucket(seconds) {
  if (seconds < 10) return '<10s bounce';
  if (seconds < 30) return '10-30s skim';
  if (seconds < 120) return '30s-2m active';
  return '2m+ deep';
}

function dispatch(events, useBeacon = false) {
  if (!ENDPOINT || !Array.isArray(events) || events.length === 0) return;

  const sessionId = getSessionId();
  const payload = JSON.stringify({
    client_id: getClientId(),
    events: events.map(ev => ({
      name: ev.name,
      params: {
        session_id: sessionId,
        page_location: window.location.href.slice(0, 240),
        page_title: document.title.slice(0, 100),
        ...ev.params
      }
    }))
  });

  try {
    if (useBeacon && typeof navigator.sendBeacon === 'function') {
      const blob = new Blob([payload], { type: 'application/json' });
      if (navigator.sendBeacon(ENDPOINT, blob)) return;
    }
    fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
      keepalive: true
    }).catch(() => {});
  } catch {
    // Silent no-op
  }
}

export function initAnalytics() {
  pageStartMs = Date.now();
  interactionCount = 0;
  engagedSent = false;
  exitSentForVisit = false;

  // 1. Initial page_view
  dispatch([{
    name: 'page_view',
    params: {
      page_referrer: clean(document.referrer, 240),
      engagement_time_msec: 100
    }
  }]);

  // 2. 15-second active dwell milestone
  setTimeout(() => {
    if (document.visibilityState === 'visible' && !engagedSent) {
      engagedSent = true;
      dispatch([{
        name: 'session_engaged',
        params: {
          dwell_seconds: 15,
          dwell_bucket: '10-30s skim',
          interactions_count: interactionCount,
          engagement_time_msec: 15000
        }
      }]);
    }
  }, 15000);

  // 3. Exit / tab-hide dwell-time beacon (measures quick bounce vs sustained use)
  const sendExit = () => {
    if (exitSentForVisit) return;
    exitSentForVisit = true;
    const secs = Math.max(1, Math.round((Date.now() - pageStartMs) / 1000));
    dispatch([{
      name: 'page_exit',
      params: {
        dwell_seconds: secs,
        dwell_bucket: getDwellBucket(secs),
        interactions_count: interactionCount,
        source_ui: interactionCount > 0 ? 'engaged_exit' : 'passive_bounce',
        engagement_time_msec: Math.min(secs * 1000, 3600000)
      }
    }], true);
  };

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      sendExit();
    } else if (document.visibilityState === 'visible') {
      // Allow a fresh exit measurement if they return to the tab later
      exitSentForVisit = false;
      pageStartMs = Date.now();
    }
  });
  window.addEventListener('pagehide', sendExit);
}

export function trackEvent(eventName, params = {}, useBeacon = false) {
  interactionCount += 1;
  dispatch([{ name: eventName, params }], useBeacon);
}

export function trackPromptEvent(eventName, prompt, sourceUi = 'card', extra = {}) {
  if (!prompt) return;
  const useBeacon = eventName === 'prompt_webex_launch';
  trackEvent(eventName, {
    prompt_id: clean(prompt.id),
    prompt_title: clean(prompt.title),
    prompt_role: clean(prompt.role || 'General'),
    prompt_category: clean(prompt.category || 'General'),
    source_ui: clean(sourceUi),
    ...extra
  }, useBeacon);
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

export function trackFilterApply(kind, value) {
  trackEvent('filter_apply', {
    prompt_category: clean(value),
    source_ui: clean(kind)
  });
}

export function trackThemeToggle(theme) {
  trackEvent('theme_toggle', {
    source_ui: clean(theme)
  });
}

export function trackSearch(rawTerm) {
  clearTimeout(searchDebounceTimer);
  const term = clean(rawTerm);
  if (term.length < 2) return;
  searchDebounceTimer = setTimeout(() => {
    trackEvent('search', { search_term: term });
  }, 800);
}

export function trackFeedbackOpen(mode, prompt, sourceUi) {
  trackEvent('feedback_open', {
    prompt_id: clean(prompt?.id || ''),
    prompt_title: clean(prompt?.title || (mode === 'suggestion' ? 'New Prompt Suggestion' : '')),
    prompt_role: clean(prompt?.role || ''),
    source_ui: clean(sourceUi || mode)
  });
}

export function trackFeedback(mode, promptOrMeta, sentiment = '') {
  if (mode === 'suggestion') {
    trackEvent('suggestion_submit', {
      prompt_title: clean(promptOrMeta?.title || ''),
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
