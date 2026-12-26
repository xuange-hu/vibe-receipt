import fs from 'node:fs';
import { sanitizeText } from '../util.js';
import { forEachLineSync } from './stream.js';

const TOOL_KINDS = {
  bash: 'bash',
  edit: 'edit',
  multiedit: 'edit',
  notebookedit: 'edit',
  write: 'write',
  read: 'read',
  glob: 'search',
  grep: 'search',
  ls: 'search',
  webfetch: 'fetch',
  websearch: 'fetch',
  task: 'task',
  agent: 'task',
  todowrite: 'todo',
};

export function claudeToolKind(name) {
  const lower = String(name ?? '').toLowerCase();
  if (TOOL_KINDS[lower]) return TOOL_KINDS[lower];
  if (lower.startsWith('mcp__')) return 'mcp';
  return 'other';
}

function blockText(content) {
  if (content === null || content === undefined) return '';
  if (typeof content === 'string') return sanitizeText(content);
  if (Array.isArray(content)) {
    return sanitizeText(
      content
        .map((block) => {
          if (typeof block === 'string') return block;
          if (block && typeof block === 'object') {
            if (typeof block.text === 'string') return block.text;
            if (typeof block.content === 'string') return block.content;
            if (Array.isArray(block.content)) return blockText(block.content);
          }
          return '';
        })
        .filter(Boolean)
        .join('\n'),
    );
  }
  if (typeof content === 'object' && typeof content.text === 'string') {
    return sanitizeText(content.text);
  }
  return '';
}

function parseTimestamp(value) {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

function pushUniqueText(list, entry) {
  if (!entry.text) return;
  const last = list[list.length - 1];
  const lastTs = last && last.ts instanceof Date ? last.ts.getTime() : last && last.ts;
  const nextTs = entry.ts instanceof Date ? entry.ts.getTime() : entry.ts;
  if (last && lastTs === nextTs && last.text === entry.text) return;
  list.push(entry);
}

/**
 * Parse a Claude Code JSONL transcript (`~/.claude/projects/<project>/<session>.jsonl`).
 * The parser is intentionally tolerant: unknown event types and malformed lines are skipped
 * and reported in `parseWarnings` instead of aborting the whole receipt.
 * Lines are streamed from disk with a bounded buffer (see `stream.js`).
 */
export function parseClaudeSession(filePath, options = {}) {
  const warnings = [];

  const session = {
    agent: 'claude-code',
    sessionId: null,
    title: '',
    cwd: '',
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

  const seenMessageIds = new Set();
  const seenTextKeys = new Set();
  const toolById = new Map();
  const seenToolIds = new Set();

  let lineNo = 0;
  const handleLine = (line, currentLine) => {
    lineNo = currentLine;
    if (!line.trim()) return;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      warnings.push(`line ${currentLine}: skipped malformed JSON`);
      return;
    }
    if (!entry || typeof entry !== 'object') return;
    session.rawEventCount += 1;

    const ts = parseTimestamp(entry.timestamp || entry.message?.timestamp || entry.ts);
    if (ts) {
      if (!session.startedAt || ts < session.startedAt) session.startedAt = ts;
      if (!session.endedAt || ts > session.endedAt) session.endedAt = ts;
    }
    if (entry.sessionId && !session.sessionId) session.sessionId = String(entry.sessionId);
    if (entry.cwd && !session.cwd) session.cwd = String(entry.cwd);
    if (entry.gitBranch && !session.gitBranch) session.gitBranch = String(entry.gitBranch);
    if (entry.version && !session.version) session.version = String(entry.version);

    const type = entry.type;

    if (type === 'summary' && entry.summary) {
      session.title = sanitizeText(entry.summary);
      return;
    }
    if (type === 'ai-title' && entry.aiTitle) {
      if (!session.title) session.title = sanitizeText(entry.aiTitle);
      return;
    }
    if (type === 'cost-state') {
      const cost = Number(entry.totalCostUSD);
      if (Number.isFinite(cost)) {
        session.usage.costUsd = session.usage.costUsd === null ? cost : Math.max(session.usage.costUsd, cost);
      }
      if (entry.sessionId && !session.sessionId) session.sessionId = String(entry.sessionId);
      return;
    }
    if (type !== 'user' && type !== 'assistant') return;

    const message = entry.message;
    if (!message || typeof message !== 'object') return;
    const messageId = message.id ? String(message.id) : '';
    const content = message.content;

    if (type === 'assistant') {
      if (message.model) session.model = String(message.model);
      const isNewMessage = !messageId || !seenMessageIds.has(messageId);
      if (messageId) seenMessageIds.add(messageId);

      if (isNewMessage && message.usage && typeof message.usage === 'object') {
        const u = message.usage;
        session.usage.inputTokens += Number(u.input_tokens) || 0;
        session.usage.outputTokens += Number(u.output_tokens) || 0;
        session.usage.cacheReadTokens += Number(u.cache_read_input_tokens) || 0;
        session.usage.cacheWriteTokens += Number(u.cache_creation_input_tokens) || 0;
      }

      const blocks = Array.isArray(content) ? content : [{ type: 'text', text: content }];
      let blockIndex = 0;
      for (const block of blocks) {
        blockIndex += 1;
        if (!block || typeof block !== 'object') continue;
        if (block.type === 'text') {
          const text = sanitizeText(block.text || '');
          if (!text.trim()) continue;
          const key = messageId ? `${messageId}:text:${text}` : `line:${lineNo}:${blockIndex}`;
          if (seenTextKeys.has(key)) continue;
          seenTextKeys.add(key);
          pushUniqueText(session.assistantTexts, { ts, text });
        } else if (block.type === 'tool_use') {
          const id = block.id ? String(block.id) : `tool-${lineNo}-${blockIndex}`;
          if (seenToolIds.has(id)) continue;
          seenToolIds.add(id);
          const name = String(block.name || 'unknown');
          const toolCall = {
            id,
            ts,
            name,
            kind: claudeToolKind(name),
            input: block.input && typeof block.input === 'object' ? block.input : { raw: block.input },
            description: sanitizeText(block.input?.description || ''),
            result: null,
          };
          session.toolCalls.push(toolCall);
          toolById.set(id, toolCall);
        }
      }
      return;
    }

    // type === 'user'
    if (Array.isArray(content)) {
      const userTextParts = [];
      for (const block of content) {
        if (!block || typeof block !== 'object') continue;
        if (block.type === 'tool_result') {
          const toolId = String(block.tool_use_id || '');
          const toolCall = toolById.get(toolId);
          if (toolCall) {
            const text = blockText(block.content) || blockText(entry.toolUseResult);
            toolCall.result = {
              ts,
              output: text,
              isError: block.is_error === true || entry.toolUseResult?.is_error === true,
            };
          }
          continue;
        }
        if (block.type === 'text') userTextParts.push(sanitizeText(block.text || ''));
      }
      const text = userTextParts.join('\n').trim();
      if (text && !entry.isMeta) {
        session.userPrompts.push({ ts, text });
      }
      return;
    }

    if (typeof content === 'string' && content.trim() && !entry.isMeta) {
      session.userPrompts.push({ ts, text: sanitizeText(content) });
    }
  };

  forEachLineSync(filePath, handleLine, {
    chunkSize: options.chunkSize,
    maxLineBytes: options.maxLineBytes,
    onOversized: (line) => warnings.push(`line ${line}: skipped oversized line`),
  });

  finalizeSession(session, filePath, warnings);
  return session;
}

function finalizeSession(session, filePath, warnings) {
  // Fill missing timestamps from file mtime so the receipt never shows "unknown" for everything.
  if (!session.startedAt || !session.endedAt) {
    try {
      const stat = fs.statSync(filePath);
      if (!session.startedAt) session.startedAt = stat.birthtime || stat.mtime;
      if (!session.endedAt) session.endedAt = stat.mtime;
    } catch {
      // ignore
    }
  }
  if (!session.sessionId) {
    session.sessionId = filePath.split(/[\\/]/).pop().replace(/\.jsonl$/i, '');
  }
  session.durationMs =
    session.startedAt && session.endedAt ? Math.max(0, session.endedAt - session.startedAt) : 0;
  if (!session.userPrompts.length && !session.assistantTexts.length && !session.toolCalls.length) {
    warnings.push('no recognizable conversation events found');
  }
}
