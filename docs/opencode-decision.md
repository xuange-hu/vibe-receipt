# Decision: OpenCode support (2026-12-27)

**Status:** Not supported in this release. Aider Markdown history was implemented instead
(`src/parse/aider.js`, `test/aider.test.js`). OpenCode is revisited when one of the unblocking
conditions below is met.

## Question

Can `vibe-receipt` read OpenCode sessions on Node 18/20 with **zero runtime dependencies**
(no native modules, no external binaries, no network), given that OpenCode stores sessions in
SQLite (`opencode.db`, WAL mode) as observed in
[opencode-sqlite-notes.md](opencode-sqlite-notes.md)?

## Findings

1. **No built-in SQLite in the supported Node range.** `package.json` declares `engines.node >= 18`
   and CI runs Node 18, 20 and 22. Node 18 and 20 ship no SQLite module; `node:sqlite` only exists
   from Node 22.5 (experimental) and is still flagged in later 22.x releases. Reading the file
   on Node 18/20 would therefore require either a native dependency (`better-sqlite3`,
   `node:sqlite` shim), the `sqlite3` CLI (an external binary; present on this machine but not
   guaranteed on users' machines), or a hand-written SQLite B-tree + WAL reader in JavaScript.
2. **A hand-written reader is disproportionate.** The database uses WAL with a non-empty
   `-wal` file (8.8 MB next to a 17.2 MB main file). Correct reads need WAL frame replay, WAL
   index checksums and B-tree parsing, plus tolerance for 80 schema migrations and a table
   layout (`session_v2` / `session_message` / `session_part`) that changed within the observed
   version range (2.0.18 → 2.6.7). That is a large, fragile surface for a zero-dependency tool
   whose core promise is "read a local transcript and check claims".
3. **No verified official export path yet.** OpenCode's CLI was not on `PATH` during
   reconnaissance (`opencode` command missing; the background service log shows `opencode serve
   --service`), so an `opencode export` / `opencode session` command could not be confirmed.
   The documented shape of `session_message.data` and `session_part.data` is also unverified:
   no exported sample was available to test against.
4. **Aider is readable today with the same guarantees.** Aider writes a plain Markdown file
   (`.aider.chat.history.md`) inside the repository: header timestamp, `> ` user turns,
   `#### ` assistant turns, and fenced `diff` / `bash` / whole-file blocks. That is readable
   with the existing streaming line reader and no dependencies, and it adds a real third agent
   to the supported list now.

## Decision

- Ship **Aider** support now (parser, tests, CLI discovery, docs).
- Do **not** add OpenCode support until a zero-dependency path exists. Specifically, revisit when
  **any** of these holds:
  - the minimum Node version can be raised to one with a stable built-in `node:sqlite`
    (Node ≥ 22.5, ideally ≥ 24 LTS) **and** a real exported session sample confirms the
    `session_message.data` / `session_part.data` JSON shapes; or
  - OpenCode provides an official, stable JSON/JSONL export that can be streamed like the
    Claude Code / Codex transcripts (a sample export would be added as a fixture after
    desensitization per [desensitized-samples.md](desensitized-samples.md)); or
  - a separate optional adapter is acceptable (e.g. a user-run `opencode export` → JSONL step
    documented in the README), keeping `vibe-receipt` itself dependency-free.
- Any future OpenCode adapter must pin the schema version range it was tested against, read the
  database read-only, and fail with a clear "unsupported schema version" message instead of
  producing a partial receipt.

## Consequences

- README and `--help` now list Claude Code, Codex and Aider; OpenCode stays in "not supported yet"
  with this decision as the reference.
- The reconnaissance questions in [opencode-sqlite-notes.md](opencode-sqlite-notes.md) are the
  checklist for the next attempt.
