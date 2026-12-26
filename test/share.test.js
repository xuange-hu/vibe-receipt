import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { analyzeSession, verifyReceipt } from '../src/analyze.js';
import { redactReceiptForShare, redactShareText } from '../src/share.js';
import { renderHtml } from '../src/render/html.js';
import { renderMarkdown } from '../src/render/markdown.js';
import { renderText } from '../src/render/text.js';
import { at, bashCall, editCall, makeSession } from './helpers.js';

const BIN = fileURLToPath(new URL('../bin/vibe-receipt.js', import.meta.url));

function runCli(args, options = {}) {
  const env = {
    ...process.env,
    NO_COLOR: '1',
    VIBE_RECEIPT_CLAUDE_DIR: path.join(options.cwd || process.cwd(), '.no-claude'),
    VIBE_RECEIPT_CODEX_DIR: path.join(options.cwd || process.cwd(), '.no-codex'),
  };
  return spawnSync(process.execPath, [BIN, ...args], {
    cwd: options.cwd || process.cwd(),
    env,
    encoding: 'utf8',
    timeout: 30000,
    windowsHide: true,
  });
}

function sensitiveSession() {
  // Built at runtime so this source file never contains a credential-shaped literal.
  const secret = ['sk', 'ant', 'api03', 'FAKEKEYONLY', '0123456789abcdef'].join('-');
  const leaky = bashCall('b2', 'cat /home/alice/secret-proj/.env', 'passed', at(11));
  leaky.result.output = `OPENAI_API_KEY=${secret}`;
  return {
    secret,
    session: makeSession({
      cwd: '/home/alice/secret-proj',
      gitBranch: 'fix/billing',
      title: 'Fix billing for alice@example.com',
      userPrompts: [{ ts: at(1), text: 'Please rotate the key in /home/alice/secret-proj/.env for alice' }],
      toolCalls: [
        bashCall('b1', 'cat /home/alice/secret-proj/.env && npm test', 'passed', at(10)),
        leaky,
        editCall('e1', '/home/alice/secret-proj/src/app.js', at(12)),
        bashCall('b3', 'cd /home/alice/secret-proj && CI=1 npm test', 'passed', at(13)),
        bashCall('b4', 'type C:\\Users\\alice\\secret-proj\\notes.txt', 'passed', at(14)),
        bashCall('b5', 'cat \\\\fileserver\\share\\alice\\report.txt', 'passed', at(15)),
      ],
      assistantTexts: [
        {
          ts: at(20),
          text: 'Updated `src/app.js`. All tests pass. Also inspected /home/alice/secret-proj/src/app.js, C:\\Users\\alice\\secret-proj\\notes.txt and \\\\fileserver\\share\\alice\\report.txt.',
        },
      ],
    }),
  };
}

test('redactShareText strips usernames, absolute paths and emails but keeps relative paths and URLs', () => {
  assert.equal(redactShareText('/home/bob/proj/src/a.js'), '<path>/a.js');
  assert.equal(redactShareText('C:\\Users\\bob\\proj\\src\\a.js'), '<path>/a.js');
  assert.equal(redactShareText('\\\\fileserver\\share\\dir\\a.js'), '<path>/a.js');
  assert.equal(redactShareText('~/proj/src/a.js'), '<path>/a.js');
  assert.equal(redactShareText('/home/bob'), '<home>');
  assert.equal(redactShareText('C:\\Users\\bob'), '<home>');
  assert.equal(redactShareText('src/cart.js and ./test/cart.test.js'), 'src/cart.js and ./test/cart.test.js');
  assert.equal(
    redactShareText('see https://github.com/xuange-hu/vibe-receipt/pull/12'),
    'see https://github.com/xuange-hu/vibe-receipt/pull/12',
  );
  assert.equal(redactShareText('mail bob@example.com'), 'mail <email>');
  assert.equal(redactShareText('bob edited /tmp/bob/out.txt', ['bob']), '<user> edited <path>/out.txt');
  assert.ok(!redactShareText('owner: Bob; path C:\\Users\\Bob\\x', ['bob']).toLowerCase().includes('bob'));
});

test('share mode removes usernames, absolute paths, prompts and secrets from the receipt', () => {
  const { session, secret } = sensitiveSession();
  const original = analyzeSession(session, { toolVersion: '0.3.0' });
  const originalDigest = original.digest;
  assert.ok(JSON.stringify(original).includes('alice'), 'fixture must contain the username before sharing');

  const shared = redactReceiptForShare(original, { username: 'alice' });
  const serialized = JSON.stringify(shared);
  for (const forbidden of [
    'alice',
    '/home/',
    'secret-proj',
    'C:\\\\Users',
    'fileserver',
    secret,
    'Please rotate the key',
    'Fix billing',
    'alice@example.com',
  ]) {
    assert.ok(!serialized.toLowerCase().includes(forbidden.toLowerCase()), `share output leaked: ${forbidden}`);
  }
  assert.equal(shared.session.cwd, '<project>');
  assert.equal(shared.session.sourcePath, '<session transcript>');
  assert.equal(shared.session.title, '[title hidden]');
  assert.equal(shared.activity.find((ev) => ev.type === 'prompt').label, '[prompt hidden]');
  assert.deepEqual(shared.share, { redacted: true, promptsIncluded: false });
  assert.ok(serialized.includes('<project>/src/app.js'));
  assert.ok(serialized.includes('<path>/notes.txt'));
  assert.ok(serialized.includes('<path>/report.txt'));

  assert.equal(verifyReceipt(shared).valid, true);
  assert.notEqual(shared.digest, originalDigest);
  // The original receipt is not mutated.
  assert.equal(original.digest, originalDigest);
  assert.equal(verifyReceipt(original).valid, true);
});

test('share mode can keep prompt text while still redacting usernames and paths', () => {
  const { session } = sensitiveSession();
  const original = analyzeSession(session, { toolVersion: '0.3.0' });
  const shared = redactReceiptForShare(original, { includePrompts: true, username: 'alice' });
  const serialized = JSON.stringify(shared);
  assert.equal(shared.share.promptsIncluded, true);
  assert.ok(shared.activity.some((ev) => ev.type === 'prompt' && ev.label.includes('Please rotate the key')));
  assert.ok(shared.activity.find((ev) => ev.type === 'prompt').label.includes('<project>/.env'));
  assert.ok(shared.session.title.includes('Fix billing'));
  assert.ok(shared.session.title.includes('<email>'));
  assert.ok(!serialized.toLowerCase().includes('alice'));
  assert.ok(!serialized.includes('/home/'));
  assert.ok(!serialized.includes('C:\\\\Users'));
  assert.equal(verifyReceipt(shared).valid, true);
});

test('share-mode renderers show a notice and contain no sensitive values', () => {
  const { session, secret } = sensitiveSession();
  const original = analyzeSession(session, { toolVersion: '0.3.0' });
  const shared = redactReceiptForShare(original, { username: 'alice' });

  const html = renderHtml(shared);
  assert.ok(html.includes('SHARE MODE'));
  assert.ok(html.includes('&lt;project&gt;'));
  assert.ok(html.includes('&lt;project&gt;/src/app.js'));
  assert.ok(!html.toLowerCase().includes('alice'));
  assert.ok(!html.includes('/home/'));
  assert.ok(!html.includes(secret));

  const md = renderMarkdown(shared);
  assert.ok(md.includes('Share mode:'));
  assert.ok(!md.toLowerCase().includes('alice'));
  assert.ok(!md.includes('/home/'));

  const text = renderText(shared, { color: false });
  assert.ok(text.includes('SHARE MODE'));
  assert.ok(!text.toLowerCase().includes('alice'));
  assert.ok(!text.includes('/home/'));
});

test('CLI --share works for JSON/HTML and validates flag combinations', () => {
  const json = runCli(['--demo', '--share', '--format', 'json']);
  assert.equal(json.status, 0, json.stderr);
  const shared = JSON.parse(json.stdout);
  assert.equal(shared.share.redacted, true);
  assert.equal(shared.share.promptsIncluded, false);
  assert.equal(verifyReceipt(shared).valid, true);
  assert.ok(!json.stdout.includes('/home/demo'));
  assert.ok(!json.stdout.includes('Fix the cart total rounding bug'));

  const html = runCli(['--demo', '--share', '--format', 'html', '--out', '-']);
  assert.equal(html.status, 0, html.stderr);
  assert.ok(html.stdout.includes('SHARE MODE'));
  assert.ok(!html.stdout.includes('/home/demo'));

  const withPrompts = runCli(['--demo', '--share', '--include-prompts', '--format', 'html', '--out', '-']);
  assert.equal(withPrompts.status, 0, withPrompts.stderr);
  assert.ok(withPrompts.stdout.includes('Fix the cart total rounding bug'));
  assert.ok(!withPrompts.stdout.includes('/home/demo'));

  const outDash = runCli(['--demo', '--format', 'json', '--out', '-']);
  assert.equal(outDash.status, 0, outDash.stderr);
  assert.equal(JSON.parse(outDash.stdout).schema, 'vibe-receipt/v1');

  const badCombo = runCli(['--demo', '--include-prompts']);
  assert.equal(badCombo.status, 1);
  assert.match(badCombo.stderr, /--include-prompts requires --share/);

  const badList = runCli(['--share', '--list']);
  assert.equal(badList.status, 1);
  assert.match(badList.stderr, /--share cannot be combined/);
});
