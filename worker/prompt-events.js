/**
 * Cloudflare Worker: First-Party Zero-PII Telemetry Proxy
 * Dual-writes every validated interaction in parallel to:
 *   1. Cloudflare D1 (TELEMETRY_DB) -> 0-second live dashboard analytics
 *   2. GA4 Measurement Protocol (G-TYGPY7VR7K) -> long-term GA4 & Looker Studio
 *
 * Route: https://nav.yappit.org/api/e*
 * Encrypted Worker Secret required: GA4_API_SECRET (never committed to git)
 * D1 Binding: TELEMETRY_DB (prompt-nav-telemetry, $0 Free tier)
 */

const GA4_MEASUREMENT_ID = 'G-TYGPY7VR7K';
const ALLOWED_ORIGIN = 'https://nav.yappit.org';

const ALLOWED_EVENTS = new Set([
  'page_view',
  'session_engaged',
  'page_exit',
  'prompt_open',
  'prompt_customize',
  'prompt_copy',
  'prompt_webex_launch',
  'prompt_drawer_close',
  'prompt_pin',
  'prompt_edit',
  'prompt_create',
  'prompt_delete',
  'view_change',
  'role_tab_select',
  'filter_apply',
  'search',
  'feedback_open',
  'feedback_submit',
  'suggestion_submit',
  'theme_toggle'
]);

const ALLOWED_STRING_PARAMS = new Set([
  'page_location',
  'page_title',
  'page_referrer',
  'prompt_id',
  'prompt_title',
  'prompt_role',
  'prompt_category',
  'source_ui',
  'feedback_sentiment',
  'was_customized',
  'dwell_bucket',
  'search_term'
]);

const ALLOWED_NUMBER_PARAMS = new Set([
  'session_id',
  'engagement_time_msec',
  'dwell_seconds',
  'interactions_count'
]);

function corsHeaders(origin) {
  return {
    'Access-Control-Allow-Origin': origin === ALLOWED_ORIGIN ? ALLOWED_ORIGIN : ALLOWED_ORIGIN,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Vary': 'Origin'
  };
}

function detectDeviceType(ua) {
  const s = (ua || '').toLowerCase();
  if (/ipad|tablet|playbook|silk|(android(?!.*mobile))/i.test(s)) return 'tablet';
  if (/mobile|iphone|ipod|android.*mobile|blackberry|iemobile|opera mini/i.test(s)) return 'mobile';
  return 'desktop';
}

function cleanStr(val, maxLen = 100) {
  if (typeof val !== 'string') return '';
  const trimmed = val.trim().slice(0, maxLen);
  // Extra zero-PII guard: drop values containing email addresses
  if (trimmed.includes('@') && !trimmed.startsWith('https://')) return '';
  return trimmed;
}

async function writeToD1(db, clientId, events, visitorCountry, deviceType) {
  if (!db || events.length === 0) return;
  const nowMs = Date.now();
  const day = new Date(nowMs).toISOString().slice(0, 10);

  const stmt = db.prepare(`
    INSERT INTO prompt_events (
      ts, day, client_id, session_id, event_name,
      prompt_id, prompt_title, prompt_role, prompt_category,
      source_ui, feedback_sentiment, was_customized,
      dwell_bucket, dwell_seconds, search_term,
      visitor_country, device_type
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const batch = events.map(ev => {
    const p = ev.params || {};
    return stmt.bind(
      nowMs,
      day,
      clientId,
      String(p.session_id || ''),
      ev.name,
      p.prompt_id || '',
      p.prompt_title || '',
      p.prompt_role || '',
      p.prompt_category || '',
      p.source_ui || '',
      p.feedback_sentiment || '',
      p.was_customized || '',
      p.dwell_bucket || '',
      Number(p.dwell_seconds) || 0,
      p.search_term || '',
      visitorCountry,
      deviceType
    );
  });

  await db.batch(batch);
}

async function forwardToGa4(apiSecret, clientId, events) {
  if (!apiSecret || events.length === 0) return;
  const mpUrl = `https://www.google-analytics.com/mp/collect?measurement_id=${encodeURIComponent(GA4_MEASUREMENT_ID)}&api_secret=${encodeURIComponent(apiSecret)}`;
  await fetch(mpUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_id: clientId,
      events
    })
  });
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }

    if (request.method !== 'POST') {
      return new Response(null, { status: 405, headers: corsHeaders(origin) });
    }

    if (origin && origin !== ALLOWED_ORIGIN) {
      return new Response(null, { status: 403, headers: corsHeaders(origin) });
    }

    let body;
    try {
      const rawText = await request.text();
      if (rawText.length > 16384) {
        return new Response(null, { status: 413, headers: corsHeaders(origin) });
      }
      body = JSON.parse(rawText);
    } catch {
      return new Response(null, { status: 400, headers: corsHeaders(origin) });
    }

    const clientId = cleanStr(body.client_id, 64);
    const rawEvents = Array.isArray(body.events) ? body.events.slice(0, 10) : [];
    if (!clientId || rawEvents.length === 0) {
      return new Response(null, { status: 400, headers: corsHeaders(origin) });
    }

    const visitorCountry = (request.cf && request.cf.country) ? String(request.cf.country) : 'ZZ';
    const deviceType = detectDeviceType(request.headers.get('User-Agent'));

    const events = [];
    for (const ev of rawEvents) {
      if (!ev || typeof ev.name !== 'string' || !ALLOWED_EVENTS.has(ev.name)) continue;
      const src = (ev.params && typeof ev.params === 'object') ? ev.params : {};
      const params = {
        visitor_country: visitorCountry,
        device_type: deviceType,
        engagement_time_msec: 100
      };

      for (const [k, v] of Object.entries(src)) {
        if (ALLOWED_STRING_PARAMS.has(k)) {
          const maxLen = k === 'page_location' || k === 'page_referrer' ? 240 : 100;
          const cleaned = cleanStr(String(v), maxLen);
          if (cleaned) params[k] = cleaned;
        } else if (ALLOWED_NUMBER_PARAMS.has(k)) {
          const num = Number(v);
          if (Number.isFinite(num) && num >= 0) params[k] = Math.round(num);
        }
      }

      events.push({ name: ev.name, params });
    }

    if (events.length === 0) {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }

    // Write to D1 (0-second instant analytics) and GA4 MP (long-term + Looker Studio) in parallel
    await Promise.allSettled([
      writeToD1(env.TELEMETRY_DB, clientId, events, visitorCountry, deviceType),
      forwardToGa4(env.GA4_API_SECRET, clientId, events)
    ]);

    return new Response(null, { status: 204, headers: corsHeaders(origin) });
  }
};
