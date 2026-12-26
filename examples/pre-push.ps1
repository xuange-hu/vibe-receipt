# vibe-receipt pre-push hook (Windows PowerShell).
# Install: copy to .git/hooks/pre-push.ps1 and call it from a .git/hooks/pre-push wrapper, e.g.
#   #!/bin/sh
#   exec powershell -NoProfile -ExecutionPolicy Bypass -File .git/hooks/pre-push.ps1
# Set VIBE_RECEIPT_SESSION to check a specific transcript; otherwise the newest session for
# this directory is used. Exits 0 silently when no session or no vibe-receipt is available.

$ErrorActionPreference = 'Continue'

$cmd = Get-Command vibe-receipt -ErrorAction SilentlyContinue
if (-not $cmd) { exit 0 }

$argsList = @()
if ($env:VIBE_RECEIPT_SESSION) { $argsList += $env:VIBE_RECEIPT_SESSION }
$argsList += @('--no-git', '--format', 'md', '--fail-on', 'flagged')

$output = & $cmd.Source @argsList 2>$null
$status = $LASTEXITCODE

if ($status -eq 2) {
  $output | Out-Host
  [Console]::Error.WriteLine('vibe-receipt: high-severity findings in the latest session. Push with --no-verify to override.')
  exit 1
}
exit 0
