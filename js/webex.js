/**
 * Cisco AI Prompt Navigator — Webex Protocol, Clipboard, HTML Escape & Toasts
 */

import { icon } from './icons.js';

export const WEBEX_BOTS = {
  circuit: {
    name: 'Circuit AI',
    email: 'enterprise-chat-ai@webex.bot',
    badgeClass: 'bot-badge--circuit',
    dotClass: 'bot-dot--circuit'
  },
  my_agent: {
    name: 'My Agent',
    email: 'circuitpulse@webex.bot',
    badgeClass: 'bot-badge--agent',
    dotClass: 'bot-dot--agent'
  },
  both: {
    name: 'Circuit + My Agent',
    email: 'enterprise-chat-ai@webex.bot',
    badgeClass: 'bot-badge--both',
    dotClass: 'bot-dot--both'
  }
};

export function getBotMeta(botKey) {
  return WEBEX_BOTS[botKey] || WEBEX_BOTS.circuit;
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

export function openWebexBot(botKey) {
  const bot = getBotMeta(botKey);
  window.location.href = `webexteams://im?email=${encodeURIComponent(bot.email)}`;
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
