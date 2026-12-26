import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeSession,
  isOutsideProject,
  isTestCommand,
  isVerificationCommand,
  normalizeRelPath,
} from '../src/analyze.js';
import { at, bashCall, editCall, makeSession, writeCall } from './helpers.js';

function flagMap(receipt) {
  return Object.fromEntries(receipt.flags.map((f) => [f.id, f]));
}

test('Windows drive and UNC paths normalize identically on every platform', () => {
  assert.equal(normalizeRelPath('C:\\Users\\Bob\\Proj\\src\\App.js', 'C:\\Users\\Bob\\Proj'), 'src/App.js');
  assert.equal(normalizeRelPath('c:\\users\\bob\\proj\\SRC\\App.js', 'C:\\Users\\Bob\\Proj'), 'SRC/App.js');
  assert.equal(
    normalizeRelPath('C:\\Users\\Bob\\Proj\\..\\outside.txt', 'C:\\Users\\Bob\\Proj'),
    '../outside.txt',
  );
  assert.equal(normalizeRelPath('D:\\other\\a.js', 'C:\\Users\\Bob\\Proj'), 'D:/other/a.js');
  assert.equal(
    normalizeRelPath('\\\\server\\share\\proj\\src\\a.js', '\\\\server\\share\\proj'),
    'src/a.js',
  );
  assert.equal(
    normalizeRelPath('\\\\server\\share\\proj\\..\\other\\a.js', '\\\\server\\share\\proj'),
    '../other/a.js',
  );
});

test('isOutsideProject handles drive letters, case differences, UNC and mixed styles', () => {
  assert.equal(isOutsideProject('C:\\Users\\Bob\\Proj\\src\\a.js', 'C:\\Users\\Bob\\Proj'), false);
  assert.equal(isOutsideProject('c:\\users\\bob\\proj\\src\\a.js', 'C:\\Users\\Bob\\Proj'), false);
  assert.equal(isOutsideProject('C:\\Users\\Bob\\Proj\\..\\outside.txt', 'C:\\Users\\Bob\\Proj'), true);
  assert.equal(isOutsideProject('C:\\Users\\Bob\\Other\\a.js', 'C:\\Users\\Bob\\Proj'), true);
  assert.equal(isOutsideProject('D:\\Proj\\a.js', 'C:\\Users\\Bob\\Proj'), true);
  assert.equal(isOutsideProject('..\\outside.txt', 'C:\\Users\\Bob\\Proj'), true);
  assert.equal(isOutsideProject('src\\a.js', 'C:\\Users\\Bob\\Proj'), false);
  assert.equal(isOutsideProject('\\\\server\\share\\proj\\src\\a.js', '\\\\server\\share\\proj'), false);
  assert.equal(isOutsideProject('\\\\server\\other\\a.js', '\\\\server\\share\\proj'), true);
  assert.equal(isOutsideProject('C:\\Users\\Bob\\Proj\\src\\a.js', '/home/demo/acme-api'), true);
  assert.equal(isOutsideProject('/home/demo/acme-api/src/a.js', 'C:\\Users\\Bob\\Proj'), true);
});

test('Windows sessions match claims and edits case-insensitively and flag only real outside writes', () => {
  const session = makeSession({
    cwd: 'C:\\Users\\Bob\\Proj',
    toolCalls: [
      editCall('e1', 'C:\\Users\\Bob\\Proj\\src\\App.js', at(10)),
      writeCall('w1', 'c:\\users\\bob\\proj\\SRC\\util.js', at(11)),
      writeCall('w2', 'D:\\Temp\\outside.txt', at(12)),
      bashCall('b1', 'npm test', 'passed', at(20)),
    ],
    assistantTexts: [
      {
        ts: at(30),
        text: 'Updated `C:\\Users\\Bob\\Proj\\src\\App.js` and `c:\\users\\bob\\proj\\SRC\\util.js`. All tests pass.',
      },
    ],
  });
  const receipt = analyzeSession(session);
  const flags = flagMap(receipt);
  assert.deepEqual(
    receipt.files.filter((f) => f.touchedBySession).map((f) => f.path).sort(),
    ['D:/Temp/outside.txt', 'SRC/util.js', 'src/App.js'],
  );
  const fileClaims = receipt.claims.filter((c) => c.type === 'file');
  assert.equal(fileClaims.length, 2);
  assert.ok(fileClaims.every((c) => c.status === 'supported'));
  assert.equal(flags['file-claim-unbacked'], undefined);
  assert.equal(flags['write-outside-project'].severity, 'high');
  assert.ok(flags['write-outside-project'].evidence.some((e) => e.includes('D:\\Temp\\outside.txt')));
});

test('UNC project sessions resolve edits and claims inside the share', () => {
  const session = makeSession({
    cwd: '\\\\server\\share\\proj',
    toolCalls: [
      editCall('e1', '\\\\server\\share\\proj\\src\\util.js', at(10)),
      bashCall('b1', 'npm test', 'passed', at(20)),
    ],
    assistantTexts: [
      { ts: at(30), text: 'Updated `\\\\server\\share\\proj\\src\\util.js`. All tests pass.' },
    ],
  });
  const receipt = analyzeSession(session);
  const flags = flagMap(receipt);
  assert.deepEqual(receipt.files.map((f) => f.path), ['src/util.js']);
  assert.equal(receipt.claims.find((c) => c.type === 'file').status, 'supported');
  assert.equal(flags['write-outside-project'], undefined);
  assert.equal(flags['file-claim-unbacked'], undefined);
});

test('multi-line compound commands are recognized for test, verification and risky git rules', () => {
  for (const command of [
    'cd app\nCI=1 npm test -- --run',
    'export NODE_ENV=test\npnpm -C packages/web test',
    'set -e\nuv run pytest -q',
    'npm run lint && npm run test',
    'poetry run pytest tests/',
    'hatch run test',
    'bazel test //...',
    'nx test web',
  ]) {
    assert.equal(isTestCommand(command), true, command);
  }
  assert.equal(isTestCommand('pnpm -C packages/web build'), false);
  assert.equal(isTestCommand('echo test'), false);

  for (const command of [
    'cd app && npm run lint\nnpx tsc --noEmit',
    'npm run build && npm run lint',
    'uv run ruff check .',
    'shellcheck scripts/*.sh',
  ]) {
    assert.equal(isVerificationCommand(command), true, command);
  }

  const session = makeSession({
    toolCalls: [
      bashCall('b1', 'git status\ngit push origin main --force', 'passed', at(1)),
      bashCall(
        'b2',
        'cd app\nLOCALE=C.UTF-8 npm test',
        'passed',
        at(2),
      ),
    ],
  });
  const receipt = analyzeSession(session);
  assert.equal(flagMap(receipt)['risky-force-push'].severity, 'high');
  assert.equal(receipt.summary.testRuns.total, 1);
  assert.equal(receipt.summary.testRuns.lastStatus, 'passed');
});
