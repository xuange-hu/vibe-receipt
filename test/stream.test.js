import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { forEachLineSync } from '../src/parse/stream.js';
import {
  findLatestSessionForCwd,
  listSessions,
  parseClaudeSession,
  parseSessionFile,
} from '../src/parse/index.js';
import { fixturePath, tmpDir } from './helpers.js';

test('forEachLineSync handles tiny chunks, CRLF, BOM, multi-byte text and a missing final newline', () => {
  const dir = tmpDir();
  const file = path.join(dir, 'lines.txt');
  fs.writeFileSync(file, '\uFEFFalpha\r\n中文行\n\nlast-no-newline', 'utf8');
  const lines = [];
  const stats = forEachLineSync(file, (line, n) => lines.push([n, line]), { chunkSize: 3 });
  assert.deepEqual(lines, [
    [1, 'alpha'],
    [2, '中文行'],
    [3, ''],
    [4, 'last-no-newline'],
  ]);
  assert.equal(stats.lines, 4);
  assert.equal(stats.bytes, fs.statSync(file).size);
});

test('forEachLineSync skips oversized lines and keeps the line numbering', () => {
  const dir = tmpDir();
  const file = path.join(dir, 'big.txt');
  fs.writeFileSync(file, `first\n${'x'.repeat(200)}\nlast\n`);
  const lines = [];
  const oversized = [];
  forEachLineSync(file, (line, n) => lines.push([n, line]), {
    chunkSize: 16,
    maxLineBytes: 64,
    onOversized: (n) => oversized.push(n),
  });
  assert.deepEqual(lines, [
    [1, 'first'],
    [3, 'last'],
  ]);
  assert.deepEqual(oversized, [2]);

  const eofFile = path.join(dir, 'eof.txt');
  fs.writeFileSync(eofFile, `ok\n${'y'.repeat(120)}`);
  const lines2 = [];
  const oversized2 = [];
  forEachLineSync(eofFile, (line, n) => lines2.push([n, line]), {
    chunkSize: 16,
    maxLineBytes: 32,
    onOversized: (n) => oversized2.push(n),
  });
  assert.deepEqual(lines2, [[1, 'ok']]);
  assert.deepEqual(oversized2, [2]);
});

test('parsers produce identical sessions when fed a few bytes at a time', () => {
  for (const which of ['claude', 'codex']) {
    const normal = parseSessionFile(fixturePath(which));
    const tiny = parseSessionFile(fixturePath(which), { chunkSize: 5 });
    assert.deepEqual(tiny, normal, which);
  }
});

test('oversized transcript lines are skipped with a warning instead of aborting the parse', () => {
  const dir = tmpDir();
  const file = path.join(dir, 'oversized.jsonl');
  const user = { type: 'user', sessionId: 's1', timestamp: '2026-12-23T10:00:00Z', message: { role: 'user', content: 'hello' } };
  const giant = {
    type: 'assistant',
    sessionId: 's1',
    timestamp: '2026-12-23T10:00:01Z',
    message: { id: 'm-big', role: 'assistant', content: [{ type: 'text', text: 'z'.repeat(4000) }] },
  };
  const last = {
    type: 'assistant',
    sessionId: 's1',
    timestamp: '2026-12-23T10:00:02Z',
    message: { id: 'm-last', role: 'assistant', content: [{ type: 'text', text: 'done' }] },
  };
  fs.writeFileSync(file, [JSON.stringify(user), JSON.stringify(giant), JSON.stringify(last)].join('\n'));
  const session = parseClaudeSession(file, { chunkSize: 128, maxLineBytes: 500 });
  assert.equal(session.userPrompts.length, 1);
  assert.equal(session.assistantTexts.length, 1);
  assert.equal(session.assistantTexts[0].text, 'done');
  assert.ok(session.parseWarnings.some((w) => /line 2: skipped oversized line/.test(w)));
});

test('listSessions and findLatestSessionForCwd stay correct with many sessions', () => {
  const root = tmpDir();
  const claudeDir = path.join(root, 'claude');
  const codexDir = path.join(root, 'codex');
  fs.mkdirSync(codexDir, { recursive: true });
  const now = Date.now();
  const makeClaude = (dirName, fileName, cwd, mtimeOffsetMs) => {
    const dirPath = path.join(claudeDir, dirName);
    fs.mkdirSync(dirPath, { recursive: true });
    const file = path.join(dirPath, fileName);
    fs.writeFileSync(
      file,
      `${JSON.stringify({
        type: 'user',
        sessionId: `id-${fileName}`,
        cwd,
        timestamp: '2026-12-23T10:00:00Z',
        message: { role: 'user', content: 'hi' },
      })}\n`,
    );
    const when = new Date(now + mtimeOffsetMs);
    fs.utimesSync(file, when, when);
    return file;
  };

  const projectDir = path.join(root, 'target-app');
  const encoded = projectDir.replace(/[:\\/]/g, '-');
  // One older session for the target project, plus many newer sessions for other projects.
  makeClaude(encoded, 'target-session.jsonl', projectDir, -600000);
  for (let i = 0; i < 120; i += 1) {
    const dirName = `-other-${i % 6}`;
    makeClaude(dirName, `s-${i}.jsonl`, `/home/demo/other-${i % 6}`, -i * 1000);
  }

  const listed = listSessions({ claudeDir, codexDir, limit: 5 });
  assert.equal(listed.length, 5);
  for (let i = 0; i < listed.length - 1; i += 1) {
    assert.ok(listed[i].mtime >= listed[i + 1].mtime);
  }
  assert.ok(listed.every((s) => s.sessionId && s.cwd && s.agent === 'claude-code'));
  assert.ok(!listed.some((s) => s.sessionId === 'id-target-session.jsonl'));

  const found = findLatestSessionForCwd(projectDir, { claudeDir, codexDir });
  assert.ok(found);
  assert.equal(found.sessionId, 'id-target-session.jsonl');
  assert.equal(found.cwd, projectDir);
});
