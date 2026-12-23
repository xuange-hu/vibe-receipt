import crypto from 'node:crypto';

const ANSI_CSI = /\u001B\[[0-?]*[ -/]*[@-~]/g;
const ANSI_OSC = /\u001B\][^\u0007]*(?:\u0007|\u001B\\)/g;
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
const INVISIBLE_CHARS = /[\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g;

/**
 * Normalize untrusted text from session logs: strip ANSI, control characters
 * and invisible/bidi characters, and normalize newlines.
 */
export function sanitizeText(input) {
  if (input === null || input === undefined) return '';
  let s;
  if (typeof input === 'string') {
    s = input;
  } else {
    try {
      s = JSON.stringify(input);
    } catch {
      s = String(input);
    }
  }
  return s
    .replace(/\r\n?/g, '\n')
    .replace(ANSI_OSC, '')
    .replace(ANSI_CSI, '')
    .replace(CONTROL_CHARS, '')
    .replace(INVISIBLE_CHARS, '');
}

export function stripAnsi(input) {
  return String(input ?? '').replace(ANSI_OSC, '').replace(ANSI_CSI, '');
}

export function escapeHtml(input) {
  return String(input ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function truncate(input, max = 120) {
  const chars = Array.from(String(input ?? ''));
  if (chars.length <= max) return chars.join('');
  if (max <= 1) return '…';
  return chars.slice(0, max - 1).join('') + '…';
}

export function oneLine(input) {
  return String(input ?? '').replace(/\s+/g, ' ').trim();
}

export function sha256(input) {
  return crypto.createHash('sha256').update(String(input), 'utf8').digest('hex');
}

function sortDeep(value) {
  if (Array.isArray(value)) return value.map(sortDeep);
  if (value && typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value).sort()) {
      if (value[key] === undefined) continue;
      out[key] = sortDeep(value[key]);
    }
    return out;
  }
  if (typeof value === 'number' && !Number.isFinite(value)) return null;
  return value;
}

/**
 * Deterministic JSON serialization (sorted keys) used for digest computation.
 */
export function stableStringify(value) {
  return JSON.stringify(sortDeep(value));
}

export function formatDuration(ms) {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0) return 'unknown';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const totalSeconds = ms / 1000;
  if (totalSeconds < 60) return `${totalSeconds.toFixed(1)}s`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = Math.round(totalSeconds % 60);
  if (minutes < 60) return `${minutes}m ${seconds}s`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h ${minutes % 60}m`;
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

export function formatDateTime(value) {
  if (!value) return 'unknown';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return 'unknown';
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

export function formatClock(value) {
  if (!value) return '--:--:--';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '--:--:--';
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

export function formatNumber(n) {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  return Number(n).toLocaleString('en-US');
}

export function formatUsd(n) {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  if (n === 0) return '$0.00';
  if (n < 0.01) return `$${n.toFixed(4)}`;
  return `$${n.toFixed(2)}`;
}

export function shortId(id, len = 8) {
  const s = String(id ?? '');
  return s.length <= len ? s : s.slice(0, len);
}

export function pluralize(count, singular, plural) {
  return `${formatNumber(count)} ${count === 1 ? singular : (plural || singular + 's')}`;
}

export function toPosix(p) {
  return String(p ?? '').replace(/\\/g, '/');
}

export function shortenMiddle(text, max = 60) {
  const chars = Array.from(String(text ?? ''));
  if (chars.length <= max) return chars.join('');
  const head = Math.ceil((max - 1) / 2);
  const tail = Math.floor((max - 1) / 2);
  return chars.slice(0, head).join('') + '…' + chars.slice(chars.length - tail).join('');
}
