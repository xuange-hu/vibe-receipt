import fs from 'node:fs';
import path from 'node:path';
import { sanitizeText } from '../util.js';
import { forEachLineSync } from './stream.js';

const AIDER_HISTORY_FILE = '.aider.chat.history.md';
const HEADER_RE = /^#\s*aider chat started at\s+(\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2})/i;
const TOKENS_FOOTER_RE = /^>\s*Tokens:\s/i;
const SHELL_LANGS = new Set(['bash', 'sh', 'shell', 'zsh', 'console']);
const DIFF_LANGS = new Set(['diff', 'patch']);
const FILE_EXT_RE =
  /^[\w./\\-]+\.(?:js|jsx|ts|tsx|mjs|cjs|json|md|py|rb|go|rs|java|kt|swift|c|h|cc|cpp|hpp|cs|css|scss|html|vue|svelte|yml|yaml|toml|sh|bash|ps1|sql|xml|txt|ini|cfg|conf|env)$/i;

export function isAiderHistoryFile(filePath) {
  return path.basename(String(filePath || '')).toLowerCase() === AIDER_HISTORY_FILE;
}

export function aiderSessionId(filePath) {
  if (isAiderHistoryFile(filePath)) {
    return `aider-${path.basename(path.dirname(filePath))}`;
  }
  return `aider-${path.basename(String(filePath || '')).replace(/\.(?:md|markdown)$/i, '')}`;
}

export function aiderCwd(filePath) {
  return isAiderHistoryFile(filePath) ? path.dirname(filePath) : '';
}

function parseHeaderDate(value) {
  if (!value) return null;
  const normalized = String(value).replace(' ', 'T');
  const d = new Date(normalized);
  return Number.isNaN(d.getTime()) ? null : d;
}

function fenceLang(line) {
  const m = /^\s*```+\s*([A-Za-z0-9_+-]*)\s*$/.exec(line);
  if (!m) return null;
  return { lang: (m[1] || '').toLowerCase(), isFence: true };
}

function cleanDiffPath(raw) {
  let p = String(raw || '').trim();
  const tab = p.indexOf('\t');
  if (tab !== -1) p = p.slice(0, tab);
  p = p.trim().replace(/^"(.*)"$/, '$1');
  if (!p || p === '/dev/null') return '';
  p = p.replace(/^[ab]\//, '');
  return p;
}

/** Extract file mutations and proposed shell commands from a fenced block. */
function extractBlocks(codeBlocks, blockTs, toolCalls, startIndex) {
  let index = startIndex;
  for (const block of codeBlocks) {
    if (DIFF_LANGS.has(block.lang)) {
      const lines = block.lines;
      for (let i = 0; i < lines.length; i += 1) {
        const plus = /^\+\+\+\s+(.+)$/.exec(lines[i]);
        const minus = /^---\s+(.+)$/.exec(lines[i]);
        let rawPath = '';
        let action = 'edit';
        if (plus) {
          rawPath = cleanDiffPath(plus[1]);
          if (!rawPath) {
            // "+++ /dev/null" marks a deleted file; take the path from the matching "---" line.
            for (let j = i - 1; j >= 0 && j >= i - 3; j -= 1) {
              const prev = /^---\s+(.+)$/.exec(lines[j]);
              if (prev) {
                rawPath = cleanDiffPath(prev[1]);
                action = 'delete';
                break;
              }
            }
          }
        } else if (minus) {
          // "--- a/path" is followed by "+++ b/path"; the "+++" line creates the mutation.
          continue;
        }
        if (!rawPath) continue;
        index += 1;
        toolCalls.push({
          id: `aider-diff-${index}`,
          ts: blockTs,
          name: 'aider-diff',
          kind: 'edit',
          input: { file_path: rawPath, action },
          description: '',
          result: { ts: blockTs, output: 'Applied from Aider chat history (diff block).', isError: false },
        });
      }
      continue;
    }
    if (SHELL_LANGS.has(block.lang)) {
      const command = block.lines.join('\n').trim();
      if (!command) continue;
      index += 1;
      toolCalls.push({
        id: `aider-shell-${index}`,
        ts: blockTs,
        name: 'aider-shell',
        kind: 'bash',
        input: { command: sanitizeText(command) },
        description: '',
        // Aider's Markdown history records the suggested command, not its exit status.
        result: null,
      });
      continue;
    }
    // Aider "whole file" edit format: the first line of the code block is the target path.
    if (block.lines.length >= 2 && FILE_EXT_RE.test(block.lines[0].trim())) {
      const candidate = block.lines[0].trim();
      if (!/\s/.test(candidate)) {
        index += 1;
        toolCalls.push({
          id: `aider-file-${index}`,
          ts: blockTs,
          name: 'aider-edit',
          kind: 'edit',
          input: { file_path: candidate, action: 'edit' },
          description: '',
          result: { ts: blockTs, output: 'Applied from Aider chat history (whole-file block).', isError: false },
        });
      }
    }
  }
  return index;
}

/**
 * Parse an Aider Markdown chat history (`.aider.chat.history.md` in the repository root).
 *
 * The Markdown history only records the session start time and the conversation text:
 * user turns start with "> ", assistant turns start with "#### ", and code fences hold
 * proposed diffs, whole-file edits and shell commands. Per-event timestamps are therefore
 * reconstructed in message order (one second apart from the header time) and shell results
 * are unknown because the history does not store exit codes.
 */
export function parseAiderSession(filePath, options = {}) {
  const warnings = [];
  const session = {
    agent: 'aider',
    sessionId: aiderSessionId(filePath),
    title: '',
    cwd: aiderCwd(filePath),
    gitBranch: '',
    model: '',
    version: '',
    startedAt: null,
    endedAt: null,
    sourcePath: filePath,
    userPrompts: [],
    assistantTexts: [],
    toolCalls: [],
    usage: {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      costUsd: null,
    },
    rawEventCount: 0,
    parseWarnings: warnings,
  };

  let headerTs = null;
  let current = null; // { role: 'user' | 'assistant', lines: [], index: number }
  const blocks = [];

  const flush = () => {
    if (!current) return;
    const text = current.lines.join('\n').trim();
    if (text) blocks.push({ role: current.role, text, index: current.index });
    current = null;
  };

  const handleLine = (line) => {
    if (!session.startedAt) {
      const header = HEADER_RE.exec(line);
      if (header) {
        headerTs = parseHeaderDate(header[1]);
        if (headerTs) {
          session.startedAt = headerTs;
          session.endedAt = headerTs;
        }
        return;
      }
    }
    if (!current) {
      if (!line.trim()) return;
      if (TOKENS_FOOTER_RE.test(line)) return;
      if (line.startsWith('> ')) {
        current = { role: 'user', lines: [line.slice(2)], index: blocks.length };
        return;
      }
      if (/^####(?:\s|$)/.test(line)) {
        current = { role: 'assistant', lines: [line.replace(/^####\s?/, '')], index: blocks.length };
        return;
      }
      // Preamble before the first turn (blank lines, banners) is ignored.
      return;
    }
    if (line.startsWith('> ') && !/^>\s*Tokens:\s/i.test(line) && !insideFence(current.lines)) {
      flush();
      current = { role: 'user', lines: [line.slice(2)], index: blocks.length };
      return;
    }
    if (/^####(?:\s|$)/.test(line) && !insideFence(current.lines)) {
      flush();
      current = { role: 'assistant', lines: [line.replace(/^####\s?/, '')], index: blocks.length };
      return;
    }
    if (/^>\s*Tokens:\s/i.test(line) && !insideFence(current.lines)) {
      flush();
      return;
    }
    current.lines.push(line);
  };

  forEachLineSync(filePath, handleLine, {
    chunkSize: options.chunkSize,
    maxLineBytes: options.maxLineBytes,
    onOversized: (line) => warnings.push(`line ${line}: skipped oversized line`),
  });
  flush();

  if (!session.startedAt) {
    try {
      const stat = fs.statSync(filePath);
      session.startedAt = stat.birthtime || stat.mtime;
    } catch {
      // ignore
    }
  }
  if (!session.startedAt) session.startedAt = new Date(0);

  let toolIndex = 0;
  for (const block of blocks) {
    session.rawEventCount += 1;
    const ts = new Date(session.startedAt.getTime() + block.index * 1000);
    if (block.role === 'user') {
      session.userPrompts.push({ ts, text: sanitizeText(block.text) });
      if (!session.title) {
        const firstLine = sanitizeText(block.text).split('\n').find((l) => l.trim());
        if (firstLine) session.title = firstLine.trim().slice(0, 120);
      }
    } else {
      session.assistantTexts.push({ ts, text: sanitizeText(block.text) });
      const codeBlocks = extractFences(block.text);
      if (codeBlocks.length) {
        toolIndex = extractBlocks(codeBlocks, ts, session.toolCalls, toolIndex);
      }
    }
  }

  try {
    const stat = fs.statSync(filePath);
    if (stat.mtime && stat.mtime > session.startedAt) session.endedAt = stat.mtime;
  } catch {
    // ignore
  }
  if (!session.endedAt) session.endedAt = session.startedAt;
  session.durationMs = Math.max(0, session.endedAt - session.startedAt);

  if (!session.userPrompts.length && !session.assistantTexts.length) {
    warnings.push('no recognizable conversation events found');
  }
  return session;
}

function insideFence(lines) {
  let open = false;
  for (const line of lines) {
    if (/^\s*```/.test(line)) open = !open;
  }
  return open;
}

function extractFences(text) {
  const lines = String(text).split('\n');
  const blocks = [];
  let lang = null;
  let buffer = null;
  for (const line of lines) {
    const fence = fenceLang(line);
    if (fence && buffer === null) {
      lang = fence.lang;
      buffer = [];
      continue;
    }
    if (buffer !== null && /^\s*```+\s*$/.test(line)) {
      blocks.push({ lang: lang || '', lines: buffer });
      buffer = null;
      lang = null;
      continue;
    }
    if (buffer !== null) buffer.push(line);
  }
  if (buffer !== null) blocks.push({ lang: lang || '', lines: buffer });
  return blocks;
}
