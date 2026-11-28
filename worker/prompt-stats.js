/**
 * Cloudflare Worker: Passcode-Gated Live Analytics API for Prompt Navigator
 * Route: https://nav.yappit.org/api/stats*
 *
 * Primary Engine: Cloudflare D1 (TELEMETRY_DB) -> 0-second live prompt-level analytics
 * Fallback Engine: GA4 Data API (Property 566098578) -> used if D1 has 0 rows or ?source=ga4
 *
 * Encrypted Worker Secrets required (NEVER committed to git):
 *   - DASHBOARD_PASSCODE   : Shared team passcode (validated via X-Dashboard-Passcode header)
 *   - GA4_SA_EMAIL         : Google Cloud Service Account client_email
 *   - GA4_SA_PRIVATE_KEY   : Google Cloud Service Account PKCS#8 PEM private key
 */

const GA4_PROPERTY_ID = '566098578';
const ALLOWED_ORIGIN = 'https://nav.yappit.org';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GA4_SCOPE = 'https://www.googleapis.com/auth/analytics.readonly';
const DATA_API_BASE = `https://analyticsdata.googleapis.com/v1beta/properties/${GA4_PROPERTY_ID}`;

const D1_CACHE_TTL_MS = 5 * 1000;   // 5s cache for instant D1 reads (?refresh=1 bypasses)
const GA4_CACHE_TTL_MS = 60 * 1000; // 60s cache for GA4 fallback
const ALLOWED_DAYS = new Set([7, 28, 90]);
const BUCKET_ORDER = ['<10s bounce', '10-30s skim', '30s-2m active', '2m+ deep'];

let cachedToken = null;
const reportCache = new Map(); // cacheKey -> { tsMs, ttlMs, payload }

function corsHeaders(origin) {
  const allowOrigin = origin === ALLOWED_ORIGIN ? ALLOWED_ORIGIN : ALLOWED_ORIGIN;
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Dashboard-Passcode',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin'
  };
}

function jsonResponse(data, status = 200, origin = '') {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'private, no-store, max-age=0',
      'X-Robots-Tag': 'noindex, nofollow',
      ...corsHeaders(origin)
    }
  });
}

async function constantTimeEqual(a, b) {
  const enc = new TextEncoder();
  const [hashA, hashB] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(String(a || ''))),
    crypto.subtle.digest('SHA-256', enc.encode(String(b || '')))
  ]);
  const viewA = new Uint8Array(hashA);
  const viewB = new Uint8Array(hashB);
  let diff = 0;
  for (let i = 0; i < viewA.length; i++) {
    diff |= viewA[i] ^ viewB[i];
  }
  return diff === 0;
}

function buildDateSeries(days) {
  const dates = [];
  const now = new Date();
  for (let i = days; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - i));
    const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, '0');
    const day = String(d.getUTCDate()).padStart(2, '0');
    dates.push(`${y}-${m}-${day}`);
  }
  return dates;
}

/* ==========================================================================
   PRIMARY: 0-Second Instant Cloudflare D1 Analytics Engine
   ========================================================================== */
async function fetchFromD1(db, days) {
  if (!db) return null;

  const nowMs = Date.now();
  const sinceMs = nowMs - (days * 86400 * 1000);
  const rtSinceMs = nowMs - (30 * 60 * 1000);

  const [
    summaryRes,
    rtRes,
    dailyRes,
    dwellRes,
    funnelRes,
    countriesRes,
    devicesRes,
    rolesRes,
    feedbackRes,
    suggestionsRes,
    searchesRes
  ] = await db.batch([
    // 0: Summary KPIs
    db.prepare(`
      SELECT
        COUNT(*) AS total_events,
        COUNT(DISTINCT client_id) AS visitors,
        COUNT(DISTINCT CASE WHEN session_id != '' THEN session_id ELSE client_id END) AS sessions,
        SUM(CASE WHEN event_name = 'page_view' THEN 1 ELSE 0 END) AS page_views,
        SUM(CASE WHEN event_name = 'prompt_open' THEN 1 ELSE 0 END) AS prompts_opened,
        SUM(CASE WHEN event_name = 'prompt_copy' THEN 1 ELSE 0 END) AS prompts_copied,
        SUM(CASE WHEN event_name = 'prompt_webex_launch' THEN 1 ELSE 0 END) AS prompts_webex,
        SUM(CASE WHEN event_name = 'prompt_customize' THEN 1 ELSE 0 END) AS prompts_customized,
        SUM(CASE WHEN event_name = 'prompt_edit' THEN 1 ELSE 0 END) AS prompts_edited,
        SUM(CASE WHEN event_name = 'prompt_pin' THEN 1 ELSE 0 END) AS prompts_pinned,
        SUM(CASE WHEN event_name = 'feedback_submit' THEN 1 ELSE 0 END) AS feedback_count,
        SUM(CASE WHEN event_name = 'suggestion_submit' THEN 1 ELSE 0 END) AS suggestion_count,
        SUM(CASE WHEN event_name = 'session_engaged' THEN 1 ELSE 0 END) AS session_engaged_15s,
        SUM(CASE WHEN event_name = 'page_exit' AND source_ui = 'engaged_exit' THEN 1 ELSE 0 END) AS engaged_exits,
        SUM(CASE WHEN event_name = 'page_exit' AND source_ui != 'engaged_exit' THEN 1 ELSE 0 END) AS passive_bounces,
        COALESCE(AVG(CASE WHEN event_name = 'page_exit' AND dwell_seconds > 0 THEN dwell_seconds END), 0) AS avg_dwell
      FROM prompt_events
      WHERE ts >= ?
    `).bind(sinceMs),

    // 1: Realtime (last 30 minutes)
    db.prepare(`
      SELECT
        COUNT(*) AS total_events,
        COUNT(DISTINCT client_id) AS active_users,
        SUM(CASE WHEN event_name = 'page_view' THEN 1 ELSE 0 END) AS page_views,
        SUM(CASE WHEN event_name = 'prompt_open' THEN 1 ELSE 0 END) AS prompts_opened,
        SUM(CASE WHEN event_name IN ('prompt_copy', 'prompt_webex_launch') THEN 1 ELSE 0 END) AS prompts_used,
        SUM(CASE WHEN event_name IN ('feedback_submit', 'suggestion_submit') THEN 1 ELSE 0 END) AS feedback
      FROM prompt_events
      WHERE ts >= ?
    `).bind(rtSinceMs),

    // 2: Daily Activity Timeline
    db.prepare(`
      SELECT
        day,
        SUM(CASE WHEN event_name = 'page_view' THEN 1 ELSE 0 END) AS page_views,
        SUM(CASE WHEN event_name = 'prompt_open' THEN 1 ELSE 0 END) AS opened,
        SUM(CASE WHEN event_name = 'prompt_copy' THEN 1 ELSE 0 END) AS copied,
        SUM(CASE WHEN event_name = 'prompt_webex_launch' THEN 1 ELSE 0 END) AS webex,
        SUM(CASE WHEN event_name IN ('feedback_submit', 'suggestion_submit') THEN 1 ELSE 0 END) AS feedback
      FROM prompt_events
      WHERE ts >= ?
      GROUP BY day
      ORDER BY day ASC
    `).bind(sinceMs),

    // 3: Stay vs Quick Bounce (dwell_bucket)
    db.prepare(`
      SELECT
        dwell_bucket AS bucket,
        SUM(CASE WHEN source_ui = 'engaged_exit' THEN 1 ELSE 0 END) AS engaged,
        SUM(CASE WHEN source_ui != 'engaged_exit' THEN 1 ELSE 0 END) AS passive,
        COUNT(*) AS total,
        COALESCE(AVG(dwell_seconds), 0) AS avg_sec
      FROM prompt_events
      WHERE ts >= ? AND event_name = 'page_exit' AND dwell_bucket != ''
      GROUP BY dwell_bucket
    `).bind(sinceMs),

    // 4: Prompt Funnel per prompt_title
    db.prepare(`
      SELECT
        prompt_title AS title,
        SUM(CASE WHEN event_name = 'prompt_open' THEN 1 ELSE 0 END) AS opened,
        SUM(CASE WHEN event_name = 'prompt_customize' THEN 1 ELSE 0 END) AS customized,
        SUM(CASE WHEN event_name = 'prompt_copy' THEN 1 ELSE 0 END) AS copied,
        SUM(CASE WHEN event_name = 'prompt_webex_launch' THEN 1 ELSE 0 END) AS webex,
        SUM(CASE WHEN event_name IN ('prompt_copy', 'prompt_webex_launch') AND was_customized = 'yes' THEN 1 ELSE 0 END) AS used_customized,
        SUM(CASE WHEN event_name = 'prompt_drawer_close' AND source_ui = 'abandoned_without_copy' THEN 1 ELSE 0 END) AS abandoned,
        SUM(CASE WHEN event_name = 'prompt_pin' THEN 1 ELSE 0 END) AS pinned,
        SUM(CASE WHEN event_name = 'prompt_edit' THEN 1 ELSE 0 END) AS edited,
        SUM(CASE WHEN event_name = 'feedback_submit' THEN 1 ELSE 0 END) AS feedback
      FROM prompt_events
      WHERE ts >= ?
        AND prompt_title != ''
        AND event_name IN (
          'prompt_open', 'prompt_customize', 'prompt_copy', 'prompt_webex_launch',
          'prompt_drawer_close', 'prompt_pin', 'prompt_edit', 'feedback_submit'
        )
      GROUP BY prompt_title
    `).bind(sinceMs),

    // 5: Countries
    db.prepare(`
      SELECT
        visitor_country AS code,
        COUNT(DISTINCT client_id) AS users,
        COUNT(*) AS events
      FROM prompt_events
      WHERE ts >= ? AND visitor_country != '' AND visitor_country != 'ZZ'
      GROUP BY visitor_country
      ORDER BY users DESC, events DESC
      LIMIT 30
    `).bind(sinceMs),

    // 6: Devices
    db.prepare(`
      SELECT
        LOWER(device_type) AS type,
        COUNT(DISTINCT client_id) AS users,
        COUNT(*) AS events
      FROM prompt_events
      WHERE ts >= ? AND device_type != ''
      GROUP BY LOWER(device_type)
      ORDER BY users DESC, events DESC
      LIMIT 10
    `).bind(sinceMs),

    // 7: Roles
    db.prepare(`
      SELECT
        prompt_role AS role,
        COUNT(*) AS events
      FROM prompt_events
      WHERE ts >= ?
        AND prompt_role != ''
        AND LOWER(prompt_role) != 'all'
        AND event_name IN ('prompt_open', 'prompt_copy', 'prompt_webex_launch', 'role_tab_select')
      GROUP BY prompt_role
      ORDER BY events DESC
      LIMIT 20
    `).bind(sinceMs),

    // 8: Feedback Sentiment by Prompt
    db.prepare(`
      SELECT
        COALESCE(NULLIF(prompt_title, ''), 'General Feedback') AS title,
        SUM(CASE WHEN feedback_sentiment = 'worked_great' THEN 1 ELSE 0 END) AS worked_great,
        SUM(CASE WHEN feedback_sentiment = 'needs_tweak' THEN 1 ELSE 0 END) AS needs_tweak,
        SUM(CASE WHEN feedback_sentiment = 'broken' THEN 1 ELSE 0 END) AS broken,
        COUNT(*) AS total
      FROM prompt_events
      WHERE ts >= ? AND event_name = 'feedback_submit'
      GROUP BY title
      ORDER BY total DESC
      LIMIT 100
    `).bind(sinceMs),

    // 9: New Prompt Suggestions
    db.prepare(`
      SELECT
        COALESCE(NULLIF(prompt_title, ''), 'Untitled Idea') AS title,
        COALESCE(NULLIF(prompt_role, ''), 'General') AS role,
        COUNT(*) AS count
      FROM prompt_events
      WHERE ts >= ? AND event_name = 'suggestion_submit'
      GROUP BY title, role
      ORDER BY count DESC
      LIMIT 50
    `).bind(sinceMs),

    // 10: Top Search Queries
    db.prepare(`
      SELECT
        LOWER(TRIM(search_term)) AS term,
        COUNT(*) AS count
      FROM prompt_events
      WHERE ts >= ? AND event_name = 'search' AND TRIM(search_term) != ''
      GROUP BY LOWER(TRIM(search_term))
      ORDER BY count DESC
      LIMIT 40
    `).bind(sinceMs)
  ]);

  const s = summaryRes.results?.[0] || {};
  const totalEvents = Number(s.total_events) || 0;
  if (totalEvents === 0) {
    return null; // Fall back to GA4 until D1 receives its first live events
  }

  const promptsOpened = Number(s.prompts_opened) || 0;
  const promptsCopied = Number(s.prompts_copied) || 0;
  const promptsWebex = Number(s.prompts_webex) || 0;
  const promptsUsed = promptsCopied + promptsWebex;
  const feedbackCount = Number(s.feedback_count) || 0;
  const suggestionCount = Number(s.suggestion_count) || 0;
  const engagedExits = Number(s.engaged_exits) || 0;
  const passiveBounces = Number(s.passive_bounces) || 0;
  const totalExits = engagedExits + passiveBounces;

  const kpis = {
    visitors: Number(s.visitors) || 0,
    sessions: Number(s.sessions) || 0,
    pageViews: Number(s.page_views) || 0,
    totalEvents,
    engagementRate: totalExits > 0 ? Math.round((engagedExits / totalExits) * 1000) / 10 : 0,
    promptsOpened,
    promptsCopied,
    promptsWebex,
    promptsUsed,
    useRatePct: promptsOpened > 0 ? Math.min(100, Math.round((promptsUsed / promptsOpened) * 1000) / 10) : (promptsUsed > 0 ? 100 : 0),
    promptsCustomized: Number(s.prompts_customized) || 0,
    promptsEdited: Number(s.prompts_edited) || 0,
    promptsPinned: Number(s.prompts_pinned) || 0,
    feedbackCount,
    suggestionCount,
    feedbackTotal: feedbackCount + suggestionCount,
    avgDwellSeconds: Math.round(Number(s.avg_dwell) || 0),
    engagedExits,
    passiveBounces,
    sessionEngaged15s: Number(s.session_engaged_15s) || 0
  };

  const rt = rtRes.results?.[0] || {};
  const realtime = {
    activeUsers: Number(rt.active_users) || 0,
    totalEvents: Number(rt.total_events) || 0,
    pageViews: Number(rt.page_views) || 0,
    promptsOpened: Number(rt.prompts_opened) || 0,
    promptsUsed: Number(rt.prompts_used) || 0,
    feedback: Number(rt.feedback) || 0
  };

  const dateAxis = buildDateSeries(days);
  const dailyMap = new Map(
    dateAxis.map(date => [date, { date, pageViews: 0, opened: 0, used: 0, copied: 0, webex: 0, feedback: 0 }])
  );
  for (const row of (dailyRes.results || [])) {
    const date = String(row.day || '');
    if (!date) continue;
    const copied = Number(row.copied) || 0;
    const webex = Number(row.webex) || 0;
    dailyMap.set(date, {
      date,
      pageViews: Number(row.page_views) || 0,
      opened: Number(row.opened) || 0,
      copied,
      webex,
      used: copied + webex,
      feedback: Number(row.feedback) || 0
    });
  }
  const dailyTrend = Array.from(dailyMap.values()).sort((a, b) => a.date.localeCompare(b.date));

  const dwellMap = new Map(
    BUCKET_ORDER.map(b => [b, { bucket: b, engaged: 0, passive: 0, total: 0, avgSeconds: 0 }])
  );
  for (const row of (dwellRes.results || [])) {
    const b = String(row.bucket || '');
    if (!b) continue;
    dwellMap.set(b, {
      bucket: b,
      engaged: Number(row.engaged) || 0,
      passive: Number(row.passive) || 0,
      total: Number(row.total) || 0,
      avgSeconds: Math.round(Number(row.avg_sec) || 0)
    });
  }

  const promptFunnel = (funnelRes.results || [])
    .map(r => {
      const opened = Number(r.opened) || 0;
      const copied = Number(r.copied) || 0;
      const webex = Number(r.webex) || 0;
      const used = copied + webex;
      return {
        title: String(r.title),
        opened,
        customized: Number(r.customized) || 0,
        copied,
        webex,
        used,
        usedCustomized: Number(r.used_customized) || 0,
        abandoned: Number(r.abandoned) || 0,
        pinned: Number(r.pinned) || 0,
        edited: Number(r.edited) || 0,
        feedback: Number(r.feedback) || 0,
        useRatePct: opened > 0 ? Math.min(100, Math.round((used / opened) * 1000) / 10) : (used > 0 ? 100 : 0)
      };
    })
    .sort((a, b) => (b.used - a.used) || (b.opened - a.opened) || a.title.localeCompare(b.title));

  const countries = (countriesRes.results || []).map(r => ({
    code: String(r.code),
    users: Number(r.users) || 0,
    events: Number(r.events) || 0
  }));

  const devices = (devicesRes.results || []).map(r => ({
    type: String(r.type),
    users: Number(r.users) || 0,
    events: Number(r.events) || 0
  }));

  const roles = (rolesRes.results || []).map(r => ({
    role: String(r.role),
    events: Number(r.events) || 0
  }));

  const sentimentTotals = { worked_great: 0, needs_tweak: 0, broken: 0 };
  const byPrompt = (feedbackRes.results || []).map(r => {
    const wg = Number(r.worked_great) || 0;
    const nt = Number(r.needs_tweak) || 0;
    const br = Number(r.broken) || 0;
    sentimentTotals.worked_great += wg;
    sentimentTotals.needs_tweak += nt;
    sentimentTotals.broken += br;
    return {
      title: String(r.title),
      worked_great: wg,
      needs_tweak: nt,
      broken: br,
      total: Number(r.total) || 0
    };
  });

  const suggestions = (suggestionsRes.results || []).map(r => ({
    title: String(r.title),
    role: String(r.role),
    count: Number(r.count) || 0
  }));

  const searches = (searchesRes.results || []).map(r => ({
    term: String(r.term),
    count: Number(r.count) || 0
  }));

  return {
    ok: true,
    source: 'd1_live',
    propertyId: GA4_PROPERTY_ID,
    days,
    generatedAt: new Date().toISOString(),
    realtime,
    kpis,
    dailyTrend,
    dwellBuckets: Array.from(dwellMap.values()),
    promptFunnel,
    countries,
    devices,
    roles,
    feedback: {
      totals: sentimentTotals,
      byPrompt,
      suggestions
    },
    searches
  };
}

/* ==========================================================================
   FALLBACK: Google Analytics 4 Data API (RS256 Service Account)
   ========================================================================== */
function base64UrlEncode(input) {
  let bytes;
  if (typeof input === 'string') bytes = new TextEncoder().encode(input);
  else if (input instanceof ArrayBuffer) bytes = new Uint8Array(input);
  else bytes = input;
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function pemToArrayBuffer(pem) {
  const normalized = String(pem || '')
    .replace(/\\n/g, '\n')
    .replace(/-----BEGIN PRIVATE KEY-----/g, '')
    .replace(/-----END PRIVATE KEY-----/g, '')
    .replace(/\s+/g, '');
  const binary = atob(normalized);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

async function getGoogleAccessToken(env) {
  const nowMs = Date.now();
  if (cachedToken && cachedToken.expMs - 120_000 > nowMs) return cachedToken.token;
  const nowSec = Math.floor(nowMs / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = base64UrlEncode(JSON.stringify({
    iss: env.GA4_SA_EMAIL,
    scope: GA4_SCOPE,
    aud: TOKEN_URL,
    iat: nowSec,
    exp: nowSec + 3600
  }));
  const signingInput = `${header}.${claim}`;
  const privateKey = await crypto.subtle.importKey(
    'pkcs8',
    pemToArrayBuffer(env.GA4_SA_PRIVATE_KEY),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signature = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    privateKey,
    new TextEncoder().encode(signingInput)
  );
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${signingInput}.${base64UrlEncode(signature)}`
    })
  });
  if (!res.ok) throw new Error(`OAuth token exchange failed (${res.status})`);
  const data = await res.json();
  cachedToken = { token: data.access_token, expMs: nowMs + (Number(data.expires_in) || 3600) * 1000 };
  return cachedToken.token;
}

async function ga4Post(token, path, body) {
  const res = await fetch(`${DATA_API_BASE}${path}`, {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`GA4 ${path} failed (${res.status}): ${text.slice(0, 220)}`);
  return JSON.parse(text);
}

function getMetric(row, idx) {
  const n = Number(row?.metricValues?.[idx]?.value);
  return Number.isFinite(n) ? n : 0;
}

function getDim(row, idx) {
  return String(row?.dimensionValues?.[idx]?.value ?? '').trim();
}

function isBlankDim(val) {
  return !val || val === '(not set)' || val === '(other)';
}

function inListFilter(fieldName, values) {
  return { filter: { fieldName, inListFilter: { values, caseSensitive: false } } };
}

function exactFilter(fieldName, value) {
  return { filter: { fieldName, stringFilter: { matchType: 'EXACT', value, caseSensitive: false } } };
}

function formatDateYmd(yyyymmdd) {
  if (!yyyymmdd || yyyymmdd.length !== 8) return yyyymmdd;
  return `${yyyymmdd.slice(0, 4)}-${yyyymmdd.slice(4, 6)}-${yyyymmdd.slice(6, 8)}`;
}

async function fetchFromGa4(env, days) {
  const token = await getGoogleAccessToken(env);
  const dateRanges = [{ startDate: `${days}daysAgo`, endDate: 'today' }];

  const [batch1, batch2, rtUsers, rtEvents] = await Promise.all([
    ga4Post(token, ':batchRunReports', {
      requests: [
        { dateRanges, metrics: [{ name: 'totalUsers' }, { name: 'sessions' }, { name: 'screenPageViews' }, { name: 'eventCount' }, { name: 'engagementRate' }] },
        { dateRanges, dimensions: [{ name: 'eventName' }], metrics: [{ name: 'eventCount' }, { name: 'totalUsers' }], limit: 100 },
        {
          dateRanges,
          dimensions: [{ name: 'date' }, { name: 'eventName' }],
          metrics: [{ name: 'eventCount' }],
          dimensionFilter: inListFilter('eventName', ['page_view', 'prompt_open', 'prompt_copy', 'prompt_webex_launch', 'feedback_submit', 'suggestion_submit']),
          orderBys: [{ dimension: { dimensionName: 'date' }, desc: false }],
          limit: 1000
        },
        {
          dateRanges,
          dimensions: [{ name: 'customEvent:prompt_title' }, { name: 'eventName' }, { name: 'customEvent:source_ui' }, { name: 'customEvent:was_customized' }],
          metrics: [{ name: 'eventCount' }],
          dimensionFilter: inListFilter('eventName', ['prompt_open', 'prompt_customize', 'prompt_copy', 'prompt_webex_launch', 'prompt_drawer_close', 'prompt_pin', 'prompt_edit', 'feedback_submit']),
          limit: 1000
        },
        {
          dateRanges,
          dimensions: [{ name: 'customEvent:dwell_bucket' }, { name: 'customEvent:source_ui' }],
          metrics: [{ name: 'eventCount' }, { name: 'customEvent:dwell_seconds' }],
          dimensionFilter: exactFilter('eventName', 'page_exit'),
          limit: 50
        }
      ]
    }),
    ga4Post(token, ':batchRunReports', {
      requests: [
        { dateRanges, dimensions: [{ name: 'customEvent:visitor_country' }], metrics: [{ name: 'totalUsers' }, { name: 'eventCount' }], orderBys: [{ metric: { metricName: 'totalUsers' }, desc: true }], limit: 50 },
        { dateRanges, dimensions: [{ name: 'customEvent:device_type' }], metrics: [{ name: 'totalUsers' }, { name: 'eventCount' }], orderBys: [{ metric: { metricName: 'totalUsers' }, desc: true }], limit: 20 },
        { dateRanges, dimensions: [{ name: 'customEvent:prompt_role' }], metrics: [{ name: 'eventCount' }], dimensionFilter: inListFilter('eventName', ['prompt_open', 'prompt_copy', 'prompt_webex_launch', 'role_tab_select']), orderBys: [{ metric: { metricName: 'eventCount' }, desc: true }], limit: 30 },
        { dateRanges, dimensions: [{ name: 'eventName' }, { name: 'customEvent:prompt_title' }, { name: 'customEvent:feedback_sentiment' }, { name: 'customEvent:prompt_role' }], metrics: [{ name: 'eventCount' }], dimensionFilter: inListFilter('eventName', ['feedback_submit', 'suggestion_submit']), limit: 250 },
        { dateRanges, dimensions: [{ name: 'searchTerm' }], metrics: [{ name: 'eventCount' }], dimensionFilter: exactFilter('eventName', 'search'), orderBys: [{ metric: { metricName: 'eventCount' }, desc: true }], limit: 40 }
      ]
    }),
    ga4Post(token, ':runRealtimeReport', { metrics: [{ name: 'activeUsers' }] }).catch(() => ({ rows: [] })),
    ga4Post(token, ':runRealtimeReport', { dimensions: [{ name: 'eventName' }], metrics: [{ name: 'eventCount' }], limit: 50 }).catch(() => ({ rows: [] }))
  ]);

  const r1 = batch1.reports || [];
  const r2 = batch2.reports || [];
  const sumRow = r1[0]?.rows?.[0];
  const eventCounts = {};
  for (const row of (r1[1]?.rows || [])) {
    const name = getDim(row, 0);
    if (name) eventCounts[name] = { count: getMetric(row, 0), users: getMetric(row, 1) };
  }

  const dwellMap = new Map(BUCKET_ORDER.map(b => [b, { bucket: b, engaged: 0, passive: 0, total: 0, dwellSum: 0 }]));
  let totalExits = 0, totalDwellSum = 0, passiveBounces = 0, engagedExits = 0;
  for (const row of (r1[4]?.rows || [])) {
    const bucket = getDim(row, 0), sourceUi = getDim(row, 1), count = getMetric(row, 0), dwellSum = getMetric(row, 1);
    if (isBlankDim(bucket)) continue;
    if (!dwellMap.has(bucket)) dwellMap.set(bucket, { bucket, engaged: 0, passive: 0, total: 0, dwellSum: 0 });
    const entry = dwellMap.get(bucket);
    if (sourceUi === 'engaged_exit') { entry.engaged += count; engagedExits += count; }
    else { entry.passive += count; passiveBounces += count; }
    entry.total += count; entry.dwellSum += dwellSum; totalExits += count; totalDwellSum += dwellSum;
  }

  const promptsOpened = eventCounts.prompt_open?.count || 0;
  const promptsCopied = eventCounts.prompt_copy?.count || 0;
  const promptsWebex = eventCounts.prompt_webex_launch?.count || 0;
  const promptsUsed = promptsCopied + promptsWebex;
  const feedbackCount = eventCounts.feedback_submit?.count || 0;
  const suggestionCount = eventCounts.suggestion_submit?.count || 0;

  const dateAxis = buildDateSeries(days);
  const dailyMap = new Map(dateAxis.map(date => [date, { date, pageViews: 0, opened: 0, used: 0, copied: 0, webex: 0, feedback: 0 }]));
  for (const row of (r1[2]?.rows || [])) {
    const date = formatDateYmd(getDim(row, 0)), ev = getDim(row, 1), count = getMetric(row, 0);
    if (!dailyMap.has(date)) dailyMap.set(date, { date, pageViews: 0, opened: 0, used: 0, copied: 0, webex: 0, feedback: 0 });
    const day = dailyMap.get(date);
    if (ev === 'page_view') day.pageViews += count;
    else if (ev === 'prompt_open') day.opened += count;
    else if (ev === 'prompt_copy') { day.copied += count; day.used += count; }
    else if (ev === 'prompt_webex_launch') { day.webex += count; day.used += count; }
    else if (ev === 'feedback_submit' || ev === 'suggestion_submit') day.feedback += count;
  }

  const promptMap = new Map();
  for (const row of (r1[3]?.rows || [])) {
    const title = getDim(row, 0), ev = getDim(row, 1), sourceUi = getDim(row, 2), wasCustomized = getDim(row, 3), count = getMetric(row, 0);
    if (isBlankDim(title)) continue;
    if (!promptMap.has(title)) promptMap.set(title, { title, opened: 0, customized: 0, copied: 0, webex: 0, used: 0, usedCustomized: 0, abandoned: 0, pinned: 0, edited: 0, feedback: 0, useRatePct: 0 });
    const p = promptMap.get(title);
    if (ev === 'prompt_open') p.opened += count;
    else if (ev === 'prompt_customize') p.customized += count;
    else if (ev === 'prompt_copy') { p.copied += count; p.used += count; if (wasCustomized === 'yes') p.usedCustomized += count; }
    else if (ev === 'prompt_webex_launch') { p.webex += count; p.used += count; if (wasCustomized === 'yes') p.usedCustomized += count; }
    else if (ev === 'prompt_drawer_close' && sourceUi === 'abandoned_without_copy') p.abandoned += count;
    else if (ev === 'prompt_pin') p.pinned += count;
    else if (ev === 'prompt_edit') p.edited += count;
    else if (ev === 'feedback_submit') p.feedback += count;
  }

  const feedbackByPrompt = new Map();
  const suggestions = [];
  const sentimentTotals = { worked_great: 0, needs_tweak: 0, broken: 0 };
  for (const row of (r2[3]?.rows || [])) {
    const ev = getDim(row, 0), title = getDim(row, 1), sentiment = getDim(row, 2), role = getDim(row, 3), count = getMetric(row, 0);
    if (ev === 'suggestion_submit') { suggestions.push({ title: isBlankDim(title) ? 'Untitled Idea' : title, role: isBlankDim(role) ? 'General' : role, count }); continue; }
    if (ev === 'feedback_submit') {
      const key = isBlankDim(title) ? 'General Feedback' : title;
      if (!feedbackByPrompt.has(key)) feedbackByPrompt.set(key, { title: key, worked_great: 0, needs_tweak: 0, broken: 0, total: 0 });
      const item = feedbackByPrompt.get(key);
      if (sentiment === 'worked_great') { item.worked_great += count; sentimentTotals.worked_great += count; }
      else if (sentiment === 'needs_tweak') { item.needs_tweak += count; sentimentTotals.needs_tweak += count; }
      else if (sentiment === 'broken') { item.broken += count; sentimentTotals.broken += count; }
      item.total += count;
    }
  }

  const rtEventMap = {};
  let rtTotalEvents = 0;
  for (const row of (rtEvents?.rows || [])) {
    const name = getDim(row, 0), cnt = getMetric(row, 0);
    if (name) { rtEventMap[name] = cnt; rtTotalEvents += cnt; }
  }

  return {
    ok: true,
    source: 'ga4_fallback',
    propertyId: GA4_PROPERTY_ID,
    days,
    generatedAt: new Date().toISOString(),
    realtime: {
      activeUsers: getMetric(rtUsers?.rows?.[0], 0),
      totalEvents: rtTotalEvents,
      pageViews: rtEventMap.page_view || 0,
      promptsOpened: rtEventMap.prompt_open || 0,
      promptsUsed: (rtEventMap.prompt_copy || 0) + (rtEventMap.prompt_webex_launch || 0),
      feedback: (rtEventMap.feedback_submit || 0) + (rtEventMap.suggestion_submit || 0)
    },
    kpis: {
      visitors: getMetric(sumRow, 0),
      sessions: getMetric(sumRow, 1),
      pageViews: eventCounts.page_view?.count || getMetric(sumRow, 2),
      totalEvents: getMetric(sumRow, 3),
      engagementRate: Math.round((getMetric(sumRow, 4) || 0) * 1000) / 10,
      promptsOpened, promptsCopied, promptsWebex, promptsUsed,
      useRatePct: promptsOpened > 0 ? Math.round((promptsUsed / promptsOpened) * 1000) / 10 : 0,
      promptsCustomized: eventCounts.prompt_customize?.count || 0,
      promptsEdited: eventCounts.prompt_edit?.count || 0,
      promptsPinned: eventCounts.prompt_pin?.count || 0,
      feedbackCount, suggestionCount, feedbackTotal: feedbackCount + suggestionCount,
      avgDwellSeconds: totalExits > 0 ? Math.round(totalDwellSum / totalExits) : 0,
      engagedExits, passiveBounces,
      sessionEngaged15s: eventCounts.session_engaged?.count || 0
    },
    dailyTrend: Array.from(dailyMap.values()).sort((a, b) => a.date.localeCompare(b.date)),
    dwellBuckets: Array.from(dwellMap.values()).map(d => ({
      bucket: d.bucket, engaged: d.engaged, passive: d.passive, total: d.total,
      avgSeconds: d.total > 0 ? Math.round(d.dwellSum / d.total) : 0
    })),
    promptFunnel: Array.from(promptMap.values())
      .map(p => ({ ...p, useRatePct: p.opened > 0 ? Math.min(100, Math.round((p.used / p.opened) * 1000) / 10) : (p.used > 0 ? 100 : 0) }))
      .sort((a, b) => (b.used - a.used) || (b.opened - a.opened) || a.title.localeCompare(b.title)),
    countries: (r2[0]?.rows || []).map(row => ({ code: getDim(row, 0), users: getMetric(row, 0), events: getMetric(row, 1) })).filter(c => !isBlankDim(c.code) && c.code !== 'ZZ'),
    devices: (r2[1]?.rows || []).map(row => ({ type: getDim(row, 0).toLowerCase(), users: getMetric(row, 0), events: getMetric(row, 1) })).filter(d => !isBlankDim(d.type)),
    roles: (r2[2]?.rows || []).map(row => ({ role: getDim(row, 0), events: getMetric(row, 0) })).filter(r => !isBlankDim(r.role) && r.role !== 'all'),
    feedback: {
      totals: sentimentTotals,
      byPrompt: Array.from(feedbackByPrompt.values()).sort((a, b) => b.total - a.total),
      suggestions: suggestions.sort((a, b) => b.count - a.count)
    },
    searches: (r2[4]?.rows || []).map(row => ({ term: getDim(row, 0), count: getMetric(row, 0) })).filter(s => !isBlankDim(s.term))
  };
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }

    if (request.method !== 'GET') {
      return jsonResponse({ ok: false, error: 'Method not allowed' }, 405, origin);
    }

    if (origin && origin !== ALLOWED_ORIGIN) {
      return jsonResponse({ ok: false, error: 'Forbidden origin' }, 403, origin);
    }

    if (!env.DASHBOARD_PASSCODE) {
      return jsonResponse({ ok: false, error: 'Worker passcode not configured' }, 500, origin);
    }

    const suppliedCode = request.headers.get('X-Dashboard-Passcode') || '';
    const isAuthorized = suppliedCode.length > 0 && await constantTimeEqual(suppliedCode, env.DASHBOARD_PASSCODE);
    if (!isAuthorized) {
      return jsonResponse({ ok: false, error: 'Invalid team passcode' }, 401, origin);
    }

    const url = new URL(request.url);
    const reqDays = Number(url.searchParams.get('days') || '28');
    const days = ALLOWED_DAYS.has(reqDays) ? reqDays : 28;
    const forceRefresh = url.searchParams.get('refresh') === '1';
    const forceGa4 = url.searchParams.get('source') === 'ga4';
    const cacheKey = `${days}:${forceGa4 ? 'ga4' : 'auto'}`;

    if (!forceRefresh) {
      const cached = reportCache.get(cacheKey);
      if (cached && (Date.now() - cached.tsMs) < cached.ttlMs) {
        return jsonResponse({ ...cached.payload, cached: true }, 200, origin);
      }
    }

    try {
      let payload = null;
      if (!forceGa4 && env.TELEMETRY_DB) {
        payload = await fetchFromD1(env.TELEMETRY_DB, days);
      }
      if (!payload) {
        if (!env.GA4_SA_EMAIL || !env.GA4_SA_PRIVATE_KEY) {
          throw new Error('GA4 fallback secrets missing');
        }
        payload = await fetchFromGa4(env, days);
      }
      const ttlMs = payload.source === 'd1_live' ? D1_CACHE_TTL_MS : GA4_CACHE_TTL_MS;
      reportCache.set(cacheKey, { tsMs: Date.now(), ttlMs, payload });
      return jsonResponse({ ...payload, cached: false }, 200, origin);
    } catch (err) {
      return jsonResponse({
        ok: false,
        error: 'Analytics query failed',
        detail: String(err?.message || err).slice(0, 260)
      }, 502, origin);
    }
  }
};
