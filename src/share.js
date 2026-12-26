import os from 'node:os';
import { sha256, stableStringify, toPosix } from './util.js';
import { scrubSecrets } from './analyze.js';

export const SHARE_PROJECT = '<project>';
export const SHARE_TRANSCRIPT = '<session transcript>';
export const HIDDEN_PROMPT = '[prompt hidden]';
export const HIDDEN_TITLE = '[title hidden]';

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const WINDOWS_PATH_RE = /(?<![\w])[A-Za-z]:[\\/](?:[^\\/\s"'`<>|]+[\\/])*[^\\/\s"'`<>|]*/g;
const UNC_PATH_RE = /\\\\[^\\/\s"'`<>|]+[\\/][^\\/\s"'`<>|]+(?:[\\/][^\\/\s"'`<>|]*)*/g;
const POSIX_PATH_RE = /(?<![\w:./\\~$<>\-])\/(?:[^\s"'`<>|/]+\/)+[^\s"'`<>|]*/g;
const TILDE_PATH_RE = /(?<![\w])~[\\/][^\s"'`<>|]*/g;
const HOME_ENV_PATH_RE = /(?:\$HOME|\$\{HOME\})[\\/][^\s"'`<>|]*/g;
const HOME_PATTERNS = [
  /[A-Za-z]:[\\/]Users[\\/][^\\/\s"'`<>|]+/gi,
  /(?<![\w.-])\/home\/[^/\s"'`<>|]+/g,
  /(?<![\w.-])\/Users\/[^/\s"'`<>|]+/g,
  /(?<![\w.-])\/root(?=[\\/\s"'`<>|]|$)/g,
];

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function basenameOf(match) {
  const normalized = toPosix(match).replace(/\/+$/, '');
  if (!normalized) return '<path>';
  if (/^[A-Za-z]:\/Users\/[^/]+$/i.test(normalized)) return '<home>';
  if (/^\/(?:home|Users|root)\/[^/]+$/.test(normalized)) return '<home>';
  const parts = normalized.split('/').filter(Boolean);
  const base = parts[parts.length - 1] || '';
  if (!base || /^[A-Za-z]:$/.test(base)) return '<path>';
  return `<path>/${base}`;
}

function safeOsUsername() {
  try {
    return os.userInfo().username;
  } catch {
    return '';
  }
}

function projectPatterns(projectRoots) {
  const patterns = [];
  for (const root of projectRoots || []) {
    if (typeof root !== 'string' || !root.trim()) continue;
    const base = root.trim().replace(/[\\/]+$/, '');
    if (!base) continue;
    const variants = new Set([base, toPosix(base), toPosix(base).replace(/\//g, '\\')]);
    for (const variant of [...variants].sort((a, b) => b.length - a.length)) {
      if (variant.length < 3) continue;
      patterns.push(new RegExp(`${escapeRegExp(variant)}(?=[\\\\/\\s"'\`<>|,;:)\\]]|$)`, 'gi'));
    }
  }
  return patterns;
}

/**
 * Redact usernames, home directories, absolute paths, emails and secrets from a single string.
 * Relative paths such as `src/cart.js` are kept so the receipt stays readable.
 * `projectRoots` (session cwd / repo root) are replaced with `<project>` so sub-paths keep
 * their relative shape (`<project>/src/app.js`).
 */
export function redactShareText(text, usernames = [], projectRoots = []) {
  let out = scrubSecrets(String(text ?? ''));
  for (const pattern of projectPatterns(projectRoots)) out = out.replace(pattern, SHARE_PROJECT);
  out = out.replace(/<project>[\\/]/g, '<project>/');
  out = out.replace(EMAIL_RE, '<email>');
  out = out.replace(WINDOWS_PATH_RE, basenameOf);
  out = out.replace(UNC_PATH_RE, basenameOf);
  out = out.replace(POSIX_PATH_RE, basenameOf);
  out = out.replace(TILDE_PATH_RE, basenameOf);
  out = out.replace(HOME_ENV_PATH_RE, basenameOf);
  for (const pattern of HOME_PATTERNS) out = out.replace(pattern, '<home>');
  for (const name of usernames) {
    if (typeof name !== 'string' || name.trim().length < 2) continue;
    const re = new RegExp(`(?<![\\w.-])${escapeRegExp(name.trim())}(?![\\w.-])`, 'gi');
    out = out.replace(re, '<user>');
  }
  return out;
}

function redactDeep(value, usernames, projectRoots) {
  if (typeof value === 'string') return redactShareText(value, usernames, projectRoots);
  if (Array.isArray(value)) return value.map((item) => redactDeep(item, usernames, projectRoots));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, inner] of Object.entries(value)) out[key] = redactDeep(inner, usernames, projectRoots);
    return out;
  }
  return value;
}

/**
 * Produce a share-safe copy of a receipt: usernames, home directories, absolute paths, emails and
 * secrets are redacted; prompt text and the session title are hidden unless `includePrompts` is true.
 * The returned copy gets its own seal because its contents differ from the original receipt.
 */
export function redactReceiptForShare(receipt, options = {}) {
  if (!receipt || typeof receipt !== 'object') throw new Error('redactReceiptForShare requires a receipt object');
  const includePrompts = options.includePrompts === true;
  const usernames = new Set();
  const candidates = [
    options.username,
    ...(Array.isArray(options.usernames) ? options.usernames : []),
    process.env.USER,
    process.env.USERNAME,
    safeOsUsername(),
  ];
  for (const name of candidates) {
    if (typeof name === 'string' && name.trim().length >= 2) usernames.add(name.trim());
  }
  const projectRoots = [receipt.session?.cwd, receipt.summary?.repo?.root].filter(Boolean);

  const clone = JSON.parse(JSON.stringify(receipt));
  delete clone.digest;
  const shared = redactDeep(clone, [...usernames], projectRoots);

  shared.session.cwd = shared.session.cwd ? SHARE_PROJECT : '';
  shared.session.sourcePath = shared.session.sourcePath ? SHARE_TRANSCRIPT : '';
  if (shared.summary?.repo?.root) shared.summary.repo.root = SHARE_PROJECT;

  if (!includePrompts) {
    shared.session.title = shared.session.title ? HIDDEN_TITLE : '';
    for (const event of shared.activity || []) {
      if (event.type === 'prompt') event.label = HIDDEN_PROMPT;
    }
  }

  shared.share = { redacted: true, promptsIncluded: includePrompts };
  shared.digest = `sha256:${sha256(stableStringify(shared))}`;
  return shared;
}
