# Contributing to vibe-receipt

Thanks for wanting to make agent work more verifiable. Bug reports with redacted transcripts are as valuable as code.

## Ground rules

- **No runtime dependencies.** The CLI must stay installable with just Node.js 18+ and no `npm install` step.
- **Deterministic checks only.** No network calls, no LLM calls, no telemetry.
- **Evidence first.** Every flag must cite the transcript text or command that triggered it.
- **Escape everything.** Transcript content is untrusted input. Any new renderer output must be HTML-escaped and secret-scrubbed.
- **Do not commit real session logs.** Use synthetic fixtures under `fixtures/` or new test-local fixtures.

## Development

```bash
git clone https://github.com/xuange-hu/vibe-receipt.git
cd vibe-receipt
node --test
node bin/vibe-receipt.js --demo
```

There is no build step. Source lives in `src/`, tests in `test/`.

If you change the HTML report, also refresh the committed demo:

```bash
npm run demo:html
```

## Good first contributions

- A claim phrasing that was missed, with a minimal redacted JSONL snippet added to `test/`
- A new high-confidence secret pattern (with a placeholder test so fake examples are not flagged)
- A read-only risk rule with a clear suggestion (avoid rules that fire on routine commands)
- Support for another local agent transcript format (first open an issue with a sample shape)
- Documentation fixes, especially in [README.zh-CN.md](README.zh-CN.md)

## Pull requests

1. Keep changes focused; one behavior per PR.
2. Add or update tests. Run `node --test` locally — CI runs on Ubuntu and Windows with Node 18, 20 and 22 (the macOS runner is disabled on this account; macOS is verified locally).
3. Update [CHANGELOG.md](CHANGELOG.md) under `Unreleased` for user-visible changes.
4. Do not bump the version in `package.json`; maintainers do that at release time.

## Reporting issues

Use the bug report template if available, and include:

- `vibe-receipt --version`, Node version and OS
- Whether the session came from Claude Code or Codex (CLI or desktop)
- The expected and actual verdict/flag
- A **redacted** transcript excerpt (never paste real keys, prompts or proprietary code) — see
  [docs/desensitized-samples.md](docs/desensitized-samples.md) for a step-by-step checklist

Security issues: please follow [SECURITY.md](SECURITY.md) instead of opening a public issue.
