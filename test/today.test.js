import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseDateArg } from '../src/today.js';
import { fixturePath, tmpDir } from './helpers.js';

const BIN = fileURLToPath(new URL('../bin/vibe-receipt.js', import.meta.url));

function runCli(args, options = {}) {
  const cwd = options.cwd || process.cwd();
  const env = {
    ...process.env,
    NO_COLOR: '1',
    VIBE_RECEIPT_CLAUDE_DIR: options.claudeDir || path.join(cwd, '.no-claude'),
    VIBE_RECEIPT_CODEX_DIR: options.codexDir || path.join(cwd, '.no-codex'),
    ...(options.env || {}),
  };
  return spawnSync(process.execPath, [BIN, ...args], {
    cwd,
    env,
    encoding: 'utf8',
    timeout: 30000,
    windowsHide: true,
  });
}

function localNoon(year, month, day) {
  return new Date(year, month - 1, day, 12, 0, 0);
}

function makeStoreWithTodaySessions() {
  const root = tmpDir('vibe-receipt-today-');
  const claudeDir = path.join(root, 'claude');
  const codexDir = path.join(root, 'codex');
  const projectDir = path.join(claudeDir, '-home-demo-acme-api');
  fs.mkdirSync(projectDir, { recursive: true });
  const claudeFile = path.join(projectDir, 'today-claude-session.jsonl');
  fs.copyFileSync(fixturePath('claude'), claudeFile);
  const codexSub = path.join(codexDir, '2026', '12', '27');
  fs.mkdirSync(codexSub, { recursive: true });
  const codexFile = path.join(codexSub, 'rollout-today-codex.jsonl');
  fs.copyFileSync(fixturePath('codex'), codexFile);
  const today = localNoon(2026, 12, 27);
  fs.utimesSync(claudeFile, today, today);
  fs.utimesSync(codexFile, today, today);
  // An older session on another day must be excluded.
  const oldFile = path.join(projectDir, 'yesterday-claude-session.jsonl');
  fs.copyFileSync(fixturePath('claude'), oldFile);
  const yesterday = localNoon(2026, 12, 26);
  fs.utimesSync(oldFile, yesterday, yesterday);
  return { root, claudeDir, codexDir };
}

test('parseDateArg validates real calendar dates', () => {
  assert.ok(parseDateArg('2026-12-27') instanceof Date);
  assert.equal(parseDateArg('2026-02-30'), null);
  assert.equal(parseDateArg('2026-13-01'), null);
  assert.equal(parseDateArg('27-12-2026'), null);
  assert.equal(parseDateArg(''), null);
});

test('today summarizes only sessions updated on the requested local date', () => {
  const { root, claudeDir, codexDir } = makeStoreWithTodaySessions();

  const json = runCli(['today', '--date', '2026-12-27', '--format', 'json'], { cwd: root, claudeDir, codexDir });
  assert.equal(json.status, 0, json.stderr);
  const report = JSON.parse(json.stdout);
  assert.equal(report.schema, 'vibe-receipt/today/v1');
  assert.equal(report.date, '2026-12-27');
  assert.equal(report.totals.sessions, 2);
  assert.equal(report.totals.flagged, 1);
  assert.equal(report.totals.verified, 1);
  assert.ok(report.totals.blockers >= 1);
  const agents = report.sessions.map((s) => s.agent).sort();
  assert.deepEqual(agents, ['claude-code', 'codex']);
  const flagged = report.sessions.find((s) => s.verdict === 'flagged');
  assert.ok(flagged.blockers.some((b) => b.severity === 'high'));
  assert.ok(flagged.blockers.every((b) => b.severity === 'high' || b.severity === 'medium'));

  const text = runCli(['today', '--date=2026-12-27'], { cwd: root, claudeDir, codexDir });
  assert.equal(text.status, 0, text.stderr);
  assert.ok(text.stdout.includes('DAILY RECEIPT — 2026-12-27'));
  assert.ok(text.stdout.includes('2 sessions · 1 verified · 0 review · 1 flagged'));
  assert.ok(text.stdout.includes('FLAGGED'));
  assert.ok(text.stdout.includes('VERIFIED'));
  assert.ok(text.stdout.includes('! [HIGH]'));
  assert.ok(!text.stdout.includes('\u001b['));

  const md = runCli(['today', '--date', '2026-12-27', '--format', 'md'], { cwd: root, claudeDir, codexDir });
  assert.equal(md.status, 0, md.stderr);
  assert.ok(md.stdout.includes('## Daily receipt — 2026-12-27'));
  assert.ok(md.stdout.includes('| Verdict | Agent | Session | Title | Blockers |'));
  assert.ok(md.stdout.includes('### Blockers'));

  const other = runCli(['today', '--date', '2026-12-26', '--format', 'json'], { cwd: root, claudeDir, codexDir });
  assert.equal(other.status, 0, other.stderr);
  const otherReport = JSON.parse(other.stdout);
  assert.equal(otherReport.totals.sessions, 1);
  assert.equal(otherReport.sessions[0].verdict, 'flagged');
});

test('today handles empty days, --fail-on, --demo and rejects unsupported combinations', () => {
  const root = tmpDir('vibe-receipt-today-empty-');
  const emptyClaude = path.join(root, 'claude-empty');
  const emptyCodex = path.join(root, 'codex-empty');
  fs.mkdirSync(emptyClaude);
  fs.mkdirSync(emptyCodex);

  const empty = runCli(['today', '--date', '2026-12-27', '--fail-on', 'flagged'], {
    cwd: root,
    claudeDir: emptyClaude,
    codexDir: emptyCodex,
  });
  assert.equal(empty.status, 0, empty.stderr);
  assert.ok(empty.stdout.includes('0 sessions'));
  assert.ok(empty.stdout.includes('No Claude Code, Codex or Aider sessions were updated on this date.'));

  const demo = runCli(['today', '--demo', '--format', 'json']);
  assert.equal(demo.status, 0, demo.stderr);
  const demoReport = JSON.parse(demo.stdout);
  assert.equal(demoReport.totals.sessions, 2);
  assert.equal(demoReport.totals.flagged, 1);
  assert.equal(demoReport.totals.verified, 1);
  assert.ok(demoReport.sessions.every((s) => s.title && s.title.length > 0));

  const gated = runCli(['today', '--demo', '--fail-on', 'flagged']);
  assert.equal(gated.status, 2);
  assert.match(gated.stderr, /--fail-on flagged threshold/);

  const badDate = runCli(['today', '--date', '2026-02-30']);
  assert.equal(badDate.status, 1);
  assert.match(badDate.stderr, /Invalid --date/);

  const withSession = runCli(['today', 'fixtures/demo-claude-session.jsonl']);
  assert.equal(withSession.status, 1);
  assert.match(withSession.stderr, /today cannot be combined/);

  const html = runCli(['today', '--demo', '--format', 'html']);
  assert.equal(html.status, 1);
  assert.match(html.stderr, /not html/);

  const dateWithoutToday = runCli(['--date', '2026-12-27']);
  assert.equal(dateWithoutToday.status, 1);
  assert.match(dateWithoutToday.stderr, /only supported with the today subcommand/);
});
