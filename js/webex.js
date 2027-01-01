/**
 * Cisco AI Prompt Navigator — Webex Protocol (MyAgent), Clipboard, HTML Escape & Grafana Toasts
 */

import { showGrafanaToast } from './grafana-ui.js?v=20270101b';

export const MY_AGENT_BOT = {
  name: 'MyAgent',
  email: 'circuitpulse@webex.bot',
  pillClass: 'bot-pill--agent',
  dotClass: 'bot-dot--agent'
};

export function getBotMeta() {
  return MY_AGENT_BOT;
}

export function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

export async function copyToClipboard(text) {
  if (!text) return false;
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.left = '-999999px';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch (err) {
    console.error('Clipboard copy failed:', err);
    return false;
  }
}

export function openWebexBot() {
  window.location.href = `webexteams://im?email=${encodeURIComponent(MY_AGENT_BOT.email)}`;
}

export function showToast(message, type = 'info', duration = 3000) {
  const tone = type === 'success' ? 'ok' : type === 'error' ? 'err' : type === 'warn' ? 'warn' : 'info';
  showGrafanaToast(message, { tone, durationMs: duration });
}
