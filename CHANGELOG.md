# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/).

## [Unreleased]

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
