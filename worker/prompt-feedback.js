/**
 * Cloudflare Worker: Prompt Navigator Feedback & Suggestions -> Cisco Webex Space
 * Route: https://nav.yappit.org/api/feedback
 * Secret binding required: WEBEX_WEBHOOK_URL (encrypted Worker secret — never in git)
 */

const ALLOWED_ORIGINS = new Set([
  'https://nav.yappit.org',
  'https://yappit.org',
  'https://skipper42.github.io'
]);

const SENTIMENT_LABELS = {
  worked_great: 'Worked great',
  needs_tweak: 'Needs tweak',
  broken: 'Broken / Outdated'
};

function corsHeaders(origin) {
  const allow = origin && ALLOWED_ORIGINS.has(origin) ? origin : 'https://nav.yappit.org';
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Vary': 'Origin'
  };
}

function jsonResponse(body, status, origin) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...corsHeaders(origin)
    }
  });
}

function cleanText(val, maxLen = 1000) {
  if (typeof val !== 'string') return '';
  return val.replace(/\r\n/g, '\n').trim().slice(0, maxLen);
}

function escapeMd(val) {
  return val.replace(/([*_`~[\]])/g, '\\$1');
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }

    if (request.method !== 'POST') {
      return jsonResponse({ ok: false, error: 'Method not allowed' }, 405, origin);
    }

    if (origin && !ALLOWED_ORIGINS.has(origin)) {
      return jsonResponse({ ok: false, error: 'Origin not allowed' }, 403, origin);
    }

    if (!env.WEBEX_WEBHOOK_URL) {
      return jsonResponse({ ok: false, error: 'Webhook not configured' }, 500, origin);
    }

    let data;
    try {
      data = await request.json();
    } catch {
      return jsonResponse({ ok: false, error: 'Invalid JSON payload' }, 400, origin);
    }

    // Silent honeypot drop for bots
    if (cleanText(data.website, 100)) {
      return jsonResponse({ ok: true }, 200, origin);
    }

    const mode = data.type === 'suggestion' ? 'suggestion' : 'feedback';
    const sender = cleanText(data.sender, 120) || 'Anonymous';
    const pageUrl = cleanText(data.page_url, 240) || 'https://nav.yappit.org/';
    let markdown = '';

    if (mode === 'suggestion') {
      const title = cleanText(data.title, 140);
      const role = cleanText(data.role, 100) || 'General';
      const bot = cleanText(data.target_bot, 40) || 'circuit';
      const details = cleanText(data.comment, 1800);

      if (!title || !details) {
        return jsonResponse({ ok: false, error: 'Title and prompt idea are required.' }, 400, origin);
      }

      const botName = bot === 'my_agent' ? 'My Agent' : bot === 'both' ? 'Circuit AI + My Agent' : 'Circuit AI';
      markdown = [
        `### New Prompt Suggestion`,
        `**Title:** ${escapeMd(title)}`,
        `**Role:** ${escapeMd(role)} · **Bot:** ${escapeMd(botName)}`,
        `**From:** ${escapeMd(sender)}`,
        ``,
        `> ${details.split('\n').join('\n> ')}`,
        ``,
        `[Open Prompt Navigator](${pageUrl})`
      ].join('\n');
    } else {
      const promptId = cleanText(data.prompt_id, 100);
      const promptTitle = cleanText(data.prompt_title, 160);
      const role = cleanText(data.role, 100) || 'General';
      const bot = cleanText(data.target_bot, 40) || 'Circuit AI';
      const sentimentKey = cleanText(data.sentiment, 30);
      const sentiment = SENTIMENT_LABELS[sentimentKey] || 'Feedback';
      const comment = cleanText(data.comment, 1500);

      if (!promptTitle) {
        return jsonResponse({ ok: false, error: 'Prompt title is required.' }, 400, origin);
      }
      if (!comment && !SENTIMENT_LABELS[sentimentKey]) {
        return jsonResponse({ ok: false, error: 'Select a rating or enter feedback.' }, 400, origin);
      }

      const lines = [
        `### Prompt Feedback — ${sentiment}`,
        `**Prompt:** ${escapeMd(promptTitle)}${promptId ? ` (\`${escapeMd(promptId)}\`)` : ''}`,
        `**Role:** ${escapeMd(role)} · **Bot:** ${escapeMd(bot)}`,
        `**From:** ${escapeMd(sender)}`
      ];
      if (comment) {
        lines.push('', `> ${comment.split('\n').join('\n> ')}`);
      }
      lines.push('', `[Open Prompt Navigator](${pageUrl})`);
      markdown = lines.join('\n');
    }

    try {
      const webexRes = await fetch(env.WEBEX_WEBHOOK_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ markdown })
      });

      if (!webexRes.ok) {
        return jsonResponse({ ok: false, error: 'Upstream Webex delivery failed.' }, 502, origin);
      }
    } catch {
      return jsonResponse({ ok: false, error: 'Failed to reach Webex.' }, 502, origin);
    }

    return jsonResponse({ ok: true }, 200, origin);
  }
};
