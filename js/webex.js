/**
 * Cisco AI Prompt Navigator — Webex Protocol (MyAgent), Clipboard, HTML Escape & Toasts
 */

import { icon } from './icons.js?v=20261127d';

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
  let container = document.getElementById('toast-container');
  if (!container) {
    container = document.createElement('div');
    container.id = 'toast-container';
    container.className = 'toast-container';
    document.body.appendChild(container);
  }

  const iconName = type === 'success' ? 'check' : type === 'error' ? 'alertCircle' : 'info';
  const toast = document.createElement('div');
  toast.className = `toast toast--${type}`;
  toast.innerHTML = `<span class="toast-icon">${icon(iconName, 16)}</span><span>${escapeHtml(message)}</span>`;
  container.appendChild(toast);

  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateY(8px)';
    toast.style.transition = 'opacity 0.2s ease, transform 0.2s ease';
    setTimeout(() => toast.remove(), 220);
  }, duration);
}
