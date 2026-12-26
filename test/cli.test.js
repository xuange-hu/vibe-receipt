import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { verifyReceipt } from '../src/analyze.js';
import { encodeClaudeProjectDir } from '../src/parse/index.js';
import { fixturePath, tmpDir } from './helpers.js';

const BIN = fileURLToPath(new URL('../bin/vibe-receipt.js', import.meta.url));

function runCli(args, options = {}) {
  const env = {
    ...process.env,
    NO_COLOR: '1',
    VIBE_RECEIPT_CLAUDE_DIR: options.claudeDir || path.join(options.cwd || process.cwd(), '.no-claude'),
    VIBE_RECEIPT_CODEX_DIR: options.codexDir || path.join(options.cwd || process.cwd(), '.no-codex'),
    ...(options.env || {}),
  };
  return spawnSync(process.execPath, [BIN, ...args], {
    cwd: options.cwd || process.cwd(),
    env,
    encoding: 'utf8',
    timeout: 30000,
    windowsHide: true,
  });
}

test('--version and --help work', () => {
  const version = runCli(['--version']);
  assert.equal(version.status, 0);
  assert.match(version.stdout.trim(), /^vibe-receipt \d+\.\d+\.\d+/);

  const help = runCli(['--help']);
  assert.equal(help.status, 0);
  assert.ok(help.stdout.includes('USAGE'));
  assert.ok(help.stdout.includes('--demo'));
  assert.ok(help.stdout.includes('--verify'));
});

test('--demo codex selects the Codex demo fixture', () => {
  const res = runCli(['--demo', 'codex', '--format', 'json']);
  assert.equal(res.status, 0, res.stderr);
  const receipt = JSON.parse(res.stdout);
  assert.equal(receipt.session.agent, 'codex');
  assert.equal(receipt.verdict.status, 'verified');
  assert.equal(receipt.session.sourcePath, '(bundled demo) demo-codex-session.jsonl');

  const claude = runCli(['--demo=claude', '--format', 'json']);
  assert.equal(claude.status, 0, claude.stderr);
  assert.equal(JSON.parse(claude.stdout).session.agent, 'claude-code');

  const bad = runCli(['--demo=gemini']);
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /claude or codex/);

  const badSpaced = runCli(['--demo', 'gemini']);
  assert.equal(badSpaced.status, 1);
  assert.match(badSpaced.stderr, /Unsupported demo session "gemini"/);
});

test('--demo prints a readable receipt and supports json output', () => {
  const text = runCli(['--demo']);
  assert.equal(text.status, 0, text.stderr);
  assert.ok(text.stdout.includes('VIBE RECEIPT'));
  assert.ok(text.stdout.includes('FLAGGED'));
  assert.ok(text.stdout.includes('Tests claimed passing, but no test command was run'));
  assert.ok(text.stdout.includes('Seal'));
  assert.ok(!text.stdout.includes('\u001b['));

  const json = runCli(['--demo', '--format', 'json']);
  assert.equal(json.status, 0, json.stderr);
  const receipt = JSON.parse(json.stdout);
  assert.equal(receipt.schema, 'vibe-receipt/v1');
  assert.equal(receipt.verdict.status, 'flagged');
  assert.equal(verifyReceipt(receipt).valid, true);
});

test('--demo --format md produces a PR-ready summary', () => {
  const md = runCli(['--demo', '--format', 'md']);
  assert.equal(md.status, 0, md.stderr);
  assert.ok(md.stdout.includes('## Vibe Receipt — FLAGGED'));
  assert.ok(md.stdout.includes('### Flags'));
  assert.ok(md.stdout.includes('Seal: `sha256:'));
});

test('--format html writes a self-contained file (explicit and default paths)', () => {
  const dir = tmpDir();
  const explicit = path.join(dir, 'out', 'receipt.html');
  const res = runCli(['--demo', '--format', 'html', '--out', explicit], { cwd: dir });
  assert.equal(res.status, 0, res.stderr);
  assert.ok(res.stdout.includes('Wrote'));
  const html = fs.readFileSync(explicit, 'utf8');
  assert.ok(html.startsWith('<!doctype html>'));
  assert.ok(html.includes('Content-Security-Policy'));
  assert.ok(html.includes('VIBE RECEIPT'));
  assert.ok(html.includes('FLAGGED'));

  const res2 = runCli(['--demo', '--format', 'html'], { cwd: dir });
  assert.equal(res2.status, 0, res2.stderr);
  const defaultFile = path.join(dir, 'vibe-receipt.html');
  assert.ok(fs.existsSync(defaultFile));
  assert.ok(fs.readFileSync(defaultFile, 'utf8').includes('VIBE RECEIPT'));
});

test('--fail-on controls the exit code', () => {
  const flagged = runCli(['--demo', '--fail-on', 'flagged']);
  assert.equal(flagged.status, 2);
  assert.match(flagged.stderr, /--fail-on flagged threshold/);

  const verified = runCli([fixturePath('codex'), '--no-git', '--fail-on', 'flagged']);
  assert.equal(verified.status, 0, verified.stderr);
  assert.ok(verified.stdout.includes('VERIFIED'));

  const review = runCli(['--demo', '--fail-on', 'review']);
  assert.equal(review.status, 2);
});

test('exported JSON receipts can be verified and tampering is detected', () => {
  const dir = tmpDir();
  const receiptPath = path.join(dir, 'receipt.json');
  const exported = runCli(['--demo', '--format', 'json', '--out', receiptPath]);
  assert.equal(exported.status, 0, exported.stderr);

  const ok = runCli(['--verify', receiptPath]);
  assert.equal(ok.status, 0, ok.stderr);
  assert.ok(ok.stdout.includes('VALID'));

  const receipt = JSON.parse(fs.readFileSync(receiptPath, 'utf8'));
  receipt.verdict.evidenceScore = 99;
  fs.writeFileSync(receiptPath, JSON.stringify(receipt, null, 2));
  const bad = runCli(['--verify', receiptPath]);
  assert.equal(bad.status, 2);
  assert.ok(bad.stderr.includes('INVALID'));
  assert.match(bad.stderr, /does not match/);
});

test('--list shows sessions from both agent stores', () => {
  const root = tmpDir();
  const claudeDir = path.join(root, 'claude');
  const codexDir = path.join(root, 'codex');
  const projectDir = path.join(claudeDir, '-home-demo-acme-api');
  fs.mkdirSync(projectDir, { recursive: true });
  fs.copyFileSync(fixturePath('claude'), path.join(projectDir, '7f3c1a2b-session.jsonl'));
  const codexSub = path.join(codexDir, '2026', '12', '23');
  fs.mkdirSync(codexSub, { recursive: true });
  fs.copyFileSync(fixturePath('codex'), path.join(codexSub, 'rollout-3d0c8b1e.jsonl'));

  const res = runCli(['--list'], { cwd: root, claudeDir, codexDir });
  assert.equal(res.status, 0, res.stderr);
  assert.ok(res.stdout.includes('claude-code'));
  assert.ok(res.stdout.includes('codex'));
  assert.ok(res.stdout.includes('7f3c1a2b'));
  assert.ok(res.stdout.includes('3d0c8b1e'));
  assert.ok(res.stdout.includes('/home/demo/acme-api'));
});

test('auto-discovers the latest session for the current directory', () => {
  const root = tmpDir();
  const projectDir = path.join(root, 'app');
  fs.mkdirSync(projectDir, { recursive: true });
  const claudeDir = path.join(root, 'claude');
  const encodedDir = path.join(claudeDir, encodeClaudeProjectDir(projectDir));
  fs.mkdirSync(encodedDir, { recursive: true });
  fs.copyFileSync(fixturePath('claude'), path.join(encodedDir, 'session-a.jsonl'));
  const codexDir = path.join(root, 'codex-empty');
  fs.mkdirSync(codexDir, { recursive: true });

  const res = runCli([], { cwd: projectDir, claudeDir, codexDir });
  assert.equal(res.status, 0, res.stderr);
  assert.ok(res.stdout.includes('VIBE RECEIPT'));
  assert.ok(res.stdout.includes('7f3c1a2b-9d4e-4c6a-b1f0-2a8c5e6d9b10'));
});

test('prints a helpful error when no session exists and validates arguments', () => {
  const root = tmpDir();
  const emptyClaude = path.join(root, 'claude-empty');
  const emptyCodex = path.join(root, 'codex-empty');
  fs.mkdirSync(emptyClaude);
  fs.mkdirSync(emptyCodex);
  const none = runCli([], { cwd: root, claudeDir: emptyClaude, codexDir: emptyCodex });
  assert.equal(none.status, 1);
  assert.match(none.stderr, /No Claude Code, Codex or Aider session found/);
  assert.match(none.stderr, /vibe-receipt --demo/);

  assert.equal(runCli(['--definitely-not-an-option']).status, 1);
  assert.equal(runCli(['--demo', '--format', 'xml']).status, 1);
  assert.equal(runCli(['fixtures/does-not-exist.jsonl']).status, 1);
  assert.equal(runCli(['--verify', path.join(root, 'missing.json')]).status, 1);
});

test('--no-git skips repository inspection', () => {
  const res = runCli([fixturePath('claude'), '--no-git', '--format', 'json']);
  assert.equal(res.status, 0, res.stderr);
  const receipt = JSON.parse(res.stdout);
  assert.equal(receipt.summary.repo.available, false);
  assert.equal(receipt.summary.repo.reason, 'not inspected');
});
