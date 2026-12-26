#!/bin/sh
# vibe-receipt pre-push hook (POSIX: macOS, Linux, Git Bash on Windows).
# Install: cp examples/pre-push.sh .git/hooks/pre-push && chmod +x .git/hooks/pre-push
# Set VIBE_RECEIPT_SESSION to check a specific transcript; otherwise the newest session for
# this directory is used. Exits 0 silently when no session or no vibe-receipt is available.

if ! command -v vibe-receipt >/dev/null 2>&1; then
  exit 0
fi

run_receipt() {
  if [ -n "${VIBE_RECEIPT_SESSION:-}" ]; then
    vibe-receipt "$VIBE_RECEIPT_SESSION" --no-git --format md --fail-on flagged
  else
    vibe-receipt --no-git --format md --fail-on flagged
  fi
}

output=$(run_receipt 2>/dev/null)
status=$?

if [ "$status" -eq 2 ]; then
  printf '%s\n' "$output" >&2
  echo "vibe-receipt: high-severity findings in the latest session. Push with --no-verify to override." >&2
  exit 1
fi

exit 0
