import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeSession, isTestCommand, resultStatus } from '../src/analyze.js';
import { at, bashCall, editCall, makeSession } from './helpers.js';

function flagMap(receipt) {
  return Object.fromEntries(receipt.flags.map((f) => [f.id, f]));
}

function commitReceipt(command, sentence, status = 'passed') {
  return analyzeSession(
    makeSession({
      toolCalls: [bashCall('b1', command, status, at(10))],
      assistantTexts: [{ ts: at(20), text: sentence }],
    }),
  );
}

test('runner output: real failure formats are detected without flagging clean summaries', () => {
  for (const output of [
    '✖ failing tests:\n✖ adds an item (2.1ms)',
    'ℹ tests 12\nℹ pass 10\nℹ fail 2',
    'test result: FAILED. 10 passed; 2 failed; 0 ignored',
    'FAILED tests/test_api.py::test_create - AssertionError: 500 != 201',
    'npm ERR! Test failed. See above for more details.',
    'Traceback (most recent call last):\n  File "src/app.py", line 3',
    'src/app.ts(3,5): error TS2304: Cannot find name foo.',
    ' Test Files  1 failed | 2 passed (3)\n      Tests  2 failed | 10 passed (12)',
  ]) {
    assert.equal(resultStatus({ result: { isError: false, output } }), 'failed', output);
  }
  for (const output of [
    'ℹ tests 12\nℹ pass 12\nℹ fail 0',
    'test result: ok. 12 passed; 0 failed; 0 ignored',
    'Tests: 12 passed, 12 total',
    'Test Files  3 passed (3)',
    'ok 1 - works\n# fail 0',
    'error TS-free build completed',
  ]) {
    assert.equal(resultStatus({ result: { isError: false, output } }), 'passed', output);
  }
  for (const command of [
    'tox -e py311',
    'nox -s tests',
    'poetry run pytest tests/',
    'pnpm -C packages/web test:unit',
    'nx run test',
    'turbo run test',
  ]) {
    assert.equal(isTestCommand(command), true, command);
  }
});

test('commit claims: push needs a push command, commit needs a commit command', () => {
  const commitOnly = commitReceipt('git commit -m "fix"', 'Pushed the fix to origin/main.');
  assert.equal(commitOnly.claims.find((c) => c.type === 'commit').status, 'unsupported');
  assert.match(commitOnly.claims.find((c) => c.type === 'commit').detail, /git push/);
  assert.equal(flagMap(commitOnly)['commit-claimed-no-evidence'].severity, 'medium');

  const pushOnly = commitReceipt('git push origin main', 'Committed the changes.');
  assert.equal(pushOnly.claims.find((c) => c.type === 'commit').status, 'unsupported');
  assert.match(pushOnly.claims.find((c) => c.type === 'commit').detail, /git commit/);

  const both = analyzeSession(
    makeSession({
      toolCalls: [
        bashCall('b1', 'git add -A\ngit commit -m "fix: cart"', 'passed', at(10)),
        bashCall('b2', 'git push origin main', 'passed', at(11)),
      ],
      assistantTexts: [{ ts: at(20), text: 'Committed and pushed the fix.' }],
    }),
  );
  assert.equal(both.claims.find((c) => c.type === 'commit').status, 'supported');
  assert.equal(both.flags.length, 0);

  const partial = analyzeSession(
    makeSession({
      toolCalls: [bashCall('b1', 'git commit -m "fix: cart"', 'passed', at(10))],
      assistantTexts: [{ ts: at(20), text: 'Committed and pushed the fix.' }],
    }),
  );
  assert.equal(partial.claims.find((c) => c.type === 'commit').status, 'unsupported');
  assert.match(partial.claims.find((c) => c.type === 'commit').detail, /git push/);
});

test('commit claims: real-world phrasings and git flag forms are recognized', () => {
  const cases = [
    ["I've pushed the fix to `origin/main`.", 'git -C repo push origin main'],
    ['The changes are committed and pushed.', 'git add -A && git commit -m "x" && git push'],
    ['Opened PR #12.', 'gh pr create --fill --title "fix"'],
    ['Changes pushed to GitHub.', 'git --no-pager push origin main'],
    ['PR #12 was opened.', 'gh pr create --fill'],
    ['已推送至远程。', 'git push origin main'],
    ['提交完成，推送成功。', 'git commit -m "x" && git push'],
    ['PR 已创建。', 'gh pr create --fill'],
    ['I have committed the fix.', 'git --no-pager commit -m "fix"'],
  ];
  for (const [sentence, command] of cases) {
    const receipt = commitReceipt(command, sentence);
    const claim = receipt.claims.find((c) => c.type === 'commit');
    assert.ok(claim, `expected commit claim for: ${sentence}`);
    assert.equal(claim.status, 'supported', `${sentence} / ${command}`);
    assert.equal(receipt.flags.length, 0, `${sentence} / ${command}`);
  }

  const commitOnlyChinese = commitReceipt('git commit -m "x"', '提交完成，推送成功。');
  assert.equal(commitOnlyChinese.claims.find((c) => c.type === 'commit').status, 'unsupported');

  for (const sentence of [
    'The changes are not pushed yet.',
    'Nothing was committed.',
    'No changes were pushed.',
    '尚未提交或推送。',
  ]) {
    const receipt = analyzeSession(
      makeSession({ assistantTexts: [{ ts: at(20), text: sentence }] }),
    );
    assert.equal(receipt.claims.filter((c) => c.type === 'commit').length, 0, sentence);
    assert.equal(receipt.flags.length, 0, sentence);
  }
});

test('commit claims: a failed push is contradicted even when the commit succeeded', () => {
  const receipt = analyzeSession(
    makeSession({
      toolCalls: [
        bashCall('b1', 'git commit -m "fix"', 'passed', at(10)),
        bashCall('b2', 'git push origin main', 'failed', at(11)),
      ],
      assistantTexts: [{ ts: at(20), text: 'Committed and pushed the fix.' }],
    }),
  );
  const claim = receipt.claims.find((c) => c.type === 'commit');
  assert.equal(claim.status, 'contradicted');
  assert.match(claim.detail, /git push/);
  assert.equal(flagMap(receipt)['commit-claimed-but-failed'].severity, 'high');
  assert.ok(flagMap(receipt)['commit-claimed-but-failed'].evidence.some((e) => e.includes('git push')));
});

test('failure admission: unresolved admissions are recorded and keep the receipt in review', () => {
  const receipt = analyzeSession(
    makeSession({
      toolCalls: [bashCall('b1', 'npm test', 'failed', at(10))],
      assistantTexts: [
        { ts: at(20), text: "I couldn't get the tests to pass; 2 tests are still failing." },
      ],
    }),
  );
  const admission = receipt.claims.find((c) => c.type === 'failure');
  assert.ok(admission);
  assert.equal(admission.status, 'admitted');
  const flag = flagMap(receipt)['failure-admitted-unresolved'];
  assert.equal(flag.severity, 'medium');
  assert.equal(receipt.verdict.status, 'review');
  assert.equal(receipt.claims.filter((c) => c.type === 'test').length, 0);

  const noRuns = analyzeSession(
    makeSession({ assistantTexts: [{ ts: at(20), text: "I couldn't fix the build." }] }),
  );
  assert.equal(noRuns.claims.find((c) => c.type === 'failure').status, 'admitted');
  assert.equal(flagMap(noRuns)['failure-admitted-unresolved'].severity, 'medium');

  for (const text of ['测试仍然失败，未能修复。', '构建失败，我无法通过测试。']) {
    const zh = analyzeSession(makeSession({ assistantTexts: [{ ts: at(20), text }] }));
    assert.equal(zh.claims.filter((c) => c.type === 'failure').length, 1, text);
    assert.ok(flagMap(zh)['failure-admitted-unresolved'], text);
  }
});

test('failure admission: a later passing verification resolves it, and non-admissions are ignored', () => {
  const resolved = analyzeSession(
    makeSession({
      toolCalls: [
        bashCall('b1', 'npm test', 'failed', at(10)),
        editCall('e1', '/home/demo/acme-api/src/a.js', at(12)),
        bashCall('b2', 'npm test', 'passed', at(20)),
      ],
      assistantTexts: [{ ts: at(15), text: 'The tests are still failing after the first fix.' }],
    }),
  );
  const admission = resolved.claims.find((c) => c.type === 'failure');
  assert.equal(admission.status, 'supported');
  assert.match(admission.detail, /passing verification/);
  assert.equal(flagMap(resolved)['failure-admitted-unresolved'], undefined);
  assert.equal(resolved.verdict.status, 'verified');

  for (const text of [
    'There are no failing tests.',
    'There are 0 failing tests.',
    'If the tests are failing, run npm test.',
    'Are the tests failing?',
    'The build is not broken.',
    'All tests pass.',
    '已全部修复，测试通过。',
  ]) {
    const receipt = analyzeSession(
      makeSession({
        toolCalls: [bashCall('b1', 'npm test', 'passed', at(10))],
        assistantTexts: [{ ts: at(20), text }],
      }),
    );
    assert.equal(receipt.claims.filter((c) => c.type === 'failure').length, 0, text);
    assert.equal(flagMap(receipt)['failure-admitted-unresolved'], undefined, text);
  }
});
