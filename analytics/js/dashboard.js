/**
 * Cisco AI Prompt Navigator — Live Team Analytics Dashboard
 * Consumes passcode-gated https://nav.yappit.org/api/stats (GA4 Property 566098578)
 */

import { icon, hydrateIcons } from './ui-icons.js?v=20261128e';

const API_BASE = '/api/stats';
const THEME_KEY = 'magnetic-prompt-nav-theme';
const PASSCODE_SESSION_KEY = 'nav_analytics_passcode_v1';
const RAIL_COLLAPSE_KEY = 'nav_analytics_rail_collapsed';

const VIEW_META = {
  overview: {
    eyebrow: 'Adoption Overview',
    title: 'Team Adoption & Activity'
  },
  prompts: {
    eyebrow: 'Prompt Funnel',
    title: 'Prompt Performance'
  },
  audience: {
    eyebrow: 'Reach & Retention',
    title: 'Audience & Retention'
  },
  feedback: {
    eyebrow: 'Voice of Employee',
    title: 'Feedback & Demand'
  }
};

const state = {
  passcode: '',
  days: 28,
  activeView: 'overview',
  data: null,
  sortKey: 'useRatePct',
  sortDir: 'desc',
  promptSearch: '',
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

function getCssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function getCurrentTheme() {
  return document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
}

function applyTheme(theme) {
  const next = theme === 'light' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  document.documentElement.classList.toggle('dark', next === 'dark');
  document.documentElement.classList.toggle('light', next === 'light');
  document.documentElement.style.colorScheme = next;
  try {
    localStorage.setItem(THEME_KEY, next);
  } catch {
    // ignore
  }
  const nextIcon = next === 'dark' ? 'sun' : 'moon';
  document.querySelectorAll('.theme-icon-slot').forEach(slot => {
    const size = parseInt(slot.getAttribute('data-size') || '16', 10);
    slot.innerHTML = icon(nextIcon, size);
  });
  if (state.data) {
    renderCharts();
  }
}

function setSyncStatus(text, isError = false) {
  const txt = $('sync-status-text');
  const dot = $('sync-dot');
  if (txt) txt.textContent = text;
  if (dot) dot.classList.toggle('is-error', isError);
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
  if (lbl) lbl.textContent = isLoading ? 'Verifying…' : 'Unlock Dashboard';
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
  setSyncStatus('Refreshing GA4 telemetry…');

  try {
    const url = `${API_BASE}?days=${state.days}${forceRefresh ? '&refresh=1' : ''}`;
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        'X-Dashboard-Passcode': state.passcode
      },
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
    const modeLabel = payload.source === "d1_live" ? "Instant" : "GA4";
    setSyncStatus(`${modeLabel} · Synced ${hhmm} · ${payload.days}D`);

    const printMeta = $('print-meta');
    if (printMeta) {
      printMeta.textContent = `Window: Last ${payload.days} days · Generated ${updated.toLocaleString()}`;
    }

    renderAll();
    return true;
  } catch (err) {
    if (fromAuthSubmit) {
      showGate(`Unable to verify passcode right now (${err.message}).`);
    } else {
      $('loading-state').hidden = true;
      $('data-error-text').textContent = `GA4 telemetry unavailable: ${err.message}`;
      $('data-error-banner').hidden = false;
      setSyncStatus('Sync failed', true);
    }
    return false;
  } finally {
    if (refreshBtn) refreshBtn.classList.remove('is-spinning');
    if (fromAuthSubmit) setAuthLoading(false);
  }
}

function setActiveView(viewName) {
  const key = VIEW_META[viewName] ? viewName : 'overview';
  state.activeView = key;

  document.querySelectorAll('.rail-item[data-view]').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.view === key);
  });

  Object.keys(VIEW_META).forEach(k => {
    const sec = $(`view-${k}`);
    if (sec) sec.hidden = k !== key;
  });

  $('view-eyebrow').textContent = VIEW_META[key].eyebrow;
  $('view-title').textContent = VIEW_META[key].title;

  closeMobileRail();

  // Resize ECharts cleanly after un-hiding container
  if (state.data) {
    requestAnimationFrame(() => {
      renderChartsForView(key);
    });
  }
}

function renderAll() {
  const d = state.data;
  if (!d) return;

  // Rail count badges
  $('nav-count-prompts').textContent = formatNumber(d.promptFunnel?.length || 0);
  $('nav-count-feedback').textContent = formatNumber(d.kpis?.feedbackTotal || 0);

  // Realtime strip
  const rt = d.realtime || {};
  $('rt-active-users').textContent = formatNumber(rt.activeUsers);
  $('rt-events').textContent = formatNumber(rt.totalEvents);
  $('rt-opened').textContent = formatNumber(rt.promptsOpened);
  $('rt-used').textContent = formatNumber(rt.promptsUsed);

  // Overview KPIs
  const k = d.kpis || {};
  $('kpi-visitors').textContent = formatNumber(k.visitors);
  $('kpi-visitors-meta').textContent = `${formatNumber(k.sessions)} sessions · ${formatNumber(k.pageViews)} views`;

  $('kpi-opened').textContent = formatNumber(k.promptsOpened);
  $('kpi-opened-meta').textContent = `${formatNumber(k.promptsCustomized)} customized · ${formatNumber(k.promptsPinned)} pinned`;

  $('kpi-used').textContent = formatNumber(k.promptsUsed);
  $('kpi-used-meta').textContent = `${k.useRatePct || 0}% use rate · ${formatNumber(k.promptsWebex)} Webex · ${formatNumber(k.promptsCopied)} Copy`;

  $('kpi-feedback').textContent = formatNumber(k.feedbackTotal);
  $('kpi-feedback-meta').textContent = `${formatNumber(k.feedbackCount)} ratings · ${formatNumber(k.suggestionCount)} new ideas`;

  $('trend-window-pill').textContent = `Last ${d.days} days`;
  $('avg-dwell-pill').textContent = `Avg dwell: ${formatDuration(k.avgDwellSeconds)}`;

  // Prompt Performance KPIs
  const funnel = d.promptFunnel || [];
  const totalAbandoned = funnel.reduce((sum, r) => sum + (r.abandoned || 0), 0);
  $('kpi-active-prompts').textContent = formatNumber(funnel.length);
  $('kpi-use-rate').textContent = `${k.useRatePct || 0}%`;
  $('kpi-use-rate-meta').textContent = `${formatNumber(k.promptsUsed)} uses from ${formatNumber(k.promptsOpened)} opens`;
  $('kpi-abandoned').textContent = formatNumber(totalAbandoned);
  renderPromptTable();

  // Audience KPIs
  const countries = d.countries || [];
  const devices = d.devices || [];
  $('kpi-countries-count').textContent = formatNumber(countries.length);
  $('kpi-top-country').textContent = countries.length > 0
    ? `Top: ${resolveCountry(countries[0].code)} (${formatNumber(countries[0].users)})`
    : 'Top: —';

  const totalDevUsers = devices.reduce((sum, x) => sum + (x.users || 0), 0);
  if (devices.length > 0) {
    const topDev = devices[0];
    const pct = totalDevUsers > 0 ? Math.round((topDev.users / totalDevUsers) * 100) : 0;
    $('kpi-primary-device').textContent = `${topDev.type.charAt(0).toUpperCase() + topDev.type.slice(1)} ${pct}%`;
    $('kpi-device-split').textContent = devices
      .map(x => `${x.type.charAt(0).toUpperCase() + x.type.slice(1)}: ${formatNumber(x.users)}`)
      .join(' · ');
  } else {
    $('kpi-primary-device').textContent = '—';
    $('kpi-device-split').textContent = 'No device telemetry yet';
  }

  $('kpi-engaged-exits').textContent = formatNumber(k.engagedExits);
  $('kpi-dwell-meta').textContent = `${formatNumber(k.passiveBounces)} quick bounces · Avg ${formatDuration(k.avgDwellSeconds)}`;
  renderRoleBars();

  // Feedback & Demand KPIs
  const fb = d.feedback || { totals: {}, byPrompt: [], suggestions: [] };
  $('kpi-sent-great').textContent = formatNumber(fb.totals?.worked_great);
  $('kpi-sent-tweak').textContent = formatNumber(fb.totals?.needs_tweak);
  $('kpi-sent-broken').textContent = formatNumber(fb.totals?.broken);
  $('kpi-ideas-meta').textContent = `${formatNumber(fb.suggestions?.length || 0)} new prompt ideas`;
  $('ideas-pill').textContent = `${formatNumber(fb.suggestions?.length || 0)} ideas`;
  $('searches-pill').textContent = `${formatNumber(d.searches?.length || 0)} terms`;

  renderFeedbackTables();

  // Ensure active view is visible and charts rendered
  setActiveView(state.activeView);
}

function getSortedFunnelRows() {
  const rows = [...(state.data?.promptFunnel || [])];
  const q = state.promptSearch.trim().toLowerCase();
  const filtered = q ? rows.filter(r => r.title.toLowerCase().includes(q)) : rows;

  const key = state.sortKey;
  const dir = state.sortDir === 'asc' ? 1 : -1;
  filtered.sort((a, b) => {
    if (key === 'title') {
      return a.title.localeCompare(b.title) * dir;
    }
    const diff = (Number(a[key]) || 0) - (Number(b[key]) || 0);
    if (diff !== 0) return diff * dir;
    return (b.opened - a.opened) || a.title.localeCompare(b.title);
  });
  return filtered;
}

function renderPromptTable() {
  const tbody = $('prompt-funnel-tbody');
  const rows = getSortedFunnelRows();

  document.querySelectorAll('.sort-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.sort === state.sortKey);
  });

  if (rows.length === 0) {
    tbody.innerHTML = `<tr><td colspan="8" class="empty-cell">${
      state.promptSearch
        ? 'No prompts match that filter.'
        : 'No prompt interactions recorded in this window yet.'
    }</td></tr>`;
    return;
  }

  tbody.innerHTML = rows.map(r => {
    const rate = Math.min(100, Math.max(0, Number(r.useRatePct) || 0));
    const fillClass = rate >= 60 ? '' : (rate >= 30 ? 'rate-fill--mid' : 'rate-fill--low');
    return `
      <tr>
        <td><strong>${escapeHtml(r.title)}</strong></td>
        <td class="num mono">${formatNumber(r.opened)}</td>
        <td class="num mono">${formatNumber(r.customized)}</td>
        <td class="num mono">${formatNumber(r.copied)}</td>
        <td class="num mono">${formatNumber(r.webex)}</td>
        <td class="num mono">${formatNumber(r.abandoned)}</td>
        <td class="num mono">${formatNumber(r.feedback)}</td>
        <td class="num mono">
          <span class="rate-cell">
            <span class="rate-bar"><span class="rate-fill ${fillClass}" style="width:${rate}%"></span></span>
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
    wrap.innerHTML = '<div style="font-size:12.5px;color:var(--mds-text-muted);text-align:center;padding:8px 0;">No role interaction data yet.</div>';
    return;
  }

  const maxVal = Math.max(...roles.map(r => r.events || 0), 1);
  wrap.innerHTML = roles.slice(0, 6).map(r => {
    const pct = Math.max(4, Math.round((r.events / maxVal) * 100));
    return `
      <div class="role-row">
        <div class="role-row-meta">
          <span class="role-name" title="${escapeHtml(r.role)}">${escapeHtml(r.role)}</span>
          <span class="mono" style="color:var(--mds-text-muted)">${formatNumber(r.events)}</span>
        </div>
        <div class="role-track"><div class="role-fill" style="width:${pct}%"></div></div>
      </div>
    `;
  }).join('');
}

function renderFeedbackTables() {
  const fb = state.data?.feedback || { byPrompt: [], suggestions: [] };
  const fbTbody = $('feedback-tbody');
  if (!fb.byPrompt || fb.byPrompt.length === 0) {
    fbTbody.innerHTML = '<tr><td colspan="5" class="empty-cell">No prompt feedback ratings submitted in this window yet.</td></tr>';
  } else {
    fbTbody.innerHTML = fb.byPrompt.map(row => `
      <tr>
        <td><strong>${escapeHtml(row.title)}</strong></td>
        <td class="num mono"><span class="badge-tone badge-tone--great">${formatNumber(row.worked_great)}</span></td>
        <td class="num mono"><span class="badge-tone badge-tone--tweak">${formatNumber(row.needs_tweak)}</span></td>
        <td class="num mono"><span class="badge-tone badge-tone--broken">${formatNumber(row.broken)}</span></td>
        <td class="num mono">${formatNumber(row.total)}</td>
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
        <span class="panel-pill mono">${formatNumber(s.count)}×</span>
      </li>
    `).join('');
  } else {
    sugWrap.hidden = true;
  }

  const searches = state.data?.searches || [];
  const searchTbody = $('searches-tbody');
  if (searches.length === 0) {
    searchTbody.innerHTML = '<tr><td colspan="2" class="empty-cell">No search queries recorded in this window yet.</td></tr>';
  } else {
    searchTbody.innerHTML = searches.map(s => `
      <tr>
        <td>${escapeHtml(s.term)}</td>
        <td class="num mono">${formatNumber(s.count)}</td>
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

function chartPalette() {
  const isLight = getCurrentTheme() === 'light';
  return {
    textPrimary: getCssVar('--mds-text-primary') || (isLight ? '#1f2630' : '#ecf0f5'),
    textMuted: getCssVar('--mds-text-muted') || (isLight ? '#586372' : '#929aa4'),
    border: getCssVar('--mds-border-subtle') || (isLight ? '#e1e7ef' : '#232c36'),
    tooltipBg: isLight ? 'rgba(255, 255, 255, 0.96)' : 'rgba(17, 25, 36, 0.95)',
    blue: getCssVar('--mds-interact') || '#649ef5',
    cyan: getCssVar('--mds-positive') || '#33bbf5',
    green: getCssVar('--mds-healthy') || '#5eb035',
    amber: getCssVar('--mds-warning') || '#f0c243',
    purple: getCssVar('--mds-info') || '#b587fa',
    red: getCssVar('--mds-negative') || '#fa5762'
  };
}

function renderCharts() {
  renderChartsForView(state.activeView);
}

function renderChartsForView(viewName) {
  if (!state.data) return;
  const p = chartPalette();

  if (viewName === 'overview') {
    const trendChart = ensureChart('trend', 'chart-daily-trend');
    if (trendChart) {
      const seriesData = state.data.dailyTrend || [];
      const labels = seriesData.map(x => x.date.slice(5)); // MM-DD
      trendChart.setOption({
        backgroundColor: 'transparent',
        tooltip: {
          trigger: 'axis',
          backgroundColor: p.tooltipBg,
          borderColor: p.border,
          textStyle: { color: p.textPrimary, fontSize: 12 }
        },
        legend: {
          top: 0,
          right: 0,
          icon: 'roundRect',
          itemWidth: 10,
          itemHeight: 10,
          textStyle: { color: p.textMuted, fontSize: 12 }
        },
        grid: { left: 36, right: 16, top: 38, bottom: 26 },
        xAxis: {
          type: 'category',
          data: labels,
          boundaryGap: false,
          axisLine: { lineStyle: { color: p.border } },
          axisLabel: { color: p.textMuted, fontSize: 11 }
        },
        yAxis: {
          type: 'value',
          minInterval: 1,
          splitLine: { lineStyle: { color: p.border, type: 'dashed' } },
          axisLabel: { color: p.textMuted, fontSize: 11 }
        },
        series: [
          {
            name: 'Page Views',
            type: 'line',
            smooth: true,
            symbolSize: 5,
            data: seriesData.map(x => x.pageViews),
            lineStyle: { width: 2, color: p.blue },
            itemStyle: { color: p.blue },
            areaStyle: { color: 'rgba(100, 158, 245, 0.12)' }
          },
          {
            name: 'Opened',
            type: 'line',
            smooth: true,
            symbolSize: 5,
            data: seriesData.map(x => x.opened),
            lineStyle: { width: 2, color: p.cyan },
            itemStyle: { color: p.cyan }
          },
          {
            name: 'Copied / Webex',
            type: 'line',
            smooth: true,
            symbolSize: 5,
            data: seriesData.map(x => x.used),
            lineStyle: { width: 2.5, color: p.green },
            itemStyle: { color: p.green }
          }
        ]
      }, true);
      trendChart.resize();
    }

    const dwellChart = ensureChart('dwell', 'chart-dwell');
    if (dwellChart) {
      const buckets = state.data.dwellBuckets || [];
      dwellChart.setOption({
        backgroundColor: 'transparent',
        tooltip: {
          trigger: 'axis',
          axisPointer: { type: 'shadow' },
          backgroundColor: p.tooltipBg,
          borderColor: p.border,
          textStyle: { color: p.textPrimary, fontSize: 12 }
        },
        legend: {
          top: 0,
          right: 0,
          icon: 'roundRect',
          itemWidth: 10,
          itemHeight: 10,
          textStyle: { color: p.textMuted, fontSize: 12 }
        },
        grid: { left: 36, right: 14, top: 38, bottom: 28 },
        xAxis: {
          type: 'category',
          data: buckets.map(b => b.bucket),
          axisLine: { lineStyle: { color: p.border } },
          axisLabel: { color: p.textMuted, fontSize: 11 }
        },
        yAxis: {
          type: 'value',
          minInterval: 1,
          splitLine: { lineStyle: { color: p.border, type: 'dashed' } },
          axisLabel: { color: p.textMuted, fontSize: 11 }
        },
        series: [
          {
            name: 'Engaged',
            type: 'bar',
            stack: 'dwell',
            barMaxWidth: 34,
            data: buckets.map(b => b.engaged),
            itemStyle: { color: p.green, borderRadius: [0, 0, 4, 4] }
          },
          {
            name: 'Quick Bounce',
            type: 'bar',
            stack: 'dwell',
            barMaxWidth: 34,
            data: buckets.map(b => b.passive),
            itemStyle: { color: p.amber, borderRadius: [4, 4, 0, 0] }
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
        backgroundColor: 'transparent',
        tooltip: {
          trigger: 'axis',
          axisPointer: { type: 'shadow' },
          backgroundColor: p.tooltipBg,
          borderColor: p.border,
          textStyle: { color: p.textPrimary, fontSize: 12 }
        },
        grid: { left: 12, right: 24, top: 14, bottom: 24, containLabel: true },
        xAxis: {
          type: 'value',
          minInterval: 1,
          splitLine: { lineStyle: { color: p.border, type: 'dashed' } },
          axisLabel: { color: p.textMuted, fontSize: 11 }
        },
        yAxis: {
          type: 'category',
          data: topCountries.length ? topCountries.map(c => resolveCountry(c.code)) : ['No geo data yet'],
          axisLine: { lineStyle: { color: p.border } },
          axisLabel: { color: p.textPrimary, fontSize: 11.5 }
        },
        series: [{
          name: 'Visitors',
          type: 'bar',
          barMaxWidth: 20,
          data: topCountries.length ? topCountries.map(c => c.users) : [0],
          itemStyle: { color: p.cyan, borderRadius: [0, 5, 5, 0] }
        }]
      }, true);
      countryChart.resize();
    }

    const deviceChart = ensureChart('devices', 'chart-devices');
    if (deviceChart) {
      const devices = state.data.devices || [];
      const devColors = { desktop: p.blue, mobile: p.cyan, tablet: p.purple };
      deviceChart.setOption({
        backgroundColor: 'transparent',
        tooltip: {
          trigger: 'item',
          backgroundColor: p.tooltipBg,
          borderColor: p.border,
          textStyle: { color: p.textPrimary, fontSize: 12 },
          formatter: '{b}: {c} ({d}%)'
        },
        legend: {
          orient: 'vertical',
          right: 12,
          top: 'middle',
          textStyle: { color: p.textPrimary, fontSize: 12 }
        },
        series: [{
          name: 'Device',
          type: 'pie',
          radius: ['52%', '78%'],
          center: ['34%', '50%'],
          avoidLabelOverlap: true,
          label: { show: false },
          data: devices.length
            ? devices.map(d => ({
                name: d.type.charAt(0).toUpperCase() + d.type.slice(1),
                value: d.users,
                itemStyle: { color: devColors[d.type] || p.green }
              }))
            : [{ name: 'No data yet', value: 1, itemStyle: { color: p.border } }]
        }]
      }, true);
      deviceChart.resize();
    }
  }
}

function exportPromptCsv() {
  const rows = getSortedFunnelRows();
  const headers = ['Prompt Title', 'Opened', 'Edited', 'Copied', 'Webex Launch', 'Abandoned', 'Feedback', 'Use Rate %'];
  const escapeCsv = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [
    headers.map(escapeCsv).join(','),
    ...rows.map(r => [
      r.title,
      r.opened,
      r.customized,
      r.copied,
      r.webex,
      r.abandoned,
      r.feedback,
      r.useRatePct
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
}

function closeMobileRail() {
  const shell = $('workspace-shell');
  const btn = $('mobile-menu-btn');
  const ico = $('mobile-menu-icon');
  const lbl = $('mobile-menu-label');
  shell?.classList.remove('mobile-rail-open');
  btn?.setAttribute('aria-expanded', 'false');
  if (ico) ico.innerHTML = icon('menu', 16);
  if (lbl) lbl.textContent = 'Menu';
}

function toggleMobileRail() {
  const shell = $('workspace-shell');
  const open = !shell.classList.contains('mobile-rail-open');
  shell.classList.toggle('mobile-rail-open', open);
  $('mobile-menu-btn')?.setAttribute('aria-expanded', String(open));
  $('mobile-menu-icon').innerHTML = icon(open ? 'x' : 'menu', 16);
  $('mobile-menu-label').textContent = open ? 'Close' : 'Menu';
}

function toggleRailCollapse() {
  const shell = $('workspace-shell');
  const collapsed = !shell.classList.contains('rail-collapsed');
  shell.classList.toggle('rail-collapsed', collapsed);
  $('rail-collapse-icon').innerHTML = icon(collapsed ? 'panelLeftOpen' : 'panelLeftClose', 16);
  try { localStorage.setItem(RAIL_COLLAPSE_KEY, collapsed ? '1' : '0'); } catch { /* ignore */ }
  setTimeout(() => Object.values(state.charts).forEach(c => c?.resize()), 220);
}

function bindEvents() {
  // Passcode visibility toggle
  $('toggle-passcode-btn')?.addEventListener('click', () => {
    const input = $('passcode-input');
    const showing = input.type === 'text';
    input.type = showing ? 'password' : 'text';
    $('toggle-passcode-icon').innerHTML = icon(showing ? 'eye' : 'eyeOff', 15);
  });

  // Passcode submit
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

  // Theme toggles (gate + main topbar)
  ['theme-toggle-btn', 'auth-theme-btn'].forEach(id => {
    $(id)?.addEventListener('click', () => {
      applyTheme(getCurrentTheme() === 'dark' ? 'light' : 'dark');
    });
  });

  // Brand home
  $('brand-home-btn')?.addEventListener('click', () => setActiveView('overview'));

  // Left rail navigation
  document.querySelectorAll('.rail-item[data-view]').forEach(btn => {
    btn.addEventListener('click', () => setActiveView(btn.dataset.view));
  });

  // Date range selector
  document.querySelectorAll('.range-btn[data-days]').forEach(btn => {
    btn.addEventListener('click', () => {
      const nextDays = Number(btn.dataset.days);
      if (nextDays === state.days) return;
      state.days = nextDays;
      document.querySelectorAll('.range-btn[data-days]').forEach(b => {
        const active = Number(b.dataset.days) === nextDays;
        b.classList.toggle('active', active);
        b.setAttribute('aria-pressed', String(active));
      });
      fetchStats(false, false);
    });
  });

  // Refresh, Retry, Print, Lock
  $('refresh-btn')?.addEventListener('click', () => fetchStats(true, false));
  $('retry-btn')?.addEventListener('click', () => fetchStats(true, false));
  $('print-btn')?.addEventListener('click', () => window.print());
  $('lock-btn')?.addEventListener('click', () => {
    state.passcode = '';
    state.data = null;
    try { sessionStorage.removeItem(PASSCODE_SESSION_KEY); } catch { /* ignore */ }
    $('passcode-input').value = '';
    closeMobileRail();
    showGate();
  });

  // Rail collapse & mobile drawer
  $('rail-collapse-btn')?.addEventListener('click', toggleRailCollapse);
  $('mobile-menu-btn')?.addEventListener('click', toggleMobileRail);
  $('rail-backdrop')?.addEventListener('click', closeMobileRail);

  // Prompt table search & sort & CSV export
  $('prompt-search-input')?.addEventListener('input', e => {
    state.promptSearch = e.target.value;
    renderPromptTable();
  });

  document.querySelectorAll('.sort-btn[data-sort]').forEach(btn => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.sort;
      if (state.sortKey === key) {
        state.sortDir = state.sortDir === 'desc' ? 'asc' : 'desc';
      } else {
        state.sortKey = key;
        state.sortDir = key === 'title' ? 'asc' : 'desc';
      }
      renderPromptTable();
    });
  });

  $('export-csv-btn')?.addEventListener('click', exportPromptCsv);

  // Responsive chart resize
  let resizeTimer = null;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      Object.values(state.charts).forEach(c => c?.resize());
    }, 120);
  });
}

function init() {
  hydrateIcons();
  applyTheme(getCurrentTheme());

  try {
    if (localStorage.getItem(RAIL_COLLAPSE_KEY) === '1' && window.innerWidth > 900) {
      $('workspace-shell')?.classList.add('rail-collapsed');
      $('rail-collapse-icon').innerHTML = icon('panelLeftOpen', 16);
    }
  } catch {
    // ignore
  }

  bindEvents();

  // Auto-unlock if passcode already validated in this browser tab session
  let saved = '';
  try {
    saved = sessionStorage.getItem(PASSCODE_SESSION_KEY) || '';
  } catch {
    saved = '';
  }

  if (saved) {
    state.passcode = saved;
    showDashboard();
    fetchStats(false, false);
  } else {
    showGate();
  }
}

document.addEventListener('DOMContentLoaded', init);
