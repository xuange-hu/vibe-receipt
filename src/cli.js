import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { analyzeSession, verifyReceipt } from './analyze.js';
import { inspectRepo } from './git.js';
import { findLatestSessionForCwd, listSessions, parseSessionFile } from './parse/index.js';
import { redactReceiptForShare } from './share.js';
import { renderHtml } from './render/html.js';
import { renderMarkdown } from './render/markdown.js';
import { renderText } from './render/text.js';
import {
  buildDailyReport,
  collectDailyEntries,
  demoEntries,
  localDateKey,
  maxVerdict,
  parseDateArg,
  renderToday,
} from './today.js';
import { formatDateTime, shortenMiddle, shortId } from './util.js';

const FORMATS = ['text', 'html', 'md', 'json'];
const FAIL_LEVELS = ['review', 'flagged'];
const VERDICT_RANK = { verified: 0, review: 1, flagged: 2 };

export class CliError extends Error {}

export function getVersion() {
  try {
    const pkgPath = fileURLToPath(new URL('../package.json', import.meta.url));
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    return pkg.version || '0.0.0';
  } catch {
    return '0.0.0';
  }
}

export function demoFixturePath(name = 'demo-claude-session.jsonl') {
  return fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url));
}

export function parseArgs(argv) {
  const opts = {
    format: 'text',
    repo: null,
    out: null,
    noGit: false,
    open: false,
    list: false,
    demo: false,
    verify: null,
    failOn: null,
    color: null,
    help: false,
    version: false,
    session: null,
    share: false,
    includePrompts: false,
    today: false,
    date: null,
  };

  if (argv[0] === 'today') {
    opts.today = true;
    argv = argv.slice(1);
  }

  const valueOf = (index, flag) => {
    const next = argv[index + 1];
    if (next === undefined || (next.startsWith('-') && next !== '-')) {
      throw new CliError(`Option ${flag} requires a value.`);
    }
    return next;
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--list' || arg === '-l') opts.list = true;
    else if (arg === '--demo') {
      opts.demo = 'claude';
      const next = argv[i + 1];
      if (next === 'claude' || next === 'codex') {
        opts.demo = next;
        i += 1;
      } else if (next !== undefined && !next.startsWith('-')) {
        throw new CliError(`Unsupported demo session "${next}". Choose claude or codex.`);
      }
    } else if (arg.startsWith('--demo=')) {
      const value = arg.slice('--demo='.length);
      if (value !== 'claude' && value !== 'codex') {
        throw new CliError(`Unsupported demo session "${value}". Choose claude or codex.`);
      }
      opts.demo = value;
    } else if (arg === '--no-git') opts.noGit = true;
    else if (arg === '--open') opts.open = true;
    else if (arg === '--share') opts.share = true;
    else if (arg === '--include-prompts') opts.includePrompts = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else if (arg === '--version' || arg === '-v') opts.version = true;
    else if (arg === '--no-color') opts.color = false;
    else if (arg === '--color') opts.color = true;
    else if (arg === '--format' || arg === '-f') {
      opts.format = valueOf(i, arg);
      i += 1;
    } else if (arg.startsWith('--format=')) opts.format = arg.slice('--format='.length);
    else if (arg === '--repo') {
      opts.repo = valueOf(i, arg);
      i += 1;
    } else if (arg.startsWith('--repo=')) opts.repo = arg.slice('--repo='.length);
    else if (arg === '--out' || arg === '-o') {
      opts.out = valueOf(i, arg);
      i += 1;
    } else if (arg.startsWith('--out=')) opts.out = arg.slice('--out='.length);
    else if (arg === '--verify') {
      opts.verify = valueOf(i, arg);
      i += 1;
    } else if (arg.startsWith('--verify=')) opts.verify = arg.slice('--verify='.length);
    else if (arg === '--fail-on') {
      opts.failOn = valueOf(i, arg);
      i += 1;
    } else if (arg.startsWith('--fail-on=')) opts.failOn = arg.slice('--fail-on='.length);
    else if (arg === '--date') {
      opts.date = valueOf(i, arg);
      i += 1;
    } else if (arg.startsWith('--date=')) opts.date = arg.slice('--date='.length);
    else if (arg.startsWith('-')) throw new CliError(`Unknown option: ${arg}`);
    else if (!opts.session) opts.session = arg;
    else throw new CliError(`Unexpected argument: ${arg}`);
  }

  if (!FORMATS.includes(opts.format)) {
    throw new CliError(`Unsupported format "${opts.format}". Choose one of: ${FORMATS.join(', ')}.`);
  }
  if (opts.failOn && !FAIL_LEVELS.includes(opts.failOn)) {
    throw new CliError(`Unsupported --fail-on level "${opts.failOn}". Choose review or flagged.`);
  }
  if (opts.includePrompts && !opts.share) {
    throw new CliError('--include-prompts requires --share.');
  }
  if (opts.share && (opts.list || opts.verify)) {
    throw new CliError('--share cannot be combined with --list or --verify.');
  }
  if (opts.today) {
    if (opts.list || opts.verify || opts.session || opts.share || opts.open || opts.out) {
      throw new CliError('today cannot be combined with a session argument, --list, --verify, --share, --open or --out.');
    }
    if (opts.format === 'html') {
      throw new CliError('today supports text, md or json output (not html).');
    }
    if (opts.date && !parseDateArg(opts.date)) {
      throw new CliError(`Invalid --date "${opts.date}". Use YYYY-MM-DD.`);
    }
  } else if (opts.date) {
    throw new CliError('--date is only supported with the today subcommand.');
  }
  return opts;
}

function helpText() {
  return `vibe-receipt ${getVersion()}
A receipt for what your AI coding agent actually did.

USAGE
  vibe-receipt [session.jsonl] [options]
  vibe-receipt today [--date YYYY-MM-DD] [--format text|md|json]
  vibe-receipt --list
  vibe-receipt --demo [claude|codex] [options]
  vibe-receipt --verify <receipt.json>

OPTIONS
  -l, --list             List recent Claude Code, Codex and Aider sessions
  -f, --format <fmt>     Output format: text (default), html, md, json (today: text, md, json)
  -o, --out <file>       Write output to a file (use "-" for stdout; html defaults to vibe-receipt.html)
      --repo <dir>       Repository to cross-check against (default: session cwd)
      --no-git           Skip the git working-tree cross-check
      --open             Open the generated HTML receipt in the default browser
      --share            Redact usernames, absolute paths, emails and prompts for sharing
      --include-prompts  With --share, keep prompt text (usernames/paths still redacted)
      --fail-on <level>  Exit with code 2 if the verdict reaches review or flagged
      --verify <file>    Verify the SHA-256 seal of an exported JSON receipt
      --date <YYYY-MM-DD> With today: local date to summarize (default: today)
      --no-color         Disable ANSI colors in text output
      --demo [agent]     Analyze a bundled synthetic demo session: claude (default) or codex
  -v, --version          Print version
  -h, --help             Show this help

EXAMPLES
  vibe-receipt                                  Analyze the latest session for this directory
  vibe-receipt today                            Summarize today's sessions, verdicts and blockers
  vibe-receipt today --format md --fail-on flagged   Daily gate for CI or a cron job
  vibe-receipt --list                           Show recent sessions
  vibe-receipt ~/.claude/projects/-my-app/abc.jsonl
  vibe-receipt .aider.chat.history.md           Analyze an Aider Markdown chat history
  vibe-receipt --format html --out receipt.html
  vibe-receipt --format html --share --out share.html   Redacted copy for sharing
  vibe-receipt --format md --fail-on flagged    Use in CI / pre-push checks

EXIT CODES
  0  success
  1  error (bad arguments, unreadable session, invalid receipt)
  2  --fail-on threshold reached, or --verify failed

PRIVACY
  Reads local transcript files only. Never makes network requests.
  Receipts are heuristic evidence, not proof of correctness.
`;
}

function listCommand(io) {
  const sessions = listSessions({ limit: 20, aiderDirs: [io.cwd] });
  if (!sessions.length) {
    io.stdout.write('No Claude Code, Codex or Aider sessions found on this machine.\n');
    return 0;
  }
  io.stdout.write('Recent agent sessions (newest first)\n');
  io.stdout.write('DATE              AGENT        SESSION   PROJECT                              SOURCE\n');
  for (const s of sessions) {
    const date = formatDateTime(s.mtime).slice(0, 16);
    const agent = s.agent.padEnd(12);
    const id = shortId(s.sessionId, 8).padEnd(10);
    const cwd = shortenMiddle(s.cwd || '(unknown)', 36).padEnd(37);
    const source = shortenMiddle(s.path, 56);
    io.stdout.write(`${date}  ${agent} ${id} ${cwd} ${source}\n`);
  }
  return 0;
}

function verifyCommand(filePath, io) {
  let raw;
  try {
    raw = fs.readFileSync(filePath, 'utf8');
  } catch (err) {
    io.stderr.write(`Cannot read receipt: ${err.message}\n`);
    return 1;
  }
  let receipt;
  try {
    receipt = JSON.parse(raw);
  } catch (err) {
    io.stderr.write(`Invalid JSON in ${filePath}: ${err.message}\n`);
    return 1;
  }
  const result = verifyReceipt(receipt);
  if (result.valid) {
    io.stdout.write(`VALID   ${filePath}\n        digest matches: sha256:${result.actual}\n`);
    io.stdout.write('        Note: a digest detects accidental edits; it is not a cryptographic signature.\n');
    return 0;
  }
  io.stderr.write(`INVALID ${filePath}\n        ${result.reason}\n`);
  if (result.expected) io.stderr.write(`        expected: ${result.expected}\n`);
  if (result.actual) io.stderr.write(`        actual:   ${result.actual}\n`);
  return 2;
}

function todayCommand(opts, io) {
  const date = opts.date || localDateKey(new Date());
  let entries;
  try {
    entries = opts.demo ? demoEntries(demoFixturePath) : collectDailyEntries({ date, aiderDirs: [io.cwd] });
  } catch (err) {
    io.stderr.write(`Error: failed to collect sessions: ${err.message}\n`);
    return 1;
  }
  const report = buildDailyReport(entries, { date, toolVersion: getVersion() });
  io.stdout.write(renderToday(report, opts.format));
  if (opts.failOn && VERDICT_RANK[maxVerdict(report)] >= VERDICT_RANK[opts.failOn]) {
    io.stderr.write(
      `Daily report reaches the --fail-on ${opts.failOn} threshold (${report.totals.blockers} blocker(s)).\n`,
    );
    return 2;
  }
  return 0;
}

function openInBrowser(filePath, io) {
  const abs = path.resolve(filePath);
  try {
    let child;
    if (process.platform === 'win32') {
      // explorer.exe opens the file with its default handler without going through cmd.exe
      // (so characters such as & or ^ in the output path cannot be interpreted as shell syntax).
      child = spawn('explorer.exe', [abs], { detached: true, stdio: 'ignore', windowsHide: true });
    } else if (process.platform === 'darwin') {
      child = spawn('open', [abs], { detached: true, stdio: 'ignore' });
    } else {
      child = spawn('xdg-open', [abs], { detached: true, stdio: 'ignore' });
    }
    child.on('error', () => {
      io.stderr.write(`Could not open a browser automatically. Open this file manually: ${abs}\n`);
    });
    child.unref();
  } catch {
    io.stderr.write(`Could not open a browser automatically. Open this file manually: ${abs}\n`);
  }
}

function ensureParentDir(filePath) {
  const dir = path.dirname(path.resolve(filePath));
  fs.mkdirSync(dir, { recursive: true });
}

export function main(argv, io = {}) {
  const cwd = io.cwd || process.cwd();
  const stdout = io.stdout || process.stdout;
  const stderr = io.stderr || process.stderr;
  const env = io.env || process.env;
  const localIo = { stdout, stderr, cwd, env };

  let opts;
  try {
    opts = parseArgs(argv);
  } catch (err) {
    stderr.write(`Error: ${err.message}\n`);
    stderr.write('Run "vibe-receipt --help" for usage.\n');
    return 1;
  }

  if (opts.help) {
    stdout.write(helpText());
    return 0;
  }
  if (opts.version) {
    stdout.write(`vibe-receipt ${getVersion()}\n`);
    return 0;
  }
  if (opts.list) return listCommand(localIo);
  if (opts.today) return todayCommand(opts, localIo);
  if (opts.verify) {
    if (opts.list || opts.demo || opts.session) {
      stderr.write('Error: --verify cannot be combined with a session argument.\n');
      return 1;
    }
    return verifyCommand(path.resolve(cwd, opts.verify), localIo);
  }

  let sessionPath;
  try {
    if (opts.demo) {
      sessionPath = demoFixturePath(
        opts.demo === 'codex' ? 'demo-codex-session.jsonl' : 'demo-claude-session.jsonl',
      );
    } else if (opts.session) {
      sessionPath = path.resolve(cwd, opts.session);
    } else {
      const found = findLatestSessionForCwd(cwd);
      if (!found) {
        stderr.write(`No Claude Code, Codex or Aider session found for:\n  ${cwd}\n\n`);
        stderr.write('Try one of:\n');
        stderr.write('  vibe-receipt --list               list recent sessions\n');
        stderr.write('  vibe-receipt <session.jsonl>      analyze a specific session\n');
        stderr.write('  vibe-receipt --demo               try the bundled demo session\n');
        return 1;
      }
      sessionPath = found.path;
    }
  } catch (err) {
    stderr.write(`Error: ${err.message}\n`);
    return 1;
  }

  let session;
  try {
    session = parseSessionFile(sessionPath);
    if (opts.demo) {
      // Keep demo output free of the local checkout path (nice for screenshots and shared logs).
      session.sourcePath = `(bundled demo) ${path.basename(sessionPath)}`;
    }
  } catch (err) {
    stderr.write(`Error: ${err.message}\n`);
    return 1;
  }

  let repoState = null;
  if (!opts.noGit) {
    const repoDir = opts.repo ? path.resolve(cwd, opts.repo) : session.cwd || cwd;
    if (opts.demo && !opts.repo) {
      repoState = null;
    } else if (!fs.existsSync(repoDir)) {
      repoState = { available: false, root: '', branch: '', head: '', files: [], reason: `directory not found: ${repoDir}` };
    } else {
      repoState = inspectRepo(repoDir);
    }
  }

  let receipt;
  try {
    receipt = analyzeSession(session, { repoState, toolVersion: getVersion() });
    if (opts.share) {
      receipt = redactReceiptForShare(receipt, { includePrompts: opts.includePrompts });
    }
  } catch (err) {
    stderr.write(`Error: failed to analyze session: ${err.message}\n`);
    return 1;
  }

  const useColor =
    opts.format === 'text' &&
    (opts.color === true || (opts.color !== false && stdout.isTTY && !env.NO_COLOR));

  let output;
  if (opts.format === 'json') output = JSON.stringify(receipt, null, 2) + '\n';
  else if (opts.format === 'md') output = renderMarkdown(receipt);
  else if (opts.format === 'html') output = renderHtml(receipt);
  else output = renderText(receipt, { color: useColor });

  let outPath = opts.out;
  if (outPath === '-') outPath = null;
  else if (!outPath && opts.format === 'html') outPath = path.join(cwd, 'vibe-receipt.html');

  if (outPath) {
    try {
      const absOut = path.resolve(cwd, outPath);
      ensureParentDir(absOut);
      fs.writeFileSync(absOut, output, 'utf8');
      stdout.write(`Wrote ${absOut}\n`);
      if (opts.open && opts.format === 'html') {
        openInBrowser(absOut, localIo);
      } else if (opts.open && opts.format !== 'html') {
        stderr.write('Note: --open only applies to --format html.\n');
      }
    } catch (err) {
      stderr.write(`Error: could not write ${outPath}: ${err.message}\n`);
      return 1;
    }
  } else {
    stdout.write(output);
  }

  if (opts.failOn && VERDICT_RANK[receipt.verdict.status] >= VERDICT_RANK[opts.failOn]) {
    stderr.write(
      `Verdict "${receipt.verdict.status}" reaches the --fail-on ${opts.failOn} threshold.\n`,
    );
    return 2;
  }
  return 0;
}
