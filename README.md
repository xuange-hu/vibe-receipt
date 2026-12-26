# vibe-receipt

[![CI](https://github.com/xuange-hu/vibe-receipt/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/xuange-hu/vibe-receipt/actions/workflows/ci.yml) [![release](https://img.shields.io/github/v/release/xuange-hu/vibe-receipt)](https://github.com/xuange-hu/vibe-receipt/releases)
![Node 18+](https://img.shields.io/badge/node-18%2B-3c873a)
![Zero dependencies](https://img.shields.io/badge/dependencies-0-blue)

**A receipt for what your AI coding agent actually did.**

Your agent said _"All tests pass."_ Did it? `vibe-receipt` reads your local Claude Code / Codex session transcript, turns it into an itemized receipt, and checks every test, commit and file-change claim against what the transcript — and your git working tree — can actually prove.

Zero dependencies. No hooks. No config. No network. Node 18+.

![vibe-receipt HTML receipt for the bundled demo session](docs/screenshot.jpg)

```text
┌──────────────────────────────────────────────────────────────────────────┐
│                              VIBE RECEIPT                                │
│              A receipt for what your AI agent actually did               │
└──────────────────────────────────────────────────────────────────────────┘
  Agent    claude-code (claude-sonnet-4-5-20250929)
  Project  /home/demo/acme-api
  Branch   fix/cart-rounding
  VERDICT  FLAGGED  ·  evidence score 52/100
  flags: 1 high · 2 medium · 1 low · 0 info

  FLAGS (4)
  [HIGH] Tests claimed passing, but no test command was run
    › “All 12 tests pass.”
    › Test commands in session: 0
  [MEDIUM] Claimed change to src/tax.js has no matching tool call
    › “I also updated `src/tax.js` to match the new rounding.”
  [MEDIUM] Edits were not followed by any verification command
    › Last edit: Write test/cart.test.js
  [LOW] Recursive delete command
    › rm -rf ./tmp-fixtures
```

A real run against the bundled demo session is committed at [`examples/demo-receipt.html`](examples/demo-receipt.html) — open it in any browser.

## Why

Coding agents are fast, confident and occasionally wrong about what they just did. Reviewers are drowning in generated diffs. The useful question is no longer "which model?" but **"what was actually done, and what proves it?"**

Existing options each miss a piece:

| Approach | What it gives you | What it misses |
| --- | --- | --- |
| Built-in `/cost`, usage dashboards | Token and spend totals | Whether the work was verified |
| Session viewers / search UIs | Browse and search transcripts | No verdict, no claim-vs-evidence checks |
| Hook- or MCP-proxy-based receipts | Live capture when installed in advance | Requires setup before the session; doesn't inspect existing logs or git |
| `vibe-receipt` | Post-hoc receipt from existing transcripts + git state, shareable HTML/Markdown/JSON | Heuristic (see [Limitations](#limitations)) |

`vibe-receipt` is deliberately boring where it matters: deterministic rules, plain JSONL input, a standalone HTML report with a Content-Security-Policy and no external requests.

## Quick start

No install step and no dependencies. You only need Node.js 18 or newer and Git (optional, for working-tree cross-checks).

```bash
git clone https://github.com/xuange-hu/vibe-receipt.git
cd vibe-receipt

# Try the bundled synthetic demo sessions
node bin/vibe-receipt.js --demo           # Claude Code session -> FLAGGED
node bin/vibe-receipt.js --demo codex     # Codex session -> VERIFIED

# Optional: put the command on your PATH
npm link
```

Analyze a real session:

```bash
# Latest Claude Code, Codex or Aider session for the current directory
vibe-receipt

# Summarize today's sessions, verdicts and blockers
vibe-receipt today

# List recent sessions from all agents
vibe-receipt --list

# Point at a specific transcript (JSONL, or an Aider Markdown history)
vibe-receipt ~/.claude/projects/-home-me-app/6a1f....jsonl
vibe-receipt .aider.chat.history.md

# Shareable single-file HTML receipt
vibe-receipt --format html --out receipt.html

# Redacted copy for posting in an issue or chat (hides usernames, absolute paths, prompts)
vibe-receipt --format html --share --out share.html

# PR-ready Markdown
vibe-receipt --format md

# Fail CI / a pre-push hook when anything needs review
vibe-receipt --fail-on review
```

> `vibe-receipt` is not published to npm yet. Use the clone + `npm link` flow above. A Chinese quick start is in [README.zh-CN.md](README.zh-CN.md).

## CLI reference

```text
Usage: vibe-receipt [session.jsonl] [options]
       vibe-receipt today [--date YYYY-MM-DD] [--format text|md|json]

  -l, --list             List recent Claude Code, Codex and Aider sessions
  -f, --format <fmt>     text (default) | html | md | json   (today: text, md, json)
  -o, --out <file>       Write to a file ("-" for stdout; html defaults to vibe-receipt.html)
      --repo <dir>       Repository to cross-check (default: the session's cwd)
      --no-git           Skip the git working-tree cross-check
      --open             Open the HTML receipt in your browser
      --share            Redact usernames, absolute paths, emails and prompts for sharing
      --include-prompts  With --share, keep prompt text (usernames/paths still redacted)
      --fail-on <level>  Exit 2 when the verdict reaches "review" or "flagged"
      --verify <file>    Verify the SHA-256 seal of an exported JSON receipt
      --date <date>      With today: local date to summarize (YYYY-MM-DD, default today)
      --no-color         Disable ANSI colors
      --demo [agent]     Analyze a bundled synthetic demo session: claude (default) or codex
  -v, --version          Print version
  -h, --help             Show help
```

Exit codes: `0` success, `1` usage/runtime error, `2` `--fail-on` threshold reached or `--verify` failed.

### Opening the receipt (`--open`)

`--open` applies to `--format html` and is best-effort:

- **Windows**: launches `explorer.exe` with the output path as a single argument (never through `cmd.exe`), so spaces, `&` and `^` in the path are not interpreted as shell syntax. Verified on Windows 11 with paths containing spaces and `&`.
- **macOS**: runs `open <file>`.
- **Linux**: runs `xdg-open <file>` (from `xdg-utils`). If it is missing, the CLI prints the path to open manually.
- If the browser cannot be launched, the receipt is still written and the CLI prints its path; `--open` never changes the exit code.

### A 30-second demo

![vibe-receipt demo: terminal receipt, HTML receipt and the Codex demo](docs/demo.gif)

*A 17-second GIF rendered from the real `--demo` output, the generated HTML receipt and `--demo codex` (synthetic fixtures only — no real paths, usernames or prompts).*

```bash
node bin/vibe-receipt.js --demo
node bin/vibe-receipt.js --demo --format html --out demo.html --open
node bin/vibe-receipt.js --demo codex
node bin/vibe-receipt.js --demo --format json --out demo.json
node bin/vibe-receipt.js --verify demo.json
```

Two rendered examples are committed: [`examples/demo-receipt.html`](examples/demo-receipt.html) (Claude Code, flagged) and [`examples/demo-codex-receipt.html`](examples/demo-codex-receipt.html) (Codex, verified).

### Daily summary (`vibe-receipt today`)

`vibe-receipt today` analyzes every Claude Code, Codex and Aider session whose transcript file
was last modified on the given local date (default: today) and prints one table of verdicts and
blockers. It is transcript-only: Git working trees are not inspected.

```console
$ vibe-receipt today --demo
DAILY RECEIPT — 2026-12-27
2 sessions · 1 verified · 0 review · 1 flagged · 3 blockers

VERDICT   AGENT        SESSION   TESTS  TITLE
FLAGGED   claude-code  7f3c1a2b  -      Fix cart total rounding bug
    ! [HIGH] Tests claimed passing, but no test command was run
    ! [MED] Claimed change to src/tax.js has no matching tool call
    ! [MED] Edits were not followed by any verification command
    cwd: /home/demo/acme-api
VERIFIED  codex        3d0c8b1e  passed Add a coupon code validation helper in src/coupon.js with tests.
    cwd: /home/demo/acme-api
```

- Blockers are `high` and `medium` flags; `--format md` renders a table plus a blocker list,
  `--format json` (`schema: vibe-receipt/today/v1`) is meant for scripts.
- `--date YYYY-MM-DD` picks another local day; `--fail-on review|flagged` exits `2` when any
  session on that day reaches the threshold, so it can gate a scheduled job.
- `--demo` summarizes the two bundled synthetic fixtures.

### CI and pre-push examples

Copy-ready examples live in [`examples/`](examples/README.md): a minimal GitHub Actions workflow
and POSIX/PowerShell pre-push hooks. The same page lists **when not to block CI** — most
importantly, when no transcript is available to the job, when using `--fail-on review` on every
push, and never with unredacted real transcripts.

## What it checks

All checks are deterministic and every finding cites the evidence it was based on.

**Claims vs evidence**

- Tests claimed passing, but no test command ran — **high**
- Tests claimed passing, but the last test run failed — **high**
- Tests passed before the final edit — **medium**
- Commit / push / PR claimed, checked per action: a push claim needs `git push`, a commit claim needs `git commit`, a PR claim needs `gh pr create` — **medium / high** when missing or failed
- Agent admitted something is still failing / could not be fixed, with no later passing verification — **medium** (a later passing test, lint or build command resolves it)
- File change claimed for a path no edit/write tool call touched — **medium**

**Risk signals**

- Force push, destructive `git reset --hard` / `git clean -f`, disk wipe commands, `DROP TABLE`, remote scripts piped to a shell, `sudo`, `chmod 777`, package publishes — **high / medium**
- Writes or edits outside the project directory — **high**
- Credential-like strings (`sk-…`, `ghp_…`, `AKIA…`, private keys) in commands, output or messages — **high**, and the value is redacted everywhere in the receipt
- Edits never followed by a test, lint, type-check or build command — **medium**
- The last verification command failed — **medium**
- Repeatedly failing identical command (≥3×) — **low**
- Recursive `rm -rf` (escalates to **high** for `/`, `~`, drive roots) — **low / high**

**Git working-tree cross-check**

- Merges on-disk changes (`git status`, `git diff --numstat`) with files touched in the transcript (`M`, `??`, `+added/−deleted`)
- Flags changed files on disk that the session never touched — **low** (they may predate the session)
- Flags a branch mismatch between transcript and repository and skips disk comparison — **low**

**Verdict**

- `VERIFIED` — no high or medium findings
- `REVIEW` — at least one medium finding
- `FLAGGED` — at least one high finding
- `evidenceScore` = `100 − 25×high − 10×medium − 3×low` (minimum 0) — a quick heuristic, not a scientific metric

## Supported transcripts

| Agent | Location | Notes |
| --- | --- | --- |
| Claude Code | `~/.claude/projects/<encoded-cwd>/<session>.jsonl` | Detects `user` / `assistant` events, tool calls and results, usage and `cost-state` totals |
| Codex CLI | `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl` | Detects `session_meta`, `turn_context`, messages, `shell` calls, `apply_patch`, token totals |
| Codex desktop | Same rollout layout | The desktop client may store tool arguments as `encrypted_content`. Calls are counted and reported as opaque, but their inputs cannot be checked |
| Aider | `.aider.chat.history.md` in the repository root | Markdown history: `# aider chat started at …` header, `> ` user turns, `#### ` assistant turns, fenced `diff` / `bash` / whole-file blocks. Diffs become edit mutations, shell blocks become commands with **unknown** results (the history does not store exit codes), and per-event times are reconstructed one second apart from the header time |

`--list` scans the Claude Code and Codex stores plus `.aider.chat.history.md` in the current
directory. Without a path argument, `vibe-receipt` picks the newest session whose recorded `cwd`
matches the current directory (or an ancestor/descendant), including Claude Code's encoded
project-directory fallback and the Aider history file. OpenCode is not supported yet; see
[`docs/opencode-decision.md`](docs/opencode-decision.md) for the written decision and
[`docs/opencode-sqlite-notes.md`](docs/opencode-sqlite-notes.md) for the observed SQLite schema.

## Performance

Transcripts are streamed from disk with a fixed 1 MB buffer (`src/parse/stream.js`) instead of being read as one string, so a 50 MB+ session does not require a 50 MB string plus a line array. Lines longer than 32 MB are skipped with a parse warning, and files above 256 MB are still rejected with a clear error. Parsed tool outputs remain in memory while analyzing, so memory grows with the session content.

`npm run bench` generates synthetic data in the OS temp directory and measures both paths. Representative run (Windows 11, Node 24.18.0, AMD Ryzen 9 7945HX, local SSD):

```text
Synthetic Claude transcript: 60.1 MB · 13,475 tool calls
  parseSessionFile: 460 ms (131 MB/s) · heap +95.2 MB
  analyzeSession:   1.8 s · verdict verified

Synthetic session store: 2,000 sessions across 29 project dirs
  listSessions(limit=20): 58 ms
  findLatestSessionForCwd (recent project): 35 ms
  findLatestSessionForCwd (match is the oldest of 2,000): 2.8 s
```

`listSessions` stats every session file, sorts by mtime, and only reads transcript headers for the sessions it returns. Auto-discovery reads headers newest-first and stops at the first matching `cwd`; the worst case (your session is older than every other session in the store) scans all headers. Run `node bench/benchmark.js --mb=20 --sessions=500` for a smaller check.

## Privacy and security

- **Local only.** The tool reads transcript files and runs read-only `git` commands. It never makes network requests.
- **Generated HTML is self-contained.** No scripts, no external assets, a strict `Content-Security-Policy` (`default-src 'none'`), and every transcript string is HTML-escaped.
- **Secrets are redacted deep.** Credential-like matches are masked in every rendered section and in the JSON receipt, not just in the flag that reports them.
- **Share mode (`--share`).** Produces a copy with usernames, home directories, absolute paths, email addresses and secrets replaced by placeholders (`<project>`, `<path>/file.js`, `<home>`, `<user>`, `<email>`). Prompt text and the session title are hidden by default; add `--include-prompts` to keep them (paths and usernames are still redacted). Relative paths such as `src/cart.js` stay readable. Share mode recomputes the seal for the redacted copy, so its digest differs from the private original. It is a safety net, not a guarantee — read the output before posting.
- **Seal, not signature.** `--verify` recomputes a SHA-256 digest over the canonical JSON. It catches accidental edits; it cannot stop someone from forging a new receipt. Treat it as tamper-evidence, not proof of authorship.
- **Review before sharing.** A transcript can contain proprietary code, prompts, paths and secrets. The HTML footer says so, too. For bug reports, follow the [desensitized sample checklist](docs/desensitized-samples.md).

## Limitations

Read these before trusting a `VERIFIED` badge.

- This is **heuristic evidence**, not proof of correctness. Claim detection uses sentence patterns (English and Chinese). Unusual phrasing can be missed, and a truthful summary that never mentions tests is simply not checked.
- A `PASS` for a test run is inferred from the tool result's error flag and common failure markers (Jest/Vitest/Mocha summaries, Node's spec reporter `✖` / `ℹ fail`, Go `--- FAIL:`, pytest `FAILED`, RSpec `N failures`, Cargo `test result: FAILED`, `npm ERR!`, Python tracebacks, `error TSxxxx:`). If your test runner prints an unrecognized failure format, the result may be classified as passed or unknown.
- Only the direct transcript is inspected. Commands that hide work inside scripts, Makefiles, subagents or encrypted desktop payloads cannot be verified.
- The git cross-check sees the repository **now**, not at session end. If you committed, amended or switched branches afterwards, line counts and drift flags reflect the current tree. A branch mismatch is reported and skips the disk comparison.
- Token counts and cost appear only when the transcript records them (Claude Code `message.usage` / `cost-state`; Codex `token_count`). Costs are whatever the agent reported; they are not recomputed from a pricing table.
- The CI workflow runs the suite on Node 18, 20 and 22 across Ubuntu and Windows (Actions pinned to commit SHAs). macOS was verified locally and in earlier CI runs, then dropped from the hosted matrix after GitHub repeatedly cancelled the macOS runner before it started on this account. Cursor, Windsurf, OpenCode and other agent formats are not supported yet. The Codex desktop app encrypts tool arguments; the Codex CLI does not.
- Aider history is Markdown, not structured JSONL: it records the session start time and message order but no per-message timestamps or command exit codes. Aider edits and shell blocks are extracted from fenced code blocks; a shell command's result is therefore `unknown`, and a "tests pass" claim in an Aider session shows up as *unconfirmed* rather than *supported*.

Found a false positive or a missed claim pattern? Open an issue with a redacted transcript snippet — those make excellent regression tests.

## Development

```bash
node --test          # 73 tests (one POSIX-only test is skipped on Windows), no dependencies
npm run bench        # synthetic 60 MB transcript + 2,000-session store benchmark
npm run demo         # terminal receipt
npm run demo:html    # examples/demo-receipt.html
```

The codebase is plain ESM with no build step:

```text
bin/vibe-receipt.js      CLI entry point
src/cli.js               Argument parsing, session selection, output
src/parse/claude.js      Claude Code JSONL parser
src/parse/codex.js       Codex rollout JSONL parser
src/parse/stream.js      Bounded-memory line streaming for large transcripts
src/parse/index.js       Format detection, session discovery
src/analyze.js           Claim checks, risk rules, git cross-check, digest
src/share.js             Share-mode redaction (usernames, paths, prompts, secrets)
src/git.js               Read-only working-tree inspection
src/render/              Terminal, HTML and Markdown renderers
fixtures/                Synthetic demo sessions (clearly not real user data)
bench/                   Zero-dependency benchmark (large transcript + session store)
test/                    Unit, integration and CLI tests
```

Contributions are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md) and the [changelog](CHANGELOG.md).

## License

[MIT](LICENSE) © 2026 xuange-hu
