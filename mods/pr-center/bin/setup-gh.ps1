# Installs (or updates) the GitHub CLI and logs it in, for herdr-pr-center, on Windows. The
# panel's setup card starts it in a Herdr tab on this computer, so everything it does happens in
# plain sight:
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File setup-gh.ps1 -Manager <winget|scoop|choco>
#
# Keep the commands in step with INSTALL in core.js.

param([ValidateSet("winget", "scoop", "choco")][string]$Manager = "winget")

function Say($text, $color = "Cyan") { Write-Host ""; Write-Host $text -ForegroundColor $color }

# This shell's PATH is from before the install: read it again, then look where installers put gh.
function Find-Gh {
  $env:Path = [Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [Environment]::GetEnvironmentVariable("Path", "User")
  $cmd = Get-Command gh -ErrorAction SilentlyContinue
  if ($cmd) { return $cmd.Source }
  foreach ($p in @(
      "$env:ProgramFiles\GitHub CLI\gh.exe",
      "$env:LOCALAPPDATA\Microsoft\WinGet\Links\gh.exe",
      "$env:USERPROFILE\scoop\shims\gh.exe",
      "$env:ProgramData\chocolatey\bin\gh.exe")) {
    if (Test-Path $p) { return $p }
  }
  return $null
}

$had = Find-Gh
if ($had) { Say "PR Center: updating the GitHub CLI with $Manager" } else { Say "PR Center: installing the GitHub CLI with $Manager" }

$agree = @("--accept-package-agreements", "--accept-source-agreements")
switch ($Manager) {
  # winget upgrade fails when there is nothing newer; what counts is that gh is there after.
  "winget" { if ($had) { winget upgrade --id GitHub.cli -e --source winget @agree } else { winget install --id GitHub.cli -e --source winget @agree } }
  "scoop"  { if ($had) { scoop update gh } else { scoop install gh } }
  "choco"  { if ($had) { choco upgrade gh -y } else { choco install gh -y } }
}

$gh = Find-Gh
if (-not $gh) {
  Say "gh is still not found. Install it from https://cli.github.com, then click Check again." "Red"
  exit 1
}
& $gh --version

& $gh auth status *> $null
if ($LASTEXITCODE -ne 0) {
  Say "PR Center: log in to GitHub (for GitHub Enterprise pick 'other')"
  & $gh auth login
}

Say "Done. PR Center picks it up within a few seconds; this tab can be closed." "Green"
