import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseClaudeSession } from './claude.js';
import { parseCodexSession } from './codex.js';
import { aiderCwd, aiderSessionId, isAiderHistoryFile, parseAiderSession } from './aider.js';
import { sanitizeText } from '../util.js';

export { parseClaudeSession } from './claude.js';
export { parseCodexSession } from './codex.js';
export { parseAiderSession, isAiderHistoryFile } from './aider.js';

const AIDER_HISTORY_FILE = '.aider.chat.history.md';

function readHeadLines(filePath, maxLines = 60) {
  let fd;
  try {
    fd = fs.openSync(filePath, 'r');
    const chunkSize = 16 * 1024;
    const buffer = Buffer.alloc(chunkSize);
    const bytes = fs.readSync(fd, buffer, 0, chunkSize, 0);
    const text = buffer.subarray(0, bytes).toString('utf8');
    return text.split(/\r?\n/).slice(0, maxLines);
  } catch {
    return [];
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore
      }
    }
  }
}

/**
 * Detect which agent produced a session file.
 * Returns 'claude-code' | 'codex' | 'aider' | null.
 */
export function detectFormat(filePath) {
  if (isAiderHistoryFile(filePath)) return 'aider';
  const lines = readHeadLines(filePath);
  let sawClaudeShape = false;
  for (const line of lines) {
    if (!line.trim()) continue;
    if (/^#\s*aider chat started at\s+\d{4}-\d{2}-\d{2}/i.test(line)) return 'aider';
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (!entry || typeof entry !== 'object') continue;
    if (entry.type === 'session_meta') return 'codex';
    if (entry.type === 'response_item' || entry.type === 'turn_context') return 'codex';
    if (entry.type === 'user' || entry.type === 'assistant') {
      sawClaudeShape = true;
      return 'claude-code';
    }
    if (typeof entry.sessionId === 'string' && entry.type !== 'session_meta') {
      sawClaudeShape = true;
    }
  }
  return sawClaudeShape ? 'claude-code' : null;
}

const MAX_SESSION_BYTES = 256 * 1024 * 1024;

export function parseSessionFile(filePath, options = {}) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Session file not found: ${filePath}`);
  }
  const stat = fs.statSync(filePath);
  if (!stat.isFile()) {
    throw new Error(`Session path is not a file: ${filePath}`);
  }
  if (stat.size > MAX_SESSION_BYTES) {
    const mb = Math.round(stat.size / (1024 * 1024));
    throw new Error(
      `Session file is too large (${mb} MB; limit is ${MAX_SESSION_BYTES / (1024 * 1024)} MB): ${filePath}`,
    );
  }
  const format = detectFormat(filePath);
  if (format === 'codex') return parseCodexSession(filePath, options);
  if (format === 'claude-code') return parseClaudeSession(filePath, options);
  if (format === 'aider') return parseAiderSession(filePath, options);
  throw new Error(
    `Unrecognized session format: ${filePath}. Expected a Claude Code or Codex JSONL transcript, or an Aider Markdown chat history.`,
  );
}

export function claudeProjectsDir() {
  return process.env.VIBE_RECEIPT_CLAUDE_DIR || path.join(os.homedir(), '.claude', 'projects');
}

export function codexSessionsDir() {
  return process.env.VIBE_RECEIPT_CODEX_DIR || path.join(os.homedir(), '.codex', 'sessions');
}

/** Claude Code encodes a project's absolute cwd into the project directory name. */
export function encodeClaudeProjectDir(cwd) {
  return String(cwd).replace(/[:\\/]/g, '-');
}

function normalizePathForCompare(p) {
  return String(p || '')
    .replace(/\\/g, '/')
    .replace(/\/+$/, '')
    .toLowerCase();
}

/**
 * Return equivalent forms of an absolute path.
 * On macOS, /var and /tmp are symlinks under /private, so a child process may report
 * /private/var/... while a transcript recorded /var/... (or vice versa).
 */
export function pathAliases(p) {
  const base = path.resolve(String(p));
  const variants = new Set([base]);
  try {
    variants.add(fs.realpathSync.native(base));
  } catch {
    // The path may not exist anymore (e.g. a historical session cwd).
  }
  for (const variant of [...variants]) {
    if (variant.startsWith('/private/')) {
      variants.add(variant.slice('/private'.length));
    } else if (variant.startsWith('/var/') || variant.startsWith('/tmp/')) {
      variants.add(`/private${variant}`);
    }
  }
  return [...variants];
}

function walkJsonl(dir, maxFiles = 2000) {
  const results = [];
  const stack = [dir];
  while (stack.length && results.length < maxFiles) {
    const current = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.jsonl')) {
        results.push(full);
        if (results.length >= maxFiles) break;
      }
    }
  }
  return results;
}

function quickReadMeta(filePath, format) {
  if (format === 'aider') {
    return { cwd: aiderCwd(filePath), sessionId: aiderSessionId(filePath), model: '', branch: '' };
  }
  const lines = readHeadLines(filePath, 40);
  let cwd = '';
  let sessionId = '';
  let model = '';
  let branch = '';
  for (const line of lines) {
    if (!line.trim()) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (!entry || typeof entry !== 'object') continue;
    if (format === 'claude-code') {
      if (!cwd && entry.cwd) cwd = String(entry.cwd);
      if (!sessionId && entry.sessionId) sessionId = String(entry.sessionId);
      if (!branch && entry.gitBranch) branch = String(entry.gitBranch);
      if (entry.message?.model) model = String(entry.message.model);
    } else {
      const payload = entry.payload || {};
      if (entry.type === 'session_meta') {
        if (!cwd && payload.cwd) cwd = String(payload.cwd);
        if (!sessionId && payload.id) sessionId = String(payload.id);
        if (!branch && payload.git?.branch) branch = String(payload.git.branch);
      }
      if (entry.type === 'turn_context' && payload.model) model = String(payload.model);
      if (!cwd && (entry.type === 'turn_context' || entry.type === 'response_item') && payload.cwd) {
        cwd = String(payload.cwd);
      }
    }
  }
  return { cwd, sessionId: sessionId || path.basename(filePath).replace(/\.jsonl$/i, ''), model, branch };
}

function collectSessionFiles(options = {}) {
  const files = [];

  const claudeDir = options.claudeDir || claudeProjectsDir();
  if (fs.existsSync(claudeDir)) {
    let projectDirs = [];
    try {
      projectDirs = fs.readdirSync(claudeDir, { withFileTypes: true }).filter((d) => d.isDirectory());
    } catch {
      projectDirs = [];
    }
    for (const projectDir of projectDirs) {
      const dirPath = path.join(claudeDir, projectDir.name);
      let paths = [];
      try {
        paths = fs
          .readdirSync(dirPath, { withFileTypes: true })
          .filter((f) => f.isFile() && f.name.toLowerCase().endsWith('.jsonl'))
          .map((f) => path.join(dirPath, f.name));
      } catch {
        continue;
      }
      for (const file of paths) {
        let stat;
        try {
          stat = fs.statSync(file);
        } catch {
          continue;
        }
        files.push({ path: file, agent: 'claude-code', mtime: stat.mtime, size: stat.size });
      }
    }
  }

  const codexDir = options.codexDir || codexSessionsDir();
  if (fs.existsSync(codexDir)) {
    for (const file of walkJsonl(codexDir)) {
      let stat;
      try {
        stat = fs.statSync(file);
      } catch {
        continue;
      }
      files.push({ path: file, agent: 'codex', mtime: stat.mtime, size: stat.size });
    }
  }

  // Aider keeps its chat history inside each repository (".aider.chat.history.md"), so
  // discovery only looks at directories the caller explicitly asks about.
  const seenAider = new Set();
  for (const dir of options.aiderDirs || []) {
    if (!dir) continue;
    const file = path.join(dir, AIDER_HISTORY_FILE);
    if (seenAider.has(file)) continue;
    seenAider.add(file);
    let stat;
    try {
      stat = fs.statSync(file);
    } catch {
      continue;
    }
    if (!stat.isFile()) continue;
    files.push({ path: file, agent: 'aider', mtime: stat.mtime, size: stat.size });
  }

  files.sort((a, b) => b.mtime - a.mtime);
  return files;
}

export { collectSessionFiles };

function sessionWithMeta(file) {
  const meta = quickReadMeta(file.path, file.agent);
  return {
    ...file,
    cwd: meta.cwd,
    sessionId: meta.sessionId,
    branch: meta.branch,
    model: meta.model,
  };
}

/**
 * List recent sessions from both Claude Code and Codex local stores.
 * Only file stats are read for every session; transcript headers are read lazily for the
 * sessions that are actually returned, so listing stays fast with thousands of sessions.
 */
export function listSessions(options = {}) {
  const limit = options.limit ?? 15;
  return collectSessionFiles(options).slice(0, limit).map(sessionWithMeta);
}

function pathRelated(a, b) {
  if (!a || !b) return false;
  const left = pathAliases(a).map(normalizePathForCompare).filter(Boolean);
  const right = pathAliases(b).map(normalizePathForCompare).filter(Boolean);
  return left.some((na) =>
    right.some((nb) => na === nb || na.startsWith(nb + '/') || nb.startsWith(na + '/')),
  );
}

/**
 * Find the most recent session associated with `cwd` (or an ancestor/descendant directory).
 */
export function findLatestSessionForCwd(cwd, options = {}) {
  const target = path.resolve(cwd);
  const aliases = pathAliases(target);
  const files = collectSessionFiles({
    ...options,
    aiderDirs: [...(options.aiderDirs || []), target, ...aliases],
  });

  // Claude Code project directory names are an exact encoding of the cwd; use them as a fallback
  // for transcripts that do not include a cwd field in their first lines.
  const encodedTargets = new Set();
  for (const alias of pathAliases(target)) {
    let cursor = alias;
    for (let i = 0; i < 40; i += 1) {
      encodedTargets.add(encodeClaudeProjectDir(cursor).toLowerCase());
      const parent = path.dirname(cursor);
      if (parent === cursor) break;
      cursor = parent;
    }
  }

  // Files are sorted newest first; headers are read lazily and the first matching cwd wins.
  let fallback = null;
  for (const file of files) {
    const session = sessionWithMeta(file);
    if (session.cwd && pathRelated(session.cwd, target)) return session;
    if (
      !fallback &&
      file.agent === 'claude-code' &&
      encodedTargets.has(path.basename(path.dirname(file.path)).toLowerCase())
    ) {
      fallback = session;
    }
  }
  return fallback;
}

export function safeTitle(session) {
  if (session.title) return sanitizeText(session.title);
  const firstPrompt = session.userPrompts?.[0]?.text || '';
  if (firstPrompt) {
    const line = sanitizeText(firstPrompt).split('\n').find((l) => l.trim());
    return line ? line.trim().slice(0, 120) : '';
  }
  return '';
}
