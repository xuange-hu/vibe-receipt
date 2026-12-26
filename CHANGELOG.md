# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/).

## [Unreleased]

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
