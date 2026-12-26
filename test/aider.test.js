import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { analyzeSession } from '../src/analyze.js';
import {
  detectFormat,
  findLatestSessionForCwd,
  listSessions,
  parseAiderSession,
  parseSessionFile,
} from '../src/parse/index.js';
import { tmpDir } from './helpers.js';

const BIN = fileURLToPath(new URL('../bin/vibe-receipt.js', import.meta.url));

const HISTORY = [
  '# aider chat started at 2026-12-27 09:30:00',
  '',
  '> Add a greeting helper in src/greet.js and run the tests',
  '',
  "#### I'll add the helper.",
  '',
  '```diff',
  '--- a/src/greet.js',
  '+++ b/src/greet.js',
  '@@ -1,2 +1,4 @@',
  '+export function greet(name) {',
  '+  return `hi ${name}`;',
  '+}',
  '```',
  '',
  '#### All tests pass now.',
  '',
  '```bash',
  'npm test',
  '```',
  '',
  '> Tokens: 1.2k sent, 300 received. Cost: $0.01 message, $0.02 session.',
  '',
].join('\n');

function makeAiderRepo(history = HISTORY) {
  const dir = tmpDir('vibe-receipt-aider-');
  const file = path.join(dir, '.aider.chat.history.md');
  fs.writeFileSync(file, history, 'utf8');
  return { dir, file };
}

function runCli(args, cwd, extraEnv = {}) {
  const env = {
    ...process.env,
    NO_COLOR: '1',
    VIBE_RECEIPT_CLAUDE_DIR: path.join(cwd, '.no-claude'),
    VIBE_RECEIPT_CODEX_DIR: path.join(cwd, '.no-codex'),
    ...extraEnv,
  };
  return spawnSync(process.execPath, [BIN, ...args], {
    cwd,
    env,
    encoding: 'utf8',
    timeout: 30000,
    windowsHide: true,
  });
}

test('Aider Markdown history is detected and parsed into prompts, replies and tool calls', () => {
  const { dir, file } = makeAiderRepo();
  assert.equal(detectFormat(file), 'aider');

  const session = parseSessionFile(file);
  assert.equal(session.agent, 'aider');
  assert.equal(session.cwd, dir);
  assert.equal(session.sessionId, `aider-${path.basename(dir)}`);
  assert.equal(session.title, 'Add a greeting helper in src/greet.js and run the tests');
  assert.equal(session.userPrompts.length, 1);
  assert.equal(session.assistantTexts.length, 2);
  assert.ok(session.assistantTexts[1].text.includes('All tests pass now.'));

  const edits = session.toolCalls.filter((c) => c.kind === 'edit');
  const shells = session.toolCalls.filter((c) => c.kind === 'bash');
  assert.equal(edits.length, 1);
  assert.equal(edits[0].input.file_path, 'src/greet.js');
  assert.equal(shells.length, 1);
  assert.equal(shells[0].input.command, 'npm test');
  assert.equal(shells[0].result, null);

  // Only the header carries a timestamp; events follow in message order one second apart.
  assert.equal(session.startedAt.getTime(), new Date('2026-12-27T09:30:00').getTime());
  assert.ok(session.assistantTexts[0].ts.getTime() < session.assistantTexts[1].ts.getTime());
  assert.deepEqual(session.parseWarnings, []);

  const receipt = analyzeSession(session, { repoState: null, toolVersion: 'test' });
  assert.equal(receipt.session.agent, 'aider');
  // The history stores the proposed command but not its exit status, so the claim stays unconfirmed.
  assert.equal(receipt.verdict.status, 'review');
  assert.ok(receipt.flags.some((f) => f.id === 'tests-claimed-unconfirmed'));
  const testClaim = receipt.claims.find((c) => c.type === 'test');
  assert.equal(testClaim.status, 'unverified');
  assert.equal(receipt.files[0].path, 'src/greet.js');
});

test('Aider history: deletions, whole-file edits, fences and empty files are handled', () => {
  const dir = tmpDir('vibe-receipt-aider-');
  const file = path.join(dir, '.aider.chat.history.md');
  fs.writeFileSync(
    file,
    [
      '# aider chat started at 2026-12-27 11:00:00',
      '',
      '> Clean up the old module',
      '',
      '#### Removing the module and rewriting app.js',
      '',
      '```diff',
      '--- a/src/old.js',
      '+++ /dev/null',
      '@@ -1 +0,0 @@',
      '-export const old = true;',
      '```',
      '',
      '```js',
      'src/app.js',
      'export const app = 1;',
      '```',
      '',
      '#### A code fence may quote a prompt:',
      '',
      '```text',
      '> not a user prompt',
      '#### not an assistant turn',
      '```',
      '',
    ].join('\n'),
    'utf8',
  );

  const session = parseAiderSession(file);
  assert.equal(session.userPrompts.length, 1);
  assert.equal(session.assistantTexts.length, 2);
  assert.ok(session.assistantTexts[1].text.includes('> not a user prompt'));
  const edits = session.toolCalls.filter((c) => c.kind === 'edit').map((c) => c.input);
  assert.deepEqual(
    edits.map((e) => [e.file_path, e.action]),
    [
      ['src/old.js', 'delete'],
      ['src/app.js', 'edit'],
    ],
  );

  const empty = path.join(tmpDir('vibe-receipt-aider-empty-'), '.aider.chat.history.md');
  fs.writeFileSync(empty, '# aider chat started at 2026-12-27 12:00:00\n\n', 'utf8');
  const parsedEmpty = parseAiderSession(empty);
  assert.equal(parsedEmpty.userPrompts.length, 0);
  assert.ok(parsedEmpty.parseWarnings.some((w) => w.includes('no recognizable conversation events')));
});

test('Aider history in the working directory is auto-discovered by CLI, --list and findLatestSessionForCwd', () => {
  const { dir, file } = makeAiderRepo();
  // Make sure the Aider history is newer than any other candidate.
  const future = new Date(Date.now() + 60000);
  fs.utimesSync(file, future, future);

  const found = findLatestSessionForCwd(dir);
  assert.ok(found);
  assert.equal(found.agent, 'aider');
  assert.equal(found.path, file);

  const listed = listSessions({ limit: 10, aiderDirs: [dir] });
  assert.ok(listed.some((s) => s.agent === 'aider' && s.sessionId === `aider-${path.basename(dir)}`));

  const res = runCli([], dir);
  assert.equal(res.status, 0, res.stderr);
  assert.ok(res.stdout.includes('VIBE RECEIPT'));
  assert.ok(res.stdout.includes('aider'));
  assert.ok(res.stdout.includes('REVIEW'));

  const list = runCli(['--list'], dir);
  assert.equal(list.status, 0, list.stderr);
  assert.ok(list.stdout.includes('aider'));
});
