# Examples: CI and pre-push gates

`vibe-receipt` is a heuristic evidence checker. Use it to **surface** unverifiable claims and
risky commands for a human, not as a hard correctness gate on every push.

## Files

| File | Purpose |
| --- | --- |
| [`github-action.yml`](github-action.yml) | Minimal GitHub Actions workflow that analyzes one session transcript, uploads the receipt and fails on `flagged` |
| [`pre-push.sh`](pre-push.sh) | POSIX shell pre-push hook (Git Bash, macOS, Linux) |
| [`pre-push.ps1`](pre-push.ps1) | PowerShell pre-push hook (Windows) |

## When you should block CI

- A transcript is available to the job (committed as a desensitized fixture, or uploaded as a
  build artifact from the agent run), **and**
- the job is reviewing agent-produced changes, **and**
- you use `--fail-on flagged` (high-severity findings only: tests claimed passing when none ran
  or the run failed, force push, disk wipe, secrets in the transcript, writes outside the project).

## When you should NOT block CI

- **No transcript in CI.** GitHub-hosted runners have no local Claude Code / Codex / Aider
  history. Without a session file the command has nothing to analyze; do not invent one.
- **`--fail-on review` on every push.** Medium findings include heuristics such as
  "tests passed before the final edit" or "file claimed but not touched by a tool call".
  Expect false positives on unusual phrasing or workflows that edit files outside tools.
  Keep `review` for a non-blocking report (`continue-on-error: true`) or a scheduled job.
- **Real, unredacted transcripts.** Never commit raw session logs. Commit only synthetic
  fixtures or transcripts redacted per [`docs/desensitized-samples.md`](../docs/desensitized-samples.md).
  For anything you publish, generate the receipt with `--share`.
- **Docs-only, dependency-bump or release-automation changes.** There is no agent claim to
  verify; running the check adds noise.
- **As the only test gate.** `vibe-receipt` checks what the agent *said* against what the
  transcript *records*. It does not replace running the project's actual tests and linters.

## GitHub Actions

Copy [`github-action.yml`](github-action.yml) into `.github/workflows/` and adjust:

- `SESSION_FILE`: path to the transcript artifact or committed fixture (JSONL, or
  `.aider.chat.history.md`).
- `--fail-on flagged`: keep `flagged` for blocking, switch to `review` only with
  `continue-on-error: true`.

The workflow pins `actions/checkout` and `actions/setup-node` to full commit SHAs and requests
`contents: read` only.

## pre-push hook

Copy the hook to `.git/hooks/pre-push` (POSIX) or `.git/hooks/pre-push` via Git Bash on Windows,
or wire the PowerShell version into your hook runner. Both scripts:

1. look for a session file (`VIBE_RECEIPT_SESSION`, or the latest session for the repository),
2. exit `0` silently when no session exists (so machines without an agent are never blocked),
3. print a Markdown receipt and exit non-zero only on `--fail-on flagged`.

Make it opt-in per repository by installing it yourself; `vibe-receipt` never installs hooks.
