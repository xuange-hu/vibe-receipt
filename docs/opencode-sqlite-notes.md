# OpenCode local store — schema reconnaissance (2026-12-27)

This note records what was **observed** on the author's machine by opening the database
read-only (`sqlite3` URI `mode=ro`). Nothing here is inferred from documentation or guessed;
no session content was copied into this repository.

## Files observed

| Path | Size | Notes |
| --- | --- | --- |
| `~/.local/share/opencode/opencode.db` | 17,227,776 bytes | main database |
| `~/.local/share/opencode/opencode.db-wal` | 8,792,112 bytes | write-ahead log, non-empty |
| `~/.local/share/opencode/opencode.db-shm` | 32,768 bytes | WAL shared-memory index |
| `~/.local/share/opencode/log/opencode.log` | — | logs `cli starting ... version=2.0.18` |
| `~/.local/share/opencode/shell/<hash>/*.out` | — | shell tool output files |

The local CLI reported version **2.0.18**; sessions in the database carry `session_v2.version`
values `2.0.18` and `2.6.7`, so the schema is shared across at least those versions.

## SQLite pragmas

- `journal_mode = wal`
- `page_size = 4096`
- `user_version = 0` (schema versioning is done by the `migration` table, not `user_version`)
- `migration` table: **80 rows**; the five most recent ids by insertion order:
  `20261220221803_clear_env_secret`, `20261218030000_session_doorbell`,
  `20261211112203_session_asset`, `20261210063519_automation_timeout`,
  `20261209191917_session_media_blobs`

## Tables that matter for a receipt

36 tables exist. The conversation-relevant ones:

### `session_v2` (2 rows on this machine)

Primary key `id TEXT`. Relevant columns:
`project_id`, `workspace_id`, `parent_id`, `fork_session_id`, `slug`, `directory`, `path`,
`title`, `version`, `share_url`, `summary_additions`, `summary_deletions`, `summary_files`,
`summary_diffs`, `metadata`, `cost REAL`, `tokens_input`, `tokens_output`, `tokens_reasoning`,
`tokens_cache_read`, `tokens_cache_write`, `revert`, `permission`, `agent`, `model`,
`time_created`, `time_updated`, `time_idle`, `time_viewed`, `idle_outcome`, `time_compacting`,
`time_archived`, `time_suspended`, `resume_attempts`, `time_busy`, `doorbell`.

### `session_message` (61 rows)

Primary key `id TEXT`; columns `session_id`, `type`, `seq`, `time_created`, `time_updated`,
`data TEXT` (JSON). Observed `type` distribution: `assistant` 33, `idle` 13, `user` 13,
`model-switched` 2. Indexed by `(session_id, seq)` and `(session_id, time_created, id)`.

### `session_part` (71 rows)

Composite primary key `(message_id, ordinal)`; columns `session_id`, `type`, `call_id`,
`time_created`, `time_updated`, `data TEXT` (JSON). Observed `type` distribution:
`reasoning` 27, `text` 20, `tool` 24.

### `project` (3 rows)

`id`, `worktree`, `vcs`, `name`, `icon_url`, `time_created`, `time_updated`, `time_active`,
`commands`, `time_archived`, … — maps `session_v2.project_id` to the working directory.

### Other tables (not read for conversation content)

`account`, `account_state`, `artifact`, `automation`, `blob`, `blob_ref`, `blob_ref_v2`,
`blob_v2`, `codemode_repl_blob`, `codemode_repl_blob_ref`, `codemode_repl_session`,
`control_account`, `credential`, `env_secret`, `event`, `event_sequence`,
`instruction_blob` (11 rows), `instruction_entry`, `instruction_state` (2 rows), `job`, `kv`
(4 rows), `machine`, `permission`, `project_directory`, `session_asset`, `session_inbox`,
`space` (1 row), `workspace`, `worktree`.

## Open questions for a future OpenCode adapter

1. Exact JSON shape of `session_message.data` for `user` / `assistant` rows, and of
   `session_part.data` for `text` / `tool` rows (tool name, input, output, error flag).
   A real exported sample is needed; the live database was not exported into this repository.
2. Whether `session_part.type = 'tool'` stores both the call and the result, or whether results
   live in `session_asset` / `blob_v2` / the `shell/<hash>/*.out` files.
3. How `reasoning` parts should be treated (ignored like Claude thinking blocks, or surfaced).
4. Whether OpenCode offers an official JSON/JSONL export command that would avoid reading
   SQLite directly (the CLI was not on `PATH` during this reconnaissance, so this was not tested).
5. How often the schema changes: 80 migrations up to 2026-12-20, including a table rename to
   `session_v2` and a separate `session_message` / `session_part` split — an adapter must
   pin a schema version range and fail clearly outside it.
