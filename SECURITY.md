# Security Policy

## Supported versions

| Version | Supported |
| --- | --- |
| 0.1.x | Yes |

## Reporting a vulnerability

Please report security issues privately through GitHub's **Report a vulnerability** button under the repository's Security tab (Security Advisories), not in a public issue.

Include the version, a description of the impact, and a minimal reproduction if possible. Please redact any real credentials or private transcript content.

## Threat model

`vibe-receipt` is designed to process **untrusted transcript content** safely:

- **No network access.** The CLI never opens sockets. Generated HTML has no scripts and no external resources, and sets `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; img-src data:`.
- **Output escaping.** Every dynamic value in HTML is escaped; terminal output strips ANSI escape sequences, control characters and bidi/zero-width characters from transcript text.
- **Secret redaction.** High-confidence credential patterns are masked in every field of the receipt before it is rendered or hashed.
- **Read-only.** Session files are opened read-only; git is invoked only with read-only commands (`rev-parse`, `status`, `diff`).
- **No secret exfiltration in tests or CI.** Fixtures are synthetic; no real session logs are committed.

### Non-goals

- The receipt **digest is not a signature**. `--verify` detects accidental modification of an exported JSON receipt; it does not authenticate who created it.
- A `VERIFIED` verdict is not a security guarantee or a correctness proof. It means the deterministic checks found no evidence-backed concerns in the transcript.
- The tool does not sandbox or prevent an agent from running dangerous commands. It only reports them after the fact.
