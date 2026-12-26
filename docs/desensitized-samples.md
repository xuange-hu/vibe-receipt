# Collecting a desensitized real-session sample

Real transcripts are the best source of false positives and missed claims — but they are also full of
credentials, prompts, usernames and proprietary paths. This checklist keeps only the **shape** of a
session so it can be attached to an issue or turned into a regression test.

Never commit a raw transcript to this repository. Use the synthetic fixtures under `fixtures/` or a
test-local fixture built with `test/helpers.js`.

## 1. Pick the smallest session that shows the problem

- Prefer a session where the receipt is wrong or a check is missing.
- Note `vibe-receipt --version`, Node version, OS and agent (Claude Code or Codex CLI/desktop).
- Note the expected verdict/flag and the actual one.

## 2. Copy the transcript to a scratch directory outside the repository

```bash
mkdir -p ~/vr-scratch
cp ~/.claude/projects/<project>/<session>.jsonl ~/vr-scratch/session.jsonl
# or
cp ~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl ~/vr-scratch/session.jsonl
```

## 3. Replace sensitive values (checklist)

Work through every line and replace, keeping the JSON structure intact:

- [ ] **Usernames**: `/home/<user>/...` → `/home/demo/...`; `C:\Users\<user>\...` → `C:\Users\demo\...`
- [ ] **Machine / host names**: `hostname`, `COMPUTERNAME`, internal DNS names → `demo-host`
- [ ] **Project paths**: keep only the last one or two segments, e.g. `/home/demo/acme-api/src/cart.js`
- [ ] **Prompts and assistant text**: replace business details with a generic task; keep the exact
      claim sentence pattern you want covered (e.g. `"All 12 tests pass."`)
- [ ] **Secrets and tokens**: replace with an obvious placeholder such as `sk-example-placeholder...`
      (`vibe-receipt` intentionally does not redact strings containing `example`/`placeholder`, so
      placeholder tests still exercise detection separately)
- [ ] **Environment dumps, cookies, auth headers, connection strings**: delete the line or replace
      the value
- [ ] **Email addresses, IPs, customer names, ticket IDs**: replace with `user@example.com`,
      `192.0.2.10`, `ACME-123`
- [ ] **Git remotes and branch names**: replace private repo names with `acme-api`
- [ ] **Session IDs / UUIDs**: replace with a fixed UUID (e.g. `7f3c1a2b-...`)
- [ ] **Command output**: keep only the lines that show the failure/success format
      (e.g. `Tests: 1 failed, 2 passed`); delete unrelated output

## 4. Verify the redacted sample

```bash
# 1. Confirm the file is valid JSONL and the parser still understands it
node bin/vibe-receipt.js ~/vr-scratch/session.jsonl --no-git --format json > /dev/null

# 2. Run in share mode and read the output before pasting anything
node bin/vibe-receipt.js ~/vr-scratch/session.jsonl --no-git --share --format md

# 3. Grep for leftovers (adjust names to your machine)
grep -niE "your-user|your-company|your-project|@your-domain|sk-[a-z0-9]{20}" ~/vr-scratch/session.jsonl
```

- [ ] `--format json` succeeds (no parse errors you did not intend)
- [ ] `--share` output contains no real username, absolute path, secret or prompt text
- [ ] Manual grep finds nothing sensitive

## 5. Share or turn it into a test

- **Issue**: paste only the minimal excerpt (2–5 JSONL lines) or attach the redacted file. State what
  you expected and what happened.
- **Regression test**: add a small `makeSession({...})` case in `test/` (or a minimal JSONL fixture)
  that reproduces the miss/false positive, and reference the issue in the test name.

## What never to include

- Real API keys, tokens, cookies or private keys (even if `vibe-receipt` redacts them in output).
- Full prompts or assistant messages containing proprietary code, customer data or personal data.
- Absolute paths that reveal your username, employer or internal directory layout.
- Unredacted `.env` contents, CI logs, database connection strings or internal URLs.
