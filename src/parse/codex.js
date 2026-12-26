import fs from 'node:fs';
import { sanitizeText } from '../util.js';
import { forEachLineSync } from './stream.js';

function parseTimestamp(value) {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

function contentToText(content) {
  if (content === null || content === undefined) return '';
  if (typeof content === 'string') return sanitizeText(content);
  if (Array.isArray(content)) {
    return sanitizeText(
      content
        .map((block) => {
          if (typeof block === 'string') return block;
          if (block && typeof block === 'object') {
            if (typeof block.text === 'string') return block.text;
            if (Array.isArray(block.content)) return contentToText(block.content);
          }
          return '';
        })
        .filter(Boolean)
        .join('\n'),
    );
  }
  if (typeof content === 'object' && typeof content.text === 'string') return sanitizeText(content.text);
  return '';
}

function safeJsonParse(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function extractCommand(args) {
  if (typeof args === 'string') return sanitizeText(args);
  if (!args || typeof args !== 'object') return '';
  const candidate = args.command ?? args.cmd ?? args.script ?? args.argv ?? args.input;
  if (Array.isArray(candidate)) {
    return sanitizeText(candidate.map((part) => String(part)).join(' '));
  }
  if (typeof candidate === 'string') return sanitizeText(candidate);
  return '';
}

function extractPatch(args) {
  if (typeof args === 'string') return sanitizeText(args);
  if (args && typeof args === 'object') {
    if (typeof args.input === 'string') return sanitizeText(args.input);
    if (typeof args.patch === 'string') return sanitizeText(args.patch);
  }
  return '';
}

function normalizeToolCall(name, args, payload) {
  const lower = String(name || '').toLowerCase();
  const base = { name: String(name || 'unknown'), kind: 'other', input: {}, description: '' };

  if (lower === 'shell' || lower === 'exec_command' || lower === 'container.exec' || lower === 'local_shell_call' || lower === 'shell_command') {
    const command = extractCommand(args);
    return { ...base, kind: 'bash', input: { command, raw: args && typeof args === 'object' ? args : undefined } };
  }
  if (lower === 'apply_patch' || lower === 'patch' || lower === 'write_patch') {
    const patch = extractPatch(args) || extractPatch(payload.input);
    return { ...base, kind: 'edit', input: { patch } };
  }
  if (lower === 'write_file' || lower === 'create_file') {
    const filePath = args?.file_path || args?.path || '';
    return { ...base, kind: 'write', input: { file_path: String(filePath), content: args?.content ?? '' } };
  }
  if (lower === 'read_file' || lower === 'view_file' || lower === 'view_image') {
    const filePath = args?.file_path || args?.path || '';
    return { ...base, kind: 'read', input: { file_path: String(filePath) } };
  }
  if (lower === 'update_plan' || lower === 'todo_write') {
    return { ...base, kind: 'todo', input: args && typeof args === 'object' ? args : {} };
  }
  if (lower === 'web_search' || lower === 'web.run' || lower === 'web_fetch' || lower === 'fetch') {
    return { ...base, kind: 'fetch', input: args && typeof args === 'object' ? args : {} };
  }
  if (lower.startsWith('mcp__')) {
    return { ...base, kind: 'mcp', input: args && typeof args === 'object' ? args : {} };
  }
  return { ...base, input: args && typeof args === 'object' ? args : { raw: args } };
}

function inferOutputError(text, payload) {
  if (payload && (payload.is_error === true || payload.success === false || payload.error)) return true;
  return /\bProcess exited with code [1-9]\d*\b|\bexit code:? [1-9]\d*\b|\bExit code:? [1-9]\d*\b|^Error:/m.test(text);
}

/**
 * Parse a Codex CLI rollout JSONL (`~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl`).
 * Note: the Codex desktop app may encrypt tool call payloads; when that happens the
 * tool call is still counted but its arguments cannot be inspected.
 * Lines are streamed from disk with a bounded buffer (see `stream.js`).
 */
export function parseCodexSession(filePath, options = {}) {
  const warnings = [];

  const session = {
    agent: 'codex',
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

  const agentMessages = [];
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

    const ts = parseTimestamp(entry.timestamp);
    if (ts) {
      if (!session.startedAt || ts < session.startedAt) session.startedAt = ts;
      if (!session.endedAt || ts > session.endedAt) session.endedAt = ts;
    }

    const payload = entry.payload && typeof entry.payload === 'object' ? entry.payload : {};
    const type = entry.type;

    if (type === 'session_meta') {
      if (payload.id) session.sessionId = String(payload.id);
      if (payload.cwd) session.cwd = String(payload.cwd);
      if (payload.cli_version) session.version = String(payload.cli_version);
      if (payload.git?.branch) session.gitBranch = String(payload.git.branch);
      return;
    }
    if (type === 'turn_context') {
      if (payload.cwd && !session.cwd) session.cwd = String(payload.cwd);
      if (payload.model) session.model = String(payload.model);
      return;
    }
    if (type === 'event_msg') {
      if (payload.type === 'token_count') {
        const totals = payload.info?.total_token_usage || payload.total_token_usage;
        if (totals && typeof totals === 'object') {
          session.usage.inputTokens = Number(totals.input_tokens) || session.usage.inputTokens;
          session.usage.outputTokens = Number(totals.output_tokens) || session.usage.outputTokens;
          session.usage.cacheReadTokens =
            Number(totals.cached_input_tokens) || session.usage.cacheReadTokens;
        }
      } else if (payload.type === 'agent_message' && typeof payload.message === 'string') {
        const text = sanitizeText(payload.message);
        if (text.trim()) agentMessages.push({ ts, text });
      }
      return;
    }
    if (type !== 'response_item') return;

    const ptype = payload.type;

    if (ptype === 'message') {
      const role = payload.role;
      const text = contentToText(payload.content).trim();
      if (!text) return;
      if (role === 'assistant') {
        session.assistantTexts.push({ ts, text });
      } else if (role === 'user') {
        if (/^<(environment_context|user_instructions|permissions|collaboration_mode)/.test(text)) return;
        session.userPrompts.push({ ts, text });
      }
      return;
    }

    if (ptype === 'function_call' || ptype === 'custom_tool_call' || ptype === 'local_shell_call') {
      const id = payload.call_id ? String(payload.call_id) : `call-${lineNo}`;
      if (seenToolIds.has(id)) return;
      seenToolIds.add(id);
      const name = payload.name || (ptype === 'local_shell_call' ? 'shell' : 'unknown');
      let args = payload.arguments ?? payload.input ?? payload.action;
      if (typeof args === 'string') {
        const parsed = safeJsonParse(args);
        args = parsed === null ? args : parsed;
      }
      const normalized = normalizeToolCall(name, args, payload);
      const toolCall = {
        id,
        ts,
        name: normalized.name,
        kind: normalized.kind,
        input: normalized.input,
        description: '',
        result: null,
      };
      if (payload.encrypted_content && !toolCall.input.patch && !toolCall.input.command) {
        toolCall.encrypted = true;
      }
      session.toolCalls.push(toolCall);
      toolById.set(id, toolCall);
      return;
    }

    if (ptype === 'function_call_output' || ptype === 'custom_tool_call_output' || ptype === 'local_shell_call_output') {
      const id = payload.call_id ? String(payload.call_id) : '';
      const toolCall = toolById.get(id);
      const output = contentToText(payload.output);
      if (toolCall) {
        toolCall.result = {
          ts,
          output,
          isError: inferOutputError(output, payload),
        };
      }
    }
  };

  forEachLineSync(filePath, handleLine, {
    chunkSize: options.chunkSize,
    maxLineBytes: options.maxLineBytes,
    onOversized: (line) => warnings.push(`line ${line}: skipped oversized line`),
  });

  if (!session.assistantTexts.length && agentMessages.length) {
    session.assistantTexts = agentMessages;
  }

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
  return session;
}
