import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  detectFormat,
  encodeClaudeProjectDir,
  findLatestSessionForCwd,
  listSessions,
  parseClaudeSession,
  parseCodexSession,
  parseSessionFile,
  pathAliases,
} from '../src/parse/index.js';
import { fixturePath, tmpDir } from './helpers.js';

test('parses the demo Claude Code session', () => {
  const session = parseSessionFile(fixturePath('claude'));
  assert.equal(session.agent, 'claude-code');
  assert.equal(session.sessionId, '7f3c1a2b-9d4e-4c6a-b1f0-2a8c5e6d9b10');
  assert.equal(session.cwd, '/home/demo/acme-api');
  assert.equal(session.gitBranch, 'fix/cart-rounding');
  assert.equal(session.model, 'claude-sonnet-4-5-20250929');
  assert.equal(session.userPrompts.length, 2);
  assert.equal(session.assistantTexts.length, 5);
  assert.equal(session.toolCalls.length, 6);
  assert.deepEqual(
    session.toolCalls.map((c) => c.kind),
    ['read', 'read', 'edit', 'write', 'bash', 'bash'],
  );

  const edit = session.toolCalls.find((c) => c.id === 'toolu_edit_1');
  assert.equal(edit.input.file_path, '/home/demo/acme-api/src/cart.js');
  assert.equal(edit.result.isError, false);

  const gitPush = session.toolCalls.find((c) => c.id === 'toolu_bash_2');
  assert.match(gitPush.input.command, /git push origin fix\/cart-rounding/);
  assert.match(gitPush.result.output, /9c1e2f4/);

  assert.equal(session.usage.inputTokens, 18250);
  assert.equal(session.usage.outputTokens, 852);
  assert.equal(session.usage.cacheReadTokens, 15100);
  assert.equal(session.usage.costUsd, 0.1842);
  assert.equal(session.durationMs, 75000);
  assert.equal(session.parseWarnings.length, 0);
});

test('parses the demo Codex session including patches and outputs', () => {
  const session = parseSessionFile(fixturePath('codex'));
  assert.equal(session.agent, 'codex');
  assert.equal(session.sessionId, '3d0c8b1e-5f42-4a7d-9c11-8e6b2f4a7d90');
  assert.equal(session.cwd, '/home/demo/acme-api');
  assert.equal(session.gitBranch, 'feat/coupon-helper');
  assert.equal(session.model, 'gpt-5.2-codex');
  assert.equal(session.userPrompts.length, 1);
  assert.equal(session.assistantTexts.length, 2);
  assert.equal(session.toolCalls.length, 4);
  assert.deepEqual(
    session.toolCalls.map((c) => c.kind),
    ['bash', 'todo', 'edit', 'bash'],
  );

  const patchCall = session.toolCalls.find((c) => c.name === 'apply_patch');
  assert.ok(patchCall.input.patch.includes('*** Add File: src/coupon.js'));
  assert.ok(patchCall.input.patch.includes('*** Add File: test/coupon.test.js'));

  const testCall = session.toolCalls.find((c) => c.id === 'call_4');
  assert.equal(testCall.input.command, 'bash -lc npm test');
  assert.match(testCall.result.output, /pass 5/);

  assert.equal(session.usage.inputTokens, 8120);
  assert.equal(session.usage.outputTokens, 540);
  assert.equal(session.usage.cacheReadTokens, 4096);
  assert.equal(session.durationMs, 40000);
});

test('detectFormat recognizes both formats and rejects unknown files', () => {
  assert.equal(detectFormat(fixturePath('claude')), 'claude-code');
  assert.equal(detectFormat(fixturePath('codex')), 'codex');

  const dir = tmpDir();
  const unknown = path.join(dir, 'unknown.jsonl');
  fs.writeFileSync(unknown, '{"hello":"world"}\n');
  assert.equal(detectFormat(unknown), null);
  assert.throws(() => parseSessionFile(unknown), /Unrecognized session format/);
  assert.throws(() => parseSessionFile(path.join(dir, 'missing.jsonl')), /not found/);
});

test('skips malformed JSON lines and reports a warning', () => {
  const dir = tmpDir();
  const file = path.join(dir, 'broken.jsonl');
  fs.writeFileSync(
    file,
    [
      '{"type":"user","sessionId":"s1","timestamp":"2026-12-23T10:00:00Z","message":{"role":"user","content":"hello"}}',
      '{not valid json',
      '{"type":"assistant","sessionId":"s1","timestamp":"2026-12-23T10:00:05Z","message":{"id":"m1","role":"assistant","content":[{"type":"text","text":"hi"}]}}',
    ].join('\n'),
  );
  const session = parseClaudeSession(file);
  assert.equal(session.userPrompts.length, 1);
  assert.equal(session.assistantTexts.length, 1);
  assert.equal(session.parseWarnings.length, 1);
  assert.match(session.parseWarnings[0], /line 2: skipped malformed JSON/);
});

test('deduplicates repeated message ids while keeping all content blocks', () => {
  const dir = tmpDir();
  const file = path.join(dir, 'dup.jsonl');
  const assistant = {
    type: 'assistant',
    sessionId: 's2',
    timestamp: '2026-12-23T10:00:05Z',
    message: {
      id: 'msg_dup',
      role: 'assistant',
      model: 'claude-sonnet-4-5',
      content: [{ type: 'text', text: 'hello there' }],
      usage: { input_tokens: 100, output_tokens: 20 },
    },
  };
  const assistantAgain = JSON.parse(JSON.stringify(assistant));
  assistantAgain.message.content = [
    { type: 'text', text: 'second block' },
    { type: 'tool_use', id: 'toolu_x', name: 'Bash', input: { command: 'git status' } },
  ];
  assistantAgain.message.usage = { input_tokens: 999, output_tokens: 999 };
  fs.writeFileSync(file, [JSON.stringify(assistant), JSON.stringify(assistantAgain)].join('\n'));
  const session = parseClaudeSession(file);
  assert.equal(session.assistantTexts.length, 2);
  assert.equal(session.toolCalls.length, 1);
  assert.equal(session.usage.inputTokens, 100);
  assert.equal(session.usage.outputTokens, 20);
});

test('lists sessions from both stores and finds the latest for a directory', () => {
  const root = tmpDir();
  const claudeDir = path.join(root, 'claude-projects');
  const codexDir = path.join(root, 'codex-sessions');
  const projectDir = path.join(root, 'my-app');
  fs.mkdirSync(projectDir, { recursive: true });
  const encoded = encodeClaudeProjectDir(projectDir);
  const claudeProject = path.join(claudeDir, encoded);
  fs.mkdirSync(claudeProject, { recursive: true });
  fs.copyFileSync(fixturePath('claude'), path.join(claudeProject, 'session-a.jsonl'));
  const codexSub = path.join(codexDir, '2026', '12', '23');
  fs.mkdirSync(codexSub, { recursive: true });
  fs.copyFileSync(fixturePath('codex'), path.join(codexSub, 'rollout-x.jsonl'));

  const sessions = listSessions({ claudeDir, codexDir, limit: 10 });
  assert.equal(sessions.length, 2);
  assert.deepEqual(sessions.map((s) => s.agent).sort(), ['claude-code', 'codex']);
  for (const s of sessions) {
    assert.equal(s.cwd, '/home/demo/acme-api');
    assert.ok(s.sessionId);
  }

  const found = findLatestSessionForCwd(projectDir, { claudeDir, codexDir });
  assert.ok(found);
  assert.equal(found.agent, 'claude-code');
  assert.match(found.path, /session-a\.jsonl$/);

  const emptyDir = path.join(root, 'nowhere');
  fs.mkdirSync(emptyDir, { recursive: true });
  assert.equal(findLatestSessionForCwd(emptyDir, { claudeDir, codexDir }), null);
});

test('encodeClaudeProjectDir matches the observed Claude Code layout', () => {
  assert.equal(encodeClaudeProjectDir('C:\\Users\\juji9\\Desktop\\codex-1'), 'C--Users-juji9-Desktop-codex-1');
  assert.equal(encodeClaudeProjectDir('/home/me/temp-20261120-02'), '-home-me-temp-20261120-02');
});

test(
  'pathAliases bridges macOS /private symlink paths',
  { skip: process.platform === 'win32' },
  () => {
    const fromPrivate = pathAliases('/private/var/folders/ab/T/demo/app');
    assert.ok(fromPrivate.includes('/private/var/folders/ab/T/demo/app'));
    assert.ok(fromPrivate.includes('/var/folders/ab/T/demo/app'));

    const fromPlain = pathAliases('/var/folders/ab/T/demo/app');
    assert.ok(fromPlain.includes('/private/var/folders/ab/T/demo/app'));
  },
);

test('codex parser tolerates encrypted tool calls and marks them', () => {
  const dir = tmpDir();
  const file = path.join(dir, 'encrypted.jsonl');
  fs.writeFileSync(
    file,
    [
      JSON.stringify({
        timestamp: '2026-12-23T11:00:00Z',
        type: 'session_meta',
        payload: { id: 'enc-1', cwd: '/home/demo/app' },
      }),
      JSON.stringify({
        timestamp: '2026-12-23T11:00:01Z',
        type: 'response_item',
        payload: {
          type: 'custom_tool_call',
          name: 'apply_patch',
          encrypted_content: 'gAAAA_encrypted_blob',
          call_id: 'call_enc',
        },
      }),
      JSON.stringify({
        timestamp: '2026-12-23T11:00:02Z',
        type: 'response_item',
        payload: { type: 'custom_tool_call_output', call_id: 'call_enc', output: 'Script completed' },
      }),
    ].join('\n'),
  );
  const session = parseCodexSession(file);
  assert.equal(session.toolCalls.length, 1);
  assert.equal(session.toolCalls[0].encrypted, true);
  assert.equal(session.toolCalls[0].kind, 'edit');
});
