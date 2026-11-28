/**
 * Cloudflare Worker: Passcode-Gated GA4 Data API Proxy for Prompt Navigator Analytics
 * Route: https://nav.yappit.org/api/stats*
 *
 * Encrypted Worker Secrets required (NEVER committed to git):
 *   - DASHBOARD_PASSCODE   : Shared team passcode (validated via X-Dashboard-Passcode header)
 *   - GA4_SA_EMAIL         : Google Cloud Service Account client_email
 *   - GA4_SA_PRIVATE_KEY   : Google Cloud Service Account PKCS#8 PEM private key
 *
 * Queries GA4 Property 566098578 (G-TYGPY7VR7K) strictly read-only via Web Crypto RS256 JWT.
 */

const GA4_PROPERTY_ID = '566098578';
const ALLOWED_ORIGIN = 'https://nav.yappit.org';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GA4_SCOPE = 'https://www.googleapis.com/auth/analytics.readonly';
const DATA_API_BASE = `https://analyticsdata.googleapis.com/v1beta/properties/${GA4_PROPERTY_ID}`;

const CACHE_TTL_MS = 60 * 1000; // 60s in-isolate cache (bypassed via ?refresh=1)
const ALLOWED_DAYS = new Set([7, 28, 90]);

let cachedToken = null; // { token, expMs }
const reportCache = new Map(); // days -> { tsMs, payload }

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

function base64UrlEncode(input) {
  let bytes;
  if (typeof input === 'string') {
    bytes = new TextEncoder().encode(input);
  } else if (input instanceof ArrayBuffer) {
    bytes = new Uint8Array(input);
  } else {
    bytes = input;
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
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
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

async function getGoogleAccessToken(env) {
  const nowMs = Date.now();
  if (cachedToken && cachedToken.expMs - 120_000 > nowMs) {
    return cachedToken.token;
  }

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

  const assertion = `${signingInput}.${base64UrlEncode(signature)}`;
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion
    })
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`OAuth token exchange failed (${res.status}): ${errText.slice(0, 200)}`);
  }

  const data = await res.json();
  cachedToken = {
    token: data.access_token,
    expMs: nowMs + (Number(data.expires_in) || 3600) * 1000
  };
  return cachedToken.token;
}

async function ga4Post(token, path, body) {
  const res = await fetch(`${DATA_API_BASE}${path}`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(body)
  });

  const text = await res.text();
  if (!res.ok) {
    throw new Error(`GA4 ${path} failed (${res.status}): ${text.slice(0, 280)}`);
  }
  return JSON.parse(text);
}

function getMetric(row, idx) {
  const raw = row?.metricValues?.[idx]?.value;
  const n = Number(raw);
  return Number.isFinite(n) ? n : 0;
}

function getDim(row, idx) {
  return String(row?.dimensionValues?.[idx]?.value ?? '').trim();
}

function isBlankDim(val) {
  return !val || val === '(not set)' || val === '(other)';
}

function inListFilter(fieldName, values) {
  return {
    filter: {
      fieldName,
      inListFilter: { values, caseSensitive: false }
    }
  };
}

function exactFilter(fieldName, value) {
  return {
    filter: {
      fieldName,
      stringFilter: { matchType: 'EXACT', value, caseSensitive: false }
    }
  };
}

function formatDateYmd(yyyymmdd) {
  if (!yyyymmdd || yyyymmdd.length !== 8) return yyyymmdd;
  return `${yyyymmdd.slice(0, 4)}-${yyyymmdd.slice(4, 6)}-${yyyymmdd.slice(6, 8)}`;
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

async function fetchDashboardPayload(env, days) {
  const token = await getGoogleAccessToken(env);
  const dateRanges = [{ startDate: `${days}daysAgo`, endDate: 'today' }];

  const batch1Body = {
    requests: [
      // 0: High-level summary KPIs
      {
        dateRanges,
        metrics: [
          { name: 'totalUsers' },
          { name: 'sessions' },
          { name: 'screenPageViews' },
          { name: 'eventCount' },
          { name: 'engagementRate' }
        ]
      },
      // 1: Event totals by eventName
      {
        dateRanges,
        dimensions: [{ name: 'eventName' }],
        metrics: [{ name: 'eventCount' }, { name: 'totalUsers' }],
        limit: 100
      },
      // 2: Daily activity timeline
      {
        dateRanges,
        dimensions: [{ name: 'date' }, { name: 'eventName' }],
        metrics: [{ name: 'eventCount' }],
        dimensionFilter: inListFilter('eventName', [
          'page_view',
          'prompt_open',
          'prompt_copy',
          'prompt_webex_launch',
          'feedback_submit',
          'suggestion_submit'
        ]),
        orderBys: [{ dimension: { dimensionName: 'date' }, desc: false }],
        limit: 1000
      },
      // 3: Prompt Funnel per prompt_title
      {
        dateRanges,
        dimensions: [
          { name: 'customEvent:prompt_title' },
          { name: 'eventName' },
          { name: 'customEvent:source_ui' },
          { name: 'customEvent:was_customized' }
        ],
        metrics: [{ name: 'eventCount' }],
        dimensionFilter: inListFilter('eventName', [
          'prompt_open',
          'prompt_customize',
          'prompt_copy',
          'prompt_webex_launch',
          'prompt_drawer_close',
          'prompt_pin',
          'prompt_edit',
          'feedback_submit'
        ]),
        limit: 1000
      },
      // 4: Stay vs Quick Bounce (dwell_bucket x engaged_exit/passive_bounce)
      {
        dateRanges,
        dimensions: [
          { name: 'customEvent:dwell_bucket' },
          { name: 'customEvent:source_ui' }
        ],
        metrics: [
          { name: 'eventCount' },
          { name: 'customEvent:dwell_seconds' }
        ],
        dimensionFilter: exactFilter('eventName', 'page_exit'),
        limit: 50
      }
    ]
  };

  const batch2Body = {
    requests: [
      // 0: Visitor Country
      {
        dateRanges,
        dimensions: [{ name: 'customEvent:visitor_country' }],
        metrics: [{ name: 'totalUsers' }, { name: 'eventCount' }],
        orderBys: [{ metric: { metricName: 'totalUsers' }, desc: true }],
        limit: 50
      },
      // 1: Device Type
      {
        dateRanges,
        dimensions: [{ name: 'customEvent:device_type' }],
        metrics: [{ name: 'totalUsers' }, { name: 'eventCount' }],
        orderBys: [{ metric: { metricName: 'totalUsers' }, desc: true }],
        limit: 20
      },
      // 2: Role Interest
      {
        dateRanges,
        dimensions: [{ name: 'customEvent:prompt_role' }],
        metrics: [{ name: 'eventCount' }],
        dimensionFilter: inListFilter('eventName', [
          'prompt_open',
          'prompt_copy',
          'prompt_webex_launch',
          'role_tab_select'
        ]),
        orderBys: [{ metric: { metricName: 'eventCount' }, desc: true }],
        limit: 30
      },
      // 3: Feedback Sentiment & Suggestions
      {
        dateRanges,
        dimensions: [
          { name: 'eventName' },
          { name: 'customEvent:prompt_title' },
          { name: 'customEvent:feedback_sentiment' },
          { name: 'customEvent:prompt_role' }
        ],
        metrics: [{ name: 'eventCount' }],
        dimensionFilter: inListFilter('eventName', ['feedback_submit', 'suggestion_submit']),
        limit: 250
      },
      // 4: Top Search Queries
      {
        dateRanges,
        dimensions: [{ name: 'searchTerm' }],
        metrics: [{ name: 'eventCount' }],
        dimensionFilter: exactFilter('eventName', 'search'),
        orderBys: [{ metric: { metricName: 'eventCount' }, desc: true }],
        limit: 40
      }
    ]
  };

  const [batch1, batch2, rtUsers, rtEvents] = await Promise.all([
    ga4Post(token, ':batchRunReports', batch1Body),
    ga4Post(token, ':batchRunReports', batch2Body),
    ga4Post(token, ':runRealtimeReport', {
      metrics: [{ name: 'activeUsers' }]
    }).catch(() => ({ rows: [] })),
    ga4Post(token, ':runRealtimeReport', {
      dimensions: [{ name: 'eventName' }],
      metrics: [{ name: 'eventCount' }],
      limit: 50
    }).catch(() => ({ rows: [] }))
  ]);

  const r1 = batch1.reports || [];
  const r2 = batch2.reports || [];

  // 1. Summary & event counts
  const sumRow = r1[0]?.rows?.[0];
  const eventCounts = {};
  for (const row of (r1[1]?.rows || [])) {
    const name = getDim(row, 0);
    if (!name) continue;
    eventCounts[name] = {
      count: getMetric(row, 0),
      users: getMetric(row, 1)
    };
  }

  // 2. Dwell buckets + average dwell seconds
  const BUCKET_ORDER = ['<10s bounce', '10-30s skim', '30s-2m active', '2m+ deep'];
  const dwellMap = new Map(
    BUCKET_ORDER.map(b => [b, { bucket: b, engaged: 0, passive: 0, total: 0, dwellSum: 0 }])
  );
  let totalExits = 0;
  let totalDwellSum = 0;
  let passiveBounces = 0;
  let engagedExits = 0;

  for (const row of (r1[4]?.rows || [])) {
    const bucket = getDim(row, 0);
    const sourceUi = getDim(row, 1);
    const count = getMetric(row, 0);
    const dwellSum = getMetric(row, 1);
    if (isBlankDim(bucket)) continue;

    if (!dwellMap.has(bucket)) {
      dwellMap.set(bucket, { bucket, engaged: 0, passive: 0, total: 0, dwellSum: 0 });
    }
    const entry = dwellMap.get(bucket);
    if (sourceUi === 'engaged_exit') {
      entry.engaged += count;
      engagedExits += count;
    } else {
      entry.passive += count;
      passiveBounces += count;
    }
    entry.total += count;
    entry.dwellSum += dwellSum;
    totalExits += count;
    totalDwellSum += dwellSum;
  }

  const avgDwellSeconds = totalExits > 0 ? Math.round(totalDwellSum / totalExits) : 0;

  const promptsOpened = eventCounts.prompt_open?.count || 0;
  const promptsCopied = eventCounts.prompt_copy?.count || 0;
  const promptsWebex = eventCounts.prompt_webex_launch?.count || 0;
  const promptsUsed = promptsCopied + promptsWebex;
  const feedbackCount = eventCounts.feedback_submit?.count || 0;
  const suggestionCount = eventCounts.suggestion_submit?.count || 0;

  const kpis = {
    visitors: getMetric(sumRow, 0),
    sessions: getMetric(sumRow, 1),
    pageViews: eventCounts.page_view?.count || getMetric(sumRow, 2),
    totalEvents: getMetric(sumRow, 3),
    engagementRate: Math.round((getMetric(sumRow, 4) || 0) * 1000) / 10,
    promptsOpened,
    promptsCopied,
    promptsWebex,
    promptsUsed,
    useRatePct: promptsOpened > 0 ? Math.round((promptsUsed / promptsOpened) * 1000) / 10 : 0,
    promptsCustomized: eventCounts.prompt_customize?.count || 0,
    promptsEdited: eventCounts.prompt_edit?.count || 0,
    promptsPinned: eventCounts.prompt_pin?.count || 0,
    feedbackCount,
    suggestionCount,
    feedbackTotal: feedbackCount + suggestionCount,
    avgDwellSeconds,
    engagedExits,
    passiveBounces,
    sessionEngaged15s: eventCounts.session_engaged?.count || 0
  };

  // 3. Daily trend (zero-filled across full window)
  const dateAxis = buildDateSeries(days);
  const dailyMap = new Map(
    dateAxis.map(date => [date, { date, pageViews: 0, opened: 0, used: 0, copied: 0, webex: 0, feedback: 0 }])
  );
  for (const row of (r1[2]?.rows || [])) {
    const date = formatDateYmd(getDim(row, 0));
    const ev = getDim(row, 1);
    const count = getMetric(row, 0);
    if (!dailyMap.has(date)) {
      dailyMap.set(date, { date, pageViews: 0, opened: 0, used: 0, copied: 0, webex: 0, feedback: 0 });
    }
    const day = dailyMap.get(date);
    if (ev === 'page_view') day.pageViews += count;
    else if (ev === 'prompt_open') day.opened += count;
    else if (ev === 'prompt_copy') { day.copied += count; day.used += count; }
    else if (ev === 'prompt_webex_launch') { day.webex += count; day.used += count; }
    else if (ev === 'feedback_submit' || ev === 'suggestion_submit') day.feedback += count;
  }
  const dailyTrend = Array.from(dailyMap.values()).sort((a, b) => a.date.localeCompare(b.date));

  // 4. Prompt Funnel
  const promptMap = new Map();
  for (const row of (r1[3]?.rows || [])) {
    const title = getDim(row, 0);
    const ev = getDim(row, 1);
    const sourceUi = getDim(row, 2);
    const wasCustomized = getDim(row, 3);
    const count = getMetric(row, 0);
    if (isBlankDim(title)) continue;

    if (!promptMap.has(title)) {
      promptMap.set(title, {
        title,
        opened: 0,
        customized: 0,
        copied: 0,
        webex: 0,
        used: 0,
        usedCustomized: 0,
        abandoned: 0,
        pinned: 0,
        edited: 0,
        feedback: 0,
        useRatePct: 0
      });
    }
    const p = promptMap.get(title);
    if (ev === 'prompt_open') p.opened += count;
    else if (ev === 'prompt_customize') p.customized += count;
    else if (ev === 'prompt_copy') {
      p.copied += count;
      p.used += count;
      if (wasCustomized === 'yes') p.usedCustomized += count;
    } else if (ev === 'prompt_webex_launch') {
      p.webex += count;
      p.used += count;
      if (wasCustomized === 'yes') p.usedCustomized += count;
    } else if (ev === 'prompt_drawer_close' && sourceUi === 'abandoned_without_copy') {
      p.abandoned += count;
    } else if (ev === 'prompt_pin') {
      p.pinned += count;
    } else if (ev === 'prompt_edit') {
      p.edited += count;
    } else if (ev === 'feedback_submit') {
      p.feedback += count;
    }
  }
  const promptFunnel = Array.from(promptMap.values())
    .map(p => ({
      ...p,
      useRatePct: p.opened > 0 ? Math.min(100, Math.round((p.used / p.opened) * 1000) / 10) : (p.used > 0 ? 100 : 0)
    }))
    .sort((a, b) => (b.used - a.used) || (b.opened - a.opened) || a.title.localeCompare(b.title));

  // 5. Countries
  const countries = (r2[0]?.rows || [])
    .map(row => ({
      code: getDim(row, 0),
      users: getMetric(row, 0),
      events: getMetric(row, 1)
    }))
    .filter(c => !isBlankDim(c.code) && c.code !== 'ZZ');

  // 6. Devices
  const devices = (r2[1]?.rows || [])
    .map(row => ({
      type: getDim(row, 0).toLowerCase(),
      users: getMetric(row, 0),
      events: getMetric(row, 1)
    }))
    .filter(d => !isBlankDim(d.type));

  // 7. Roles
  const roles = (r2[2]?.rows || [])
    .map(row => ({
      role: getDim(row, 0),
      events: getMetric(row, 0)
    }))
    .filter(r => !isBlankDim(r.role) && r.role !== 'all');

  // 8. Feedback Sentiment & Suggestions
  const feedbackByPrompt = new Map();
  const suggestions = [];
  const sentimentTotals = { worked_great: 0, needs_tweak: 0, broken: 0 };

  for (const row of (r2[3]?.rows || [])) {
    const ev = getDim(row, 0);
    const title = getDim(row, 1);
    const sentiment = getDim(row, 2);
    const role = getDim(row, 3);
    const count = getMetric(row, 0);

    if (ev === 'suggestion_submit') {
      suggestions.push({
        title: isBlankDim(title) ? 'Untitled Idea' : title,
        role: isBlankDim(role) ? 'General' : role,
        count
      });
      continue;
    }

    if (ev === 'feedback_submit') {
      const key = isBlankDim(title) ? 'General Feedback' : title;
      if (!feedbackByPrompt.has(key)) {
        feedbackByPrompt.set(key, {
          title: key,
          worked_great: 0,
          needs_tweak: 0,
          broken: 0,
          total: 0
        });
      }
      const item = feedbackByPrompt.get(key);
      if (sentiment === 'worked_great') {
        item.worked_great += count;
        sentimentTotals.worked_great += count;
      } else if (sentiment === 'needs_tweak') {
        item.needs_tweak += count;
        sentimentTotals.needs_tweak += count;
      } else if (sentiment === 'broken') {
        item.broken += count;
        sentimentTotals.broken += count;
      }
      item.total += count;
    }
  }

  const feedbackItems = Array.from(feedbackByPrompt.values()).sort((a, b) => b.total - a.total);
  suggestions.sort((a, b) => b.count - a.count);

  // 9. Top Searches
  const searches = (r2[4]?.rows || [])
    .map(row => ({
      term: getDim(row, 0),
      count: getMetric(row, 0)
    }))
    .filter(s => !isBlankDim(s.term));

  // 10. Realtime (Last 30 min)
  const rtActiveUsers = getMetric(rtUsers?.rows?.[0], 0);
  const rtEventMap = {};
  let rtTotalEvents = 0;
  for (const row of (rtEvents?.rows || [])) {
    const name = getDim(row, 0);
    const cnt = getMetric(row, 0);
    if (!name) continue;
    rtEventMap[name] = cnt;
    rtTotalEvents += cnt;
  }

  return {
    ok: true,
    propertyId: GA4_PROPERTY_ID,
    days,
    generatedAt: new Date().toISOString(),
    realtime: {
      activeUsers: rtActiveUsers,
      totalEvents: rtTotalEvents,
      pageViews: rtEventMap.page_view || 0,
      promptsOpened: rtEventMap.prompt_open || 0,
      promptsUsed: (rtEventMap.prompt_copy || 0) + (rtEventMap.prompt_webex_launch || 0),
      feedback: (rtEventMap.feedback_submit || 0) + (rtEventMap.suggestion_submit || 0),
      events: rtEventMap
    },
    kpis,
    dailyTrend,
    dwellBuckets: Array.from(dwellMap.values()).map(d => ({
      bucket: d.bucket,
      engaged: d.engaged,
      passive: d.passive,
      total: d.total,
      avgSeconds: d.total > 0 ? Math.round(d.dwellSum / d.total) : 0
    })),
    promptFunnel,
    countries,
    devices,
    roles,
    feedback: {
      totals: sentimentTotals,
      byPrompt: feedbackItems,
      suggestions
    },
    searches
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

    if (!env.DASHBOARD_PASSCODE || !env.GA4_SA_EMAIL || !env.GA4_SA_PRIVATE_KEY) {
      return jsonResponse({ ok: false, error: 'Worker secrets not configured' }, 500, origin);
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

    if (!forceRefresh) {
      const cached = reportCache.get(days);
      if (cached && (Date.now() - cached.tsMs) < CACHE_TTL_MS) {
        return jsonResponse({ ...cached.payload, cached: true }, 200, origin);
      }
    }

    try {
      const payload = await fetchDashboardPayload(env, days);
      reportCache.set(days, { tsMs: Date.now(), payload });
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
