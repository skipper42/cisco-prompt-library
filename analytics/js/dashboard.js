/**
 * Cisco AI Prompt Navigator — Team Analytics Console (Grafana 12.4 Saga)
 * Consumes passcode-gated https://nav.yappit.org/api/stats (0-second D1 + GA4 fallback)
 */

import { icon, hydrateIcons } from './ui-icons.js?v=20270101b';
import {
  bindContextMenus,
  bindDialogBackdrops,
  getGrafanaEChartsTheme,
  initCommandPalette,
  initDashboardRows,
  initGrafanaTheme,
  initKeyboardShortcuts,
  initKioskMode,
  initMegaMenu,
  initSortableTables,
  initTimePicker,
  openMenuFromButton,
  showGrafanaToast
} from '../../js/grafana-ui.js?v=20270101b';

const API_BASE = '/api/stats';
const PASSCODE_SESSION_KEY = 'nav_analytics_passcode_v1';

const VIEW_META = {
  overview: { crumb: 'Overview', title: 'Team adoption and activity' },
  prompts: { crumb: 'Prompt performance', title: 'Prompt performance' },
  audience: { crumb: 'Audience & retention', title: 'Audience and retention' },
  feedback: { crumb: 'Feedback & demand', title: 'Feedback and demand' }
};

const RANGE_TO_DAYS = { '7d': 7, '28d': 28, '90d': 90 };

const state = {
  passcode: '',
  days: 28,
  source: 'auto', // 'auto' (Instant D1) | 'ga4'
  activeView: 'overview',
  data: null,
  promptSearch: '',
  shortcuts: null,
  charts: {
    trend: null,
    dwell: null,
    countries: null,
    devices: null
  }
};

const regionNames = typeof Intl !== 'undefined' && typeof Intl.DisplayNames === 'function'
  ? new Intl.DisplayNames(['en'], { type: 'region' })
  : null;

function $(id) {
  return document.getElementById(id);
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatNumber(n) {
  return new Intl.NumberFormat('en-US').format(Number(n) || 0);
}

function formatDuration(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return rem > 0 ? `${m}m ${rem}s` : `${m}m`;
}

function resolveCountry(code) {
  const clean = String(code || '').toUpperCase().trim();
  if (!clean || clean === 'ZZ') return 'Unknown';
  try {
    const name = regionNames ? regionNames.of(clean) : null;
    return name ? `${name} (${clean})` : clean;
  } catch {
    return clean;
  }
}

function getCurrentTheme() {
  return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
}

function setSyncStatus(text, isError = false) {
  const txt = $('sync-status-text');
  const pill = $('top-sync-pill');
  const dot = $('sync-dot');
  if (txt) txt.textContent = text;
  if (pill) pill.textContent = text;
  if (dot) dot.classList.toggle('gf-status-dot--err', isError);
}

function showGate(errorMessage = '') {
  $('analytics-shell').hidden = true;
  $('auth-gate').hidden = false;
  const errEl = $('auth-error');
  if (errorMessage) {
    errEl.textContent = errorMessage;
    errEl.hidden = false;
  } else {
    errEl.hidden = true;
  }
  setTimeout(() => $('passcode-input')?.focus(), 40);
}

function showDashboard() {
  $('auth-gate').hidden = true;
  $('analytics-shell').hidden = false;
}

function setAuthLoading(isLoading) {
  const btn = $('auth-submit-btn');
  const lbl = $('auth-submit-label');
  if (btn) btn.disabled = isLoading;
  if (lbl) lbl.textContent = isLoading ? 'Verifying...' : 'Unlock dashboard';
}

async function fetchStats(forceRefresh = false, fromAuthSubmit = false) {
  if (!state.passcode) {
    showGate();
    return false;
  }

  const refreshBtn = $('refresh-btn');
  if (refreshBtn) refreshBtn.classList.add('is-spinning');
  if (fromAuthSubmit) setAuthLoading(true);
  if (!state.data && !fromAuthSubmit) {
    $('loading-state').hidden = false;
  }
  $('data-error-banner').hidden = true;
  setSyncStatus('Refreshing telemetry...');

  try {
    const params = new URLSearchParams({ days: String(state.days) });
    if (forceRefresh) params.set('refresh', '1');
    if (state.source === 'ga4') params.set('source', 'ga4');

    const res = await fetch(`${API_BASE}?${params.toString()}`, {
      method: 'GET',
      headers: { 'X-Dashboard-Passcode': state.passcode },
      cache: 'no-store'
    });

    if (res.status === 401) {
      state.passcode = '';
      state.data = null;
      try { sessionStorage.removeItem(PASSCODE_SESSION_KEY); } catch { /* ignore */ }
      showGate('Incorrect team passcode. Please try again.');
      return false;
    }

    const payload = await res.json().catch(() => null);
    if (!res.ok || !payload || !payload.ok) {
      const msg = payload?.detail || payload?.error || `HTTP ${res.status}`;
      throw new Error(msg);
    }

    state.data = payload;
    try { sessionStorage.setItem(PASSCODE_SESSION_KEY, state.passcode); } catch { /* ignore */ }
    showDashboard();
    $('loading-state').hidden = true;

    const updated = new Date(payload.generatedAt || Date.now());
    const hhmm = updated.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const modeLabel = payload.source === 'd1_live' ? 'Instant' : 'GA4';
    setSyncStatus(`${modeLabel} · Synced ${hhmm} · ${payload.days}d`);

    const printMeta = $('print-meta');
    if (printMeta) {
      printMeta.textContent = `Window: Last ${payload.days} days · Source: ${modeLabel} · ${updated.toLocaleString()}`;
    }

    renderAll();
    if (forceRefresh) {
      showGrafanaToast(`Telemetry refreshed (${modeLabel}).`, { tone: 'ok', durationMs: 1800 });
    }
    return true;
  } catch (err) {
    if (fromAuthSubmit) {
      showGate(`Unable to verify passcode right now (${err.message}).`);
    } else {
      $('loading-state').hidden = true;
      $('data-error-text').textContent = `Telemetry unavailable: ${err.message}`;
      $('data-error-banner').hidden = false;
      setSyncStatus('Sync failed', true);
    }
    return false;
  } finally {
    if (refreshBtn) refreshBtn.classList.remove('is-spinning');
    if (fromAuthSubmit) setAuthLoading(false);
  }
}

function setActiveView(viewName, updateHash = false) {
  const key = VIEW_META[viewName] ? viewName : 'overview';
  state.activeView = key;

  if (updateHash && window.location.hash !== `#${key}`) {
    window.history.replaceState(null, '', `#${key}`);
  }

  for (const k of Object.keys(VIEW_META)) {
    const wrap = $(`nav-wrap-${k}`);
    const link = $(`nav-${k}`);
    const sec = $(`view-${k}`);
    const active = k === key;
    wrap?.classList.toggle('is-active', active);
    if (link) {
      if (active) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
    if (sec) sec.hidden = !active;
  }

  document.querySelectorAll('.gf-segmented button[data-view]').forEach(btn => {
    btn.setAttribute('aria-pressed', String(btn.dataset.view === key));
  });

  $('breadcrumb-current').textContent = VIEW_META[key].crumb;
  $('view-title').textContent = VIEW_META[key].title;

  if (state.data) {
    requestAnimationFrame(() => renderChartsForView(key));
  }
}

function renderAll() {
  const d = state.data;
  if (!d) return;

  $('nav-count-prompts').textContent = formatNumber(d.promptFunnel?.length || 0);
  $('nav-count-feedback').textContent = formatNumber(d.kpis?.feedbackTotal || 0);

  // Realtime 30m stats
  const rt = d.realtime || {};
  $('rt-active-users').textContent = formatNumber(rt.activeUsers);
  $('rt-events').textContent = formatNumber(rt.totalEvents);
  $('rt-opened').textContent = formatNumber(rt.promptsOpened);
  $('rt-used').textContent = formatNumber(rt.promptsUsed);

  // Summary KPIs
  const k = d.kpis || {};
  $('summary-window-label').textContent = `Last ${d.days} days`;
  $('kpi-visitors').textContent = formatNumber(k.visitors);
  $('kpi-visitors-meta').textContent = `${formatNumber(k.sessions)} sessions · ${formatNumber(k.pageViews)} views`;

  $('kpi-opened').textContent = formatNumber(k.promptsOpened);
  $('kpi-opened-meta').textContent = `${formatNumber(k.promptsCustomized)} customized · ${formatNumber(k.promptsPinned)} pinned`;

  $('kpi-used').textContent = formatNumber(k.promptsUsed);
  $('kpi-used-meta').textContent = `${k.useRatePct || 0}% use rate · ${formatNumber(k.promptsWebex)} Webex · ${formatNumber(k.promptsCopied)} Copy`;

  $('kpi-feedback').textContent = formatNumber(k.feedbackTotal);
  $('kpi-feedback-meta').textContent = `${formatNumber(k.feedbackCount)} ratings · ${formatNumber(k.suggestionCount)} new ideas`;

  $('avg-dwell-pill').textContent = `Avg dwell: ${formatDuration(k.avgDwellSeconds)}`;

  // Prompt Performance KPIs + Table
  const funnel = d.promptFunnel || [];
  const totalAbandoned = funnel.reduce((sum, r) => sum + (r.abandoned || 0), 0);
  $('kpi-active-prompts').textContent = formatNumber(funnel.length);
  $('kpi-use-rate').textContent = `${k.useRatePct || 0}%`;
  $('kpi-use-rate-meta').textContent = `${formatNumber(k.promptsUsed)} uses from ${formatNumber(k.promptsOpened)} opens`;
  $('kpi-abandoned').textContent = formatNumber(totalAbandoned);
  renderPromptTable();

  // Audience KPIs + Role Bars
  const countries = d.countries || [];
  const devices = d.devices || [];
  $('kpi-countries-count').textContent = formatNumber(countries.length);
  $('kpi-top-country').textContent = countries.length > 0
    ? `Top: ${resolveCountry(countries[0].code)} (${formatNumber(countries[0].users)})`
    : 'Top: None';

  const totalDevUsers = devices.reduce((sum, x) => sum + (x.users || 0), 0);
  if (devices.length > 0) {
    const topDev = devices[0];
    const pct = totalDevUsers > 0 ? Math.round((topDev.users / totalDevUsers) * 100) : 0;
    $('kpi-primary-device').textContent = `${topDev.type.charAt(0).toUpperCase() + topDev.type.slice(1)} ${pct}%`;
    $('kpi-device-split').textContent = devices
      .map(x => `${x.type.charAt(0).toUpperCase() + x.type.slice(1)}: ${formatNumber(x.users)}`)
      .join(' · ');
  } else {
    $('kpi-primary-device').textContent = 'None';
    $('kpi-device-split').textContent = 'No device telemetry yet';
  }

  $('kpi-engaged-exits').textContent = formatNumber(k.engagedExits);
  $('kpi-dwell-meta').textContent = `${formatNumber(k.passiveBounces)} quick bounces · Avg ${formatDuration(k.avgDwellSeconds)}`;
  renderRoleBars();

  // Feedback & Demand KPIs + Tables
  const fb = d.feedback || { totals: {}, byPrompt: [], suggestions: [] };
  $('kpi-sent-great').textContent = formatNumber(fb.totals?.worked_great);
  $('kpi-sent-tweak').textContent = formatNumber(fb.totals?.needs_tweak);
  $('kpi-sent-broken').textContent = formatNumber(fb.totals?.broken);
  $('kpi-ideas-meta').textContent = `${formatNumber(fb.suggestions?.length || 0)} new prompt ideas`;
  $('ideas-pill').textContent = `${formatNumber(fb.suggestions?.length || 0)} ideas`;
  $('searches-pill').textContent = `${formatNumber(d.searches?.length || 0)} terms`;

  renderFeedbackTables();
  setActiveView(state.activeView, false);
}

function getFilteredFunnelRows() {
  const rows = [...(state.data?.promptFunnel || [])];
  const q = state.promptSearch.trim().toLowerCase();
  return q ? rows.filter(r => r.title.toLowerCase().includes(q)) : rows;
}

function renderPromptTable() {
  const tbody = $('prompt-funnel-tbody');
  const rows = getFilteredFunnelRows();
  $('funnel-footer-count').textContent = `${formatNumber(rows.length)} prompt${rows.length === 1 ? '' : 's'}`;
  document.querySelectorAll('#prompt-funnel-table thead th[aria-sort]').forEach(th => th.removeAttribute('aria-sort'));

  if (rows.length === 0) {
    const emptyMsg = state.promptSearch
      ? 'No prompts match that filter.'
      : 'No prompt interactions recorded in this window yet.';
    tbody.innerHTML = '<tr><td colspan="8" class="gf-state-box"></td></tr>';
    tbody.querySelector('td').textContent = emptyMsg;
    return;
  }

  tbody.innerHTML = rows.map(r => {
    const rate = Math.min(100, Math.max(0, Number(r.useRatePct) || 0));
    const gaugeColor = rate >= 60 ? 'var(--gf-viz-green-3)' : (rate >= 30 ? 'var(--gf-viz-blue-3)' : 'var(--gf-viz-yellow-3)');
    return `
      <tr data-gf-context="funnel-row" data-prompt-title="${escapeHtml(r.title)}">
        <td class="is-sticky-col" data-sort-value="${escapeHtml(r.title)}"><strong>${escapeHtml(r.title)}</strong></td>
        <td class="num" data-sort-value="${r.opened}">${formatNumber(r.opened)}</td>
        <td class="num" data-sort-value="${r.customized}">${formatNumber(r.customized)}</td>
        <td class="num" data-sort-value="${r.copied}">${formatNumber(r.copied)}</td>
        <td class="num" data-sort-value="${r.webex}">${formatNumber(r.webex)}</td>
        <td class="num" data-sort-value="${r.abandoned}">${formatNumber(r.abandoned)}</td>
        <td class="num" data-sort-value="${r.feedback}">${formatNumber(r.feedback)}</td>
        <td class="num" data-sort-value="${rate}">
          <span class="gf-cell-gauge" style="justify-content:flex-end;">
            <span class="gf-cell-gauge-bar"><span style="width:${rate}%;background:${gaugeColor};"></span></span>
            <span>${rate}%</span>
          </span>
        </td>
      </tr>
    `;
  }).join('');
}

function renderRoleBars() {
  const roles = state.data?.roles || [];
  const wrap = $('role-bars-list');
  $('roles-count-pill').textContent = `${formatNumber(roles.length)} roles`;

  if (roles.length === 0) {
    wrap.innerHTML = '<div style="font-size:13px;color:var(--gf-text-muted);text-align:center;padding:8px 0;">No role interaction data yet.</div>';
    return;
  }

  const maxVal = Math.max(...roles.map(r => r.events || 0), 1);
  wrap.innerHTML = roles.slice(0, 6).map(r => {
    const pct = Math.max(4, Math.round((r.events / maxVal) * 100));
    return `
      <div class="gf-bargauge-row">
        <div class="gf-bargauge-hdr">
          <span class="gf-bargauge-title" title="${escapeHtml(r.role)}">${escapeHtml(r.role)}</span>
          <span class="gf-bargauge-val">${formatNumber(r.events)}</span>
        </div>
        <div class="gf-bargauge-track">
          <div class="gf-bargauge-fill" style="width:${pct}%;background:var(--gf-viz-blue-3);"></div>
        </div>
      </div>
    `;
  }).join('');
}

function renderFeedbackTables() {
  const fb = state.data?.feedback || { byPrompt: [], suggestions: [] };
  const fbTbody = $('feedback-tbody');
  if (!fb.byPrompt || fb.byPrompt.length === 0) {
    fbTbody.innerHTML = '<tr><td colspan="5" class="gf-state-box">No prompt feedback ratings submitted in this window yet.</td></tr>';
  } else {
    fbTbody.innerHTML = fb.byPrompt.map(row => `
      <tr>
        <td><strong>${escapeHtml(row.title)}</strong></td>
        <td class="num"><span class="badge-tone badge-tone--great">${formatNumber(row.worked_great)}</span></td>
        <td class="num"><span class="badge-tone badge-tone--tweak">${formatNumber(row.needs_tweak)}</span></td>
        <td class="num"><span class="badge-tone badge-tone--broken">${formatNumber(row.broken)}</span></td>
        <td class="num">${formatNumber(row.total)}</td>
      </tr>
    `).join('');
  }

  const sugWrap = $('suggestions-wrap');
  const sugList = $('suggestions-list');
  if (fb.suggestions && fb.suggestions.length > 0) {
    sugWrap.hidden = false;
    sugList.innerHTML = fb.suggestions.map(s => `
      <li class="suggestions-item">
        <div>
          <strong>${escapeHtml(s.title)}</strong>
          <div class="suggestions-role">${escapeHtml(s.role)}</div>
        </div>
        <span class="gf-nav-badge">${formatNumber(s.count)}×</span>
      </li>
    `).join('');
  } else {
    sugWrap.hidden = true;
  }

  const searches = state.data?.searches || [];
  const searchTbody = $('searches-tbody');
  if (searches.length === 0) {
    searchTbody.innerHTML = '<tr><td colspan="2" class="gf-state-box">No search queries recorded in this window yet.</td></tr>';
  } else {
    searchTbody.innerHTML = searches.map(s => `
      <tr>
        <td>${escapeHtml(s.term)}</td>
        <td class="num">${formatNumber(s.count)}</td>
      </tr>
    `).join('');
  }
}

function ensureChart(key, elId) {
  if (typeof window.echarts === 'undefined') return null;
  const el = $(elId);
  if (!el) return null;
  if (!state.charts[key]) {
    state.charts[key] = window.echarts.init(el);
  }
  return state.charts[key];
}

function renderChartsForView(viewName) {
  if (!state.data) return;
  const mode = getCurrentTheme();
  const base = getGrafanaEChartsTheme(mode);
  const dark = mode !== 'light';
  const splitColor = dark ? 'rgba(204, 204, 220, 0.08)' : 'rgba(36, 41, 46, 0.08)';
  const axisColor = dark ? 'rgba(204, 204, 220, 0.16)' : 'rgba(36, 41, 46, 0.16)';
  const labelColor = base.textStyle.color;

  if (viewName === 'overview') {
    const trendChart = ensureChart('trend', 'chart-daily-trend');
    if (trendChart) {
      const seriesData = state.data.dailyTrend || [];
      const labels = seriesData.map(x => x.date.slice(5));
      trendChart.setOption({
        ...base,
        tooltip: { ...base.tooltip, trigger: 'axis' },
        legend: {
          top: 0,
          right: 0,
          icon: 'roundRect',
          itemWidth: 10,
          itemHeight: 10,
          textStyle: { color: labelColor, fontSize: 12 }
        },
        grid: { left: 36, right: 24, top: 34, bottom: 24 },
        xAxis: {
          type: 'category',
          data: labels,
          boundaryGap: false,
          axisLine: { lineStyle: { color: axisColor } },
          axisLabel: { color: labelColor, fontSize: 11 }
        },
        yAxis: {
          type: 'value',
          minInterval: 1,
          splitLine: { lineStyle: { color: splitColor } },
          axisLabel: { color: labelColor, fontSize: 11 }
        },
        series: [
          {
            name: 'Page views',
            type: 'line',
            smooth: true,
            symbolSize: 4,
            data: seriesData.map(x => x.pageViews),
            lineStyle: { width: 2, color: base.color[2] },
            itemStyle: { color: base.color[2] },
            areaStyle: { color: dark ? 'rgba(87, 148, 242, 0.12)' : 'rgba(50, 116, 217, 0.10)' }
          },
          {
            name: 'Opened',
            type: 'line',
            smooth: true,
            symbolSize: 4,
            data: seriesData.map(x => x.opened),
            lineStyle: { width: 2, color: base.color[3] },
            itemStyle: { color: base.color[3] }
          },
          {
            name: 'Copied / Webex',
            type: 'line',
            smooth: true,
            symbolSize: 4,
            data: seriesData.map(x => x.used),
            lineStyle: { width: 2.2, color: base.color[0] },
            itemStyle: { color: base.color[0] }
          }
        ]
      }, true);
      trendChart.resize();
    }

    const dwellChart = ensureChart('dwell', 'chart-dwell');
    if (dwellChart) {
      const buckets = state.data.dwellBuckets || [];
      dwellChart.setOption({
        ...base,
        tooltip: { ...base.tooltip, trigger: 'axis', axisPointer: { type: 'shadow' } },
        legend: {
          top: 0,
          right: 0,
          icon: 'roundRect',
          itemWidth: 10,
          itemHeight: 10,
          textStyle: { color: labelColor, fontSize: 12 }
        },
        grid: { left: 36, right: 12, top: 34, bottom: 26 },
        xAxis: {
          type: 'category',
          data: buckets.map(b => b.bucket),
          axisLine: { lineStyle: { color: axisColor } },
          axisLabel: { color: labelColor, fontSize: 11, interval: 0 }
        },
        yAxis: {
          type: 'value',
          minInterval: 1,
          splitLine: { lineStyle: { color: splitColor } },
          axisLabel: { color: labelColor, fontSize: 11 }
        },
        series: [
          {
            name: 'Engaged',
            type: 'bar',
            stack: 'dwell',
            barMaxWidth: 32,
            data: buckets.map(b => b.engaged),
            itemStyle: { color: base.color[0], borderRadius: [0, 0, 2, 2] }
          },
          {
            name: 'Quick bounce',
            type: 'bar',
            stack: 'dwell',
            barMaxWidth: 32,
            data: buckets.map(b => b.passive),
            itemStyle: { color: base.color[1], borderRadius: [2, 2, 0, 0] }
          }
        ]
      }, true);
      dwellChart.resize();
    }
  }

  if (viewName === 'audience') {
    const countryChart = ensureChart('countries', 'chart-countries');
    if (countryChart) {
      const topCountries = (state.data.countries || []).slice(0, 10).reverse();
      countryChart.setOption({
        ...base,
        tooltip: { ...base.tooltip, trigger: 'axis', axisPointer: { type: 'shadow' } },
        grid: { left: 10, right: 20, top: 12, bottom: 22, containLabel: true },
        xAxis: {
          type: 'value',
          minInterval: 1,
          splitLine: { lineStyle: { color: splitColor } },
          axisLabel: { color: labelColor, fontSize: 11 }
        },
        yAxis: {
          type: 'category',
          data: topCountries.length ? topCountries.map(c => resolveCountry(c.code)) : ['No geo data yet'],
          axisLine: { lineStyle: { color: axisColor } },
          axisLabel: { color: dark ? '#ccccdc' : '#24292e', fontSize: 12 }
        },
        series: [{
          name: 'Visitors',
          type: 'bar',
          barMaxWidth: 20,
          data: topCountries.length ? topCountries.map(c => c.users) : [0],
          itemStyle: { color: base.color[2], borderRadius: [0, 3, 3, 0] }
        }]
      }, true);
      countryChart.resize();
    }

    const deviceChart = ensureChart('devices', 'chart-devices');
    if (deviceChart) {
      const devices = state.data.devices || [];
      const devColors = { desktop: base.color[2], mobile: base.color[0], tablet: base.color[5] };
      deviceChart.setOption({
        ...base,
        tooltip: { ...base.tooltip, trigger: 'item', formatter: '{b}: {c} ({d}%)' },
        legend: {
          orient: 'vertical',
          right: 12,
          top: 'middle',
          textStyle: { color: dark ? '#ccccdc' : '#24292e', fontSize: 12 }
        },
        series: [{
          name: 'Device',
          type: 'pie',
          radius: ['52%', '78%'],
          center: ['34%', '50%'],
          label: { show: false },
          data: devices.length
            ? devices.map(d => ({
                name: d.type.charAt(0).toUpperCase() + d.type.slice(1),
                value: d.users,
                itemStyle: { color: devColors[d.type] || base.color[3] }
              }))
            : [{ name: 'No data yet', value: 1, itemStyle: { color: axisColor } }]
        }]
      }, true);
      deviceChart.resize();
    }
  }
}

function exportPromptCsv() {
  const rows = getFilteredFunnelRows();
  const headers = ['Prompt Title', 'Opened', 'Edited', 'Copied', 'Webex Launch', 'Abandoned', 'Feedback', 'Use Rate %'];
  const escapeCsv = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [
    headers.map(escapeCsv).join(','),
    ...rows.map(r => [
      r.title, r.opened, r.customized, r.copied, r.webex, r.abandoned, r.feedback, r.useRatePct
    ].map(escapeCsv).join(','))
  ];
  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `prompt-navigator-analytics-${state.days}d.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  showGrafanaToast('Exported prompt funnel CSV.', { tone: 'ok' });
}

function buildPanelMenuSpec() {
  return {
    header: { title: 'Dashboard panel', subtitle: state.source === 'ga4' ? 'GA4 standard' : 'Instant D1' },
    items: [
      { label: 'Refresh telemetry', icon: icon('refreshCw', 15), shortcut: 'r', onClick: () => fetchStats(true, false) },
      { label: 'Switch to Instant (D1)', active: state.source === 'auto', onClick: () => setSource('auto') },
      { label: 'Switch to GA4 standard', active: state.source === 'ga4', onClick: () => setSource('ga4') },
      { type: 'divider' },
      { label: 'Export prompt CSV', icon: icon('download', 15), onClick: exportPromptCsv },
      { label: 'Print executive report', icon: icon('printer', 15), onClick: () => window.print() }
    ]
  };
}

function setSource(next) {
  state.source = next === 'ga4' ? 'ga4' : 'auto';
  const sel = $('source-select');
  if (sel) sel.value = state.source;
  $('var-pill-source')?.classList.toggle('is-filtered', state.source === 'ga4');
  fetchStats(true, false);
}

function bindEvents() {
  // Passcode visibility & submit
  $('toggle-passcode-btn')?.addEventListener('click', () => {
    const input = $('passcode-input');
    const showing = input.type === 'text';
    input.type = showing ? 'password' : 'text';
    $('toggle-passcode-icon').innerHTML = icon(showing ? 'eye' : 'eyeOff', 15);
  });

  $('auth-form')?.addEventListener('submit', async e => {
    e.preventDefault();
    const val = $('passcode-input').value.trim();
    if (!val) {
      showGate('Please enter the team passcode.');
      return;
    }
    state.passcode = val;
    await fetchStats(false, true);
  });

  // View navigation (MegaMenu + Segmented control + Breadcrumb)
  document.addEventListener('click', (e) => {
    const nav = e.target.closest?.('[data-view]');
    if (nav) {
      e.preventDefault();
      setActiveView(nav.dataset.view, true);
      return;
    }
    const panelMenuBtn = e.target.closest?.('[data-panel-menu]');
    if (panelMenuBtn) {
      e.stopPropagation();
      openMenuFromButton(panelMenuBtn, buildPanelMenuSpec());
    }
  });

  // $source selector
  $('source-select')?.addEventListener('change', (e) => setSource(e.target.value));

  // Refresh, Retry, Print, Lock, Shortcuts
  $('refresh-btn')?.addEventListener('click', () => fetchStats(true, false));
  $('retry-btn')?.addEventListener('click', () => fetchStats(true, false));
  $('print-btn')?.addEventListener('click', () => window.print());
  $('shortcuts-btn')?.addEventListener('click', () => state.shortcuts?.openHelp());
  $('lock-btn')?.addEventListener('click', () => {
    state.passcode = '';
    state.data = null;
    try { sessionStorage.removeItem(PASSCODE_SESSION_KEY); } catch { /* ignore */ }
    $('passcode-input').value = '';
    showGate();
  });

  // Prompt funnel search & CSV export
  $('prompt-search-input')?.addEventListener('input', e => {
    state.promptSearch = e.target.value;
    renderPromptTable();
  });
  $('export-csv-btn')?.addEventListener('click', exportPromptCsv);

  // Right-click & iOS 450ms touch long-press ContextMenu on Prompt Funnel rows
  bindContextMenus((target) => {
    if (target.dataset.gfContext !== 'funnel-row') return null;
    const title = target.dataset.promptTitle || '';
    if (!title) return null;
    return {
      header: { title, subtitle: 'Prompt funnel row' },
      items: [
        {
          label: 'Filter table by this prompt',
          icon: icon('search', 15),
          shortcut: 'f',
          onClick: () => {
            state.promptSearch = title;
            const inp = $('prompt-search-input');
            if (inp) inp.value = title;
            renderPromptTable();
          }
        },
        {
          label: 'Copy prompt title',
          icon: icon('check', 15),
          shortcut: 'c',
          onClick: async () => {
            try { await navigator.clipboard.writeText(title); } catch { /* ignore */ }
            showGrafanaToast('Prompt title copied.', { tone: 'ok' });
          }
        },
        { type: 'divider' },
        { label: 'Export funnel CSV', icon: icon('download', 15), onClick: exportPromptCsv }
      ]
    };
  });

  // Responsive chart resize (window resize + MegaMenu dock/undock + ?kiosk)
  let resizeTimer = null;
  const scheduleResize = () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      Object.values(state.charts).forEach(c => c?.resize());
    }, 100);
  };
  window.addEventListener('resize', scheduleResize);
  const canvas = $('mainCanvas');
  if (canvas && typeof ResizeObserver === 'function') {
    new ResizeObserver(scheduleResize).observe(canvas);
  }

  window.addEventListener('hashchange', () => {
    const h = (window.location.hash || '').replace(/^#/, '');
    if (VIEW_META[h]) setActiveView(h, false);
  });
}

function init() {
  hydrateIcons();

  initGrafanaTheme({
    storageKey: 'gf-theme',
    defaultMode: 'dark',
    onChange: (mode) => {
      const nextIcon = mode === 'dark' ? 'sun' : 'moon';
      document.querySelectorAll('.theme-icon-slot').forEach(slot => {
        const size = parseInt(slot.getAttribute('data-size') || '16', 10);
        slot.innerHTML = icon(nextIcon, size);
      });
      if (state.data) renderChartsForView(state.activeView);
    }
  });

  initMegaMenu({
    shellSelector: '#analytics-shell',
    dockKey: 'gf-analytics-megamenu-docked',
    bookmarksKey: 'gf-analytics-bookmarks'
  });
  initDashboardRows({ storagePrefix: 'gf.analytics.row.' });
  initKioskMode('#analytics-shell');
  bindDialogBackdrops();
  initSortableTables();

  initTimePicker({
    ranges: [
      { value: '7d', label: 'Last 7 days' },
      { value: '28d', label: 'Last 28 days' },
      { value: '90d', label: 'Last 90 days' }
    ],
    onChange: (val) => {
      if (state.activeView) {
        const sp = new URLSearchParams(window.location.search);
        window.history.replaceState(null, '', `?${sp.toString()}#${state.activeView}`);
      }
      const nextDays = RANGE_TO_DAYS[val] || 28;
      if (nextDays !== state.days) {
        state.days = nextDays;
        fetchStats(false, false);
      }
    }
  });

  initCommandPalette({
    dialogId: 'cmdDialog',
    getItems: () => {
      const views = [
        { label: 'Go to Overview', category: 'View', onSelect: () => setActiveView('overview', true) },
        { label: 'Go to Prompt performance', category: 'View', onSelect: () => setActiveView('prompts', true) },
        { label: 'Go to Audience & retention', category: 'View', onSelect: () => setActiveView('audience', true) },
        { label: 'Go to Feedback & demand', category: 'View', onSelect: () => setActiveView('feedback', true) },
        { label: 'Refresh live telemetry', category: 'Action', onSelect: () => fetchStats(true, false) },
        { label: 'Export prompt funnel CSV', category: 'Action', onSelect: exportPromptCsv }
      ];
      const prompts = (state.data?.promptFunnel || []).map(p => ({
        label: p.title,
        category: `${p.useRatePct}% use`,
        onSelect: () => {
          state.promptSearch = p.title;
          const inp = $('prompt-search-input');
          if (inp) inp.value = p.title;
          setActiveView('prompts', true);
          renderPromptTable();
        }
      }));
      return [...views, ...prompts];
    }
  });

  state.shortcuts = initKeyboardShortcuts({
    chords: {
      'g o': { description: 'Go to Overview', onTrigger: () => setActiveView('overview', true) },
      'g p': { description: 'Go to Prompt performance', onTrigger: () => setActiveView('prompts', true) },
      'g a': { description: 'Go to Audience & retention', onTrigger: () => setActiveView('audience', true) },
      'g f': { description: 'Go to Feedback & demand', onTrigger: () => setActiveView('feedback', true) },
      'r': { description: 'Refresh telemetry', onTrigger: () => fetchStats(true, false) }
    }
  });

  // Restore time range & hash from URL
  const sp = new URLSearchParams(window.location.search);
  const urlRange = sp.get('range');
  if (urlRange && RANGE_TO_DAYS[urlRange]) {
    state.days = RANGE_TO_DAYS[urlRange];
    const tpBtn = $('timepicker-btn');
    if (tpBtn) {
      tpBtn.dataset.range = urlRange;
      const lbl = tpBtn.querySelector('[data-gf-timepicker-label]');
      if (lbl) lbl.textContent = `Last ${state.days} days`;
    }
  }
  const initialHash = (window.location.hash || '').replace(/^#/, '');
  if (VIEW_META[initialHash]) state.activeView = initialHash;

  bindEvents();

  let saved = '';
  try { saved = sessionStorage.getItem(PASSCODE_SESSION_KEY) || ''; } catch { saved = ''; }
  if (saved) {
    state.passcode = saved;
    showDashboard();
    fetchStats(false, false);
  } else {
    showGate();
  }
}

document.addEventListener('DOMContentLoaded', init);
