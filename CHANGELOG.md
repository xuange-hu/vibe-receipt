# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- **Aider Markdown history** (`.aider.chat.history.md`): new parser (`src/parse/aider.js`) reads the header timestamp, `> ` user turns, `#### ` assistant turns, and fenced `diff` / `bash` / whole-file blocks. Diffs and whole-file blocks become edit mutations; shell blocks become commands whose result is `unknown` (the history does not store exit codes); per-event times are reconstructed in message order from the header time. Auto-discovery and `--list` include the Aider history in the current directory, and `detectFormat`/`parseSessionFile` accept it. Tests: `test/aider.test.js`.
- **`vibe-receipt today`**: daily summary of every Claude Code, Codex and Aider session whose transcript was last modified on a local date (default today). Prints verdicts and blockers (`high`/`medium` flags) as text, Markdown or JSON (`schema: vibe-receipt/today/v1`); supports `--date YYYY-MM-DD`, `--fail-on review|flagged` and `--demo`. Transcript-only: Git is not inspected. Tests: `test/today.test.js`.
- **`examples/`**: minimal GitHub Actions workflow (`examples/github-action.yml`, actions pinned to commit SHAs), POSIX and PowerShell pre-push hooks, and `examples/README.md` documenting when a receipt gate should and should not block CI. Linked from both READMEs.
- **OpenCode research**: `docs/opencode-sqlite-notes.md` records the locally observed SQLite schema (WAL, 80 migrations, `session_v2` / `session_message` / `session_part`, row counts); `docs/opencode-decision.md` records the decision not to support OpenCode yet (no built-in SQLite on Node 18/20, unverified data shape) and the conditions for revisiting it.

### Changed

- `--list` and auto-discovery error messages now mention Aider; CLI help lists `today`, `--date` and Aider examples.

## [0.3.0] - 2026-12-26

### Added

- `--share` mode for posting a receipt in an issue or chat: usernames, home directories, absolute paths, email addresses and secrets are replaced with placeholders (`<project>`, `<path>/file.js`, `<home>`, `<user>`, `<email>`); relative paths stay readable. Prompt text and the session title are hidden by default; `--include-prompts` keeps them while still redacting usernames and paths. The seal is recomputed for the redacted copy, and HTML/Markdown/text outputs show a share-mode notice.
- Failure admissions: when the assistant says something is still failing or could not be fixed (`I couldn't get the tests to pass`, `the build is still broken`, `测试仍然失败`, `未能修复`, …), the receipt records a `failure` claim and raises a medium `failure-admitted-unresolved` flag unless a later passing test/lint/build command resolves it.
- `bench/benchmark.js` (`npm run bench`): zero-dependency benchmark for a synthetic 60 MB transcript and a 2,000-session store.
- `docs/desensitized-samples.md`: checklist for collecting and redacting real-session samples for bug reports and regression tests.
- A 17-second demo GIF (`docs/demo.gif`, 268 KB) rendered from the real `--demo` output, the generated HTML receipt and `--demo codex`.
- Windows/UNC path regression tests and multi-line compound command tests.

### Changed

- Commit/push claims are now checked per action: a push claim needs `git push`, a commit claim needs `git commit`, and a PR claim needs `gh pr create`; a commit no longer satisfies a push claim. Git global flags (`git -C`, `git -c`, `--no-pager`) and multi-line `git commit …\n git push` commands are recognized. More phrasings are covered (`I've pushed …`, `the changes are committed and pushed`, `Opened PR #12`, `Changes pushed to GitHub`, `已推送至远程`, `提交完成`, `PR 已创建`).
- Test runner failure detection now also covers Node's spec reporter (`✖`, `ℹ fail N`), Cargo `test result: FAILED`, `npm ERR!`, Python tracebacks, TypeScript `error TSxxxx:` and Vitest/Jest file summaries; clean `fail 0` summaries stay passing.
- Test/verification command detection handles `pnpm -C <dir> test`, `uv/poetry/pdm run pytest`, `tox`, `nox`, `hatch run test`, `bazel test`, `nx`/`turbo` test, `ruff format --check`, `shellcheck` and `golangci-lint`, including multi-line compound commands.
- Session listing (`--list` and auto-discovery) now stats all session files, sorts by mtime, and reads transcript headers lazily: `listSessions` only reads headers for the returned sessions, and auto-discovery stops at the first matching `cwd` instead of reading every header up front. Auto-discovery no longer ignores sessions beyond the newest 500.
- `--out -` now works as documented (write to stdout).
- The bundled Claude demo session has a title (`Fix cart total rounding bug`) so the screenshot and demo no longer show "(untitled session)".

### Fixed

- Windows drive paths (`C:\…`), UNC paths (`\\server\share\…`) and drive-letter case differences now normalize and compare identically on Windows, macOS and Linux (using `path.win32` for Windows-style paths), including `..` traversal and mixed-style comparisons. Claimed UNC paths are extracted and matched against edits.
- README now documents the `--open` behavior on Windows (`explorer.exe`), macOS (`open`) and Linux (`xdg-open`), including failure handling.

### Performance

- JSONL parsing is streamed synchronously through a fixed 1 MB buffer (`src/parse/stream.js`) instead of `readFileSync` + `split`, so 50 MB+ transcripts do not allocate a full-file string and line array. Lines over 32 MB are skipped with a parse warning; the 256 MB file limit remains.
- Measured locally (Windows 11, Node 24.18.0, Ryzen 9 7945HX): 60.1 MB synthetic transcript parsed in ~460 ms (~131 MB/s); `listSessions(limit=20)` over 2,000 sessions in ~58 ms; auto-discovery 35 ms for a recent project and ~2.8 s in the worst case (target session is the oldest of 2,000).

### Tests

- 67 automated tests (66 run on Windows; the POSIX-only path-alias test is skipped there), covering share-mode redaction, Windows/UNC paths, multi-line commands, batch-1 real-sample rules, streaming edge cases and large session stores.

## [0.2.1] - 2026-12-26

### Added

- Secret detection now also covers Stripe (`sk_live_`/`rk_live_`/test) keys, npm tokens, GitLab `glpat-` tokens, SendGrid API keys, and Slack `xoxs-` tokens; all are redacted in every output field.

### Changed

- Refreshed `docs/screenshot.jpg` from the 0.2.x demo receipt, and regenerated both demo HTML files for 0.2.1.

## [0.2.0] - 2026-12-24

### Added

- `--demo codex` (and explicit `--demo claude`) to run the bundled synthetic Codex session, which produces a `VERIFIED` receipt; `examples/demo-codex-receipt.html` is generated from it.
- Broader deterministic claim detection: "everything passes", "Tests: 42 passed", "I ran the tests and they all passed", "测试全绿", and passive commit/push claims such as "the branch has been pushed".
- More test/verification commands recognized: `python -m unittest`, `cargo nextest run`, `deno test`, `npx playwright test`, `mvn -q test`, `php artisan test`, `prettier --check`, `black --check`, `deno check`, and `format:check` scripts.
- README status badges (CI, Node 18+, zero dependencies).

### Changed

- Failure detection now also recognizes Go's `--- FAIL:` lines, pytest `FAILED ...` summary lines, and `N failure(s)` summaries (e.g. RSpec), while pass summaries such as `0 failures` stay passing.
- Claims that admit failures in the same sentence (e.g. "Tests: 42 passed, 1 failed") are excluded.
- README documents that `OpenCode` transcripts are not supported yet (current OpenCode stores sessions in a SQLite schema; adding it without a zero-dependency reader or verified fixtures would risk wrong results).
- Package contents now include `docs/` so the README screenshot resolves in packed artifacts.

### Fixed

- `normalizeRelPath` now resolves `..` segments before comparing an absolute path with the project root, so `/project/../outside` is no longer reported as an in-project path.
- Claude Code parser deduplicates repeated assistant text by timestamp value instead of `Date` object identity.
- `--demo` followed by an unknown agent name (e.g. `--demo gemini`) now fails with a clear usage error instead of being treated as a session filename.
- Secret scanning covers full tool outputs (previously only the first 60 KB of each output was scanned).
- Session files larger than 256 MB are rejected with a clear error instead of being read into memory.

### Security

- Markdown output escapes raw HTML in untrusted transcript fields (flag titles, details, paths, commands) so a permissive renderer cannot execute injected markup.
- On Windows, `--open` launches the receipt through `explorer.exe` with an argument array instead of `cmd /c start`, removing shell metacharacter interpretation from the output path.
- README documents the actual CI matrix (Ubuntu/Windows on Node 18/20/22; macOS verified locally and in earlier CI runs, then dropped after GitHub cancelled the macOS runner before start).

### CI

- Matrix runs Node 18/20/22 on Ubuntu and Windows; the macOS runner was dropped on this account after GitHub cancelled it before start (Node 18 is EOL).
- Actions are pinned to commit SHAs, and a `concurrency` group cancels stale runs on the same ref instead of piling up.

## [0.1.1] - 2026-12-24

### Fixed

- Auto-discovery of the latest session for the current directory on macOS. A child process can report a physical path under `/private/var/...` while the Claude Code project directory is encoded from the symlinked `/var/...` path; cwd matching now compares equivalent path aliases (resolved path, `realpath`, and macOS `/private` aliases) for both transcript cwd fields and encoded project directory names. Found by the first macOS GitHub Actions run.

### Tests

- 42 automated tests (41 run on Windows; the POSIX-only path-alias test is skipped there). All passing locally and on Ubuntu/Windows CI for Node 18/20/22.

## [0.1.0] - 2026-12-23

First public release.

### Added

- Zero-dependency Node.js CLI (`vibe-receipt`) that turns Claude Code and Codex JSONL transcripts into an itemized receipt.
- Deterministic claim checks: tests claimed without a test run, tests failed after being claimed, tests run before the final edit, commit/push claims without a matching command, file-change claims without an edit/write tool call.
- Risk signals: force push, destructive git commands, remote scripts piped to a shell, disk/DB wipes, `sudo`, `chmod 777`, publishes, recursive deletes, writes outside the project directory, credential-like strings (redacted in all output), edits never verified, failing final verification, retry loops, opaque encrypted tool calls.
- Read-only git working-tree cross-check (`status --porcelain -z`, `diff --numstat`) with disk drift and branch mismatch reporting.
- Four renderers: terminal text, standalone HTML receipt (no scripts, strict CSP, mobile-friendly), Markdown for PR comments, and canonical JSON.
- `--list` session discovery across `~/.claude/projects` and `~/.codex/sessions`, plus automatic matching for the current directory.
- SHA-256 receipt seal with `--verify` and `--fail-on review|flagged` for CI/pre-push usage.
- Synthetic demo sessions for Claude Code and Codex (`--demo`).
- 41 automated tests covering parsers, analysis rules, git integration, CLI behavior and XSS escaping, plus CI on Linux/macOS/Windows with Node 18/20/22.

### Known limitations

- Claim detection is heuristic and pattern-based (English and Chinese).
- Only direct tool calls in the transcript are inspected.
- Codex desktop app tool calls can be encrypted and are reported as opaque.
- Not published to npm yet; use clone + `npm link`.
