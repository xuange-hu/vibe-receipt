import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const FIXTURE_CLAUDE = fileURLToPath(new URL('../fixtures/demo-claude-session.jsonl', import.meta.url));
export const FIXTURE_CODEX = fileURLToPath(new URL('./../fixtures/demo-codex-session.jsonl', import.meta.url));

export function fixturePath(which) {
  return which === 'codex' ? FIXTURE_CODEX : FIXTURE_CLAUDE;
}

export function tmpDir(prefix = 'vibe-receipt-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

export function makeSession(overrides = {}) {
  const start = new Date('2026-12-23T10:00:00.000Z');
  const end = new Date('2026-12-23T10:01:00.000Z');
  return {
    agent: 'claude-code',
    sessionId: '11111111-2222-3333-4444-555555555555',
    title: '',
    cwd: '/home/demo/acme-api',
    gitBranch: 'main',
    model: 'claude-sonnet-4-5-20250929',
    version: '2.1.336',
    startedAt: start,
    endedAt: end,
    durationMs: 60000,
    sourcePath: '/tmp/session.jsonl',
    userPrompts: [{ ts: start, text: 'Do the task' }],
    assistantTexts: [],
    toolCalls: [],
    usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: null },
    rawEventCount: 0,
    parseWarnings: [],
    ...overrides,
  };
}

export function at(seconds) {
  return new Date(Date.parse('2026-12-23T10:00:00.000Z') + seconds * 1000);
}

export function bashCall(id, command, status = 'passed', ts = at(10)) {
  return {
    id,
    ts,
    name: 'Bash',
    kind: 'bash',
    input: { command },
    description: '',
    result: {
      ts,
      output: status === 'failed' ? 'FAIL src/thing.test.js\n1 failed' : 'ok',
      isError: status === 'failed',
    },
  };
}

export function editCall(id, filePath, ts = at(20)) {
  return {
    id,
    ts,
    name: 'Edit',
    kind: 'edit',
    input: { file_path: filePath, old_string: 'a', new_string: 'b' },
    description: '',
    result: { ts, output: 'File updated successfully.', isError: false },
  };
}

export function writeCall(id, filePath, ts = at(21)) {
  return {
    id,
    ts,
    name: 'Write',
    kind: 'write',
    input: { file_path: filePath, content: 'x' },
    description: '',
    result: { ts, output: 'File created successfully', isError: false },
  };
}
