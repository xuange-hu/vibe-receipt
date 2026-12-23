import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { inspectRepo } from '../src/git.js';
import { analyzeSession } from '../src/analyze.js';
import { at, bashCall, editCall, makeSession, tmpDir } from './helpers.js';

const gitAvailable = spawnSync('git', ['--version'], { encoding: 'utf8' }).status === 0;

function runGit(cwd, args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function initRepo() {
  const dir = tmpDir('vibe-receipt-git-');
  runGit(dir, ['init', '-q']);
  runGit(dir, ['config', 'user.email', 'tests@example.com']);
  runGit(dir, ['config', 'user.name', 'Vibe Receipt Tests']);
  fs.writeFileSync(path.join(dir, 'a.js'), 'line1\nline2\n');
  runGit(dir, ['add', '.']);
  runGit(dir, ['commit', '-q', '-m', 'init']);
  fs.writeFileSync(path.join(dir, 'a.js'), 'line1\nchanged\n');
  fs.writeFileSync(path.join(dir, 'new.txt'), 'hello\n');
  return dir;
}

test('inspectRepo reports modified and untracked files', { skip: !gitAvailable }, () => {
  const dir = initRepo();
  const repo = inspectRepo(dir);
  assert.equal(repo.available, true);
  assert.ok(repo.root);
  assert.ok(repo.branch && repo.branch !== 'HEAD');
  assert.ok(repo.head.length >= 4);

  const tracked = repo.files.find((f) => f.path === 'a.js');
  assert.ok(tracked);
  assert.equal(tracked.status, 'M');
  assert.equal(tracked.added, 1);
  assert.equal(tracked.deleted, 1);

  const untracked = repo.files.find((f) => f.path === 'new.txt');
  assert.ok(untracked);
  assert.equal(untracked.status, '??');
});

test('inspectRepo handles non-repositories and missing directories without throwing', () => {
  const dir = tmpDir();
  const repo = inspectRepo(dir);
  assert.equal(repo.available, false);
  assert.match(repo.reason, /not a git repository/);

  const missing = inspectRepo(path.join(dir, 'does-not-exist'));
  assert.equal(missing.available, false);
  assert.ok(missing.reason);

  const none = inspectRepo(undefined);
  assert.equal(none.available, false);
});

test('analyzeSession cross-checks a session against the real working tree', { skip: !gitAvailable }, () => {
  const dir = initRepo();
  const repo = inspectRepo(dir);
  const session = makeSession({
    cwd: dir,
    gitBranch: repo.branch,
    toolCalls: [
      editCall('e1', path.join(dir, 'a.js'), at(10)),
      bashCall('b1', 'npm test', 'passed', at(20)),
    ],
  });

  const receipt = analyzeSession(session, { repoState: repo, toolVersion: '0.1.0' });
  const flags = Object.fromEntries(receipt.flags.map((f) => [f.id, f]));
  assert.equal(flags['disk-drift']?.severity, 'low');
  assert.ok(flags['disk-drift'].evidence.some((line) => line.includes('new.txt')));
  assert.equal(receipt.summary.additions, 1);
  assert.equal(receipt.summary.deletions, 1);

  const tracked = receipt.files.find((f) => f.path === 'a.js');
  assert.equal(tracked.touchedBySession, true);
  assert.equal(tracked.diskStatus, 'M');
  assert.equal(tracked.added, 1);

  const untracked = receipt.files.find((f) => f.path === 'new.txt');
  assert.equal(untracked.touchedBySession, false);
  assert.equal(untracked.diskStatus, '??');

  const mismatched = analyzeSession(
    { ...session, gitBranch: 'some-other-branch' },
    { repoState: repo, toolVersion: '0.1.0' },
  );
  const mismatchFlags = Object.fromEntries(mismatched.flags.map((f) => [f.id, f]));
  assert.equal(mismatchFlags['branch-mismatch'].severity, 'low');
  assert.equal(mismatchFlags['disk-drift'], undefined);
});
