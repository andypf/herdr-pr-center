# Installs (or updates) what herdr-pr-center needs, on Windows. The panel's onboarding starts it
# in a Herdr tab on this computer, so everything it does (and any Windows prompt it brings up)
# happens in plain sight:
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File setup.ps1 -Manager <winget|scoop|choco> -Install gh,git
#
# gh: the GitHub CLI, then `gh auth login` when it is not logged in yet. git: Git for Windows,
# which brings the sh the review workers run in. Keep the commands in step with INSTALL in core.js.

param(
  [ValidateSet("winget", "scoop", "choco")][string]$Manager = "winget",
  [string[]]$Install = @("gh")
)

# With -File, a list arrives as one "gh,git" string.
$Install = @($Install | ForEach-Object { $_ -split "," } | Where-Object { $_ })

function Say($text, $color = "Cyan") { Write-Host ""; Write-Host $text -ForegroundColor $color }

# This shell's PATH is from before the install: read it again, then look where installers put it.
function Find-Program($name, $places) {
  $env:Path = [Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [Environment]::GetEnvironmentVariable("Path", "User")
  $cmd = Get-Command $name -ErrorAction SilentlyContinue
  if ($cmd) { return $cmd.Source }
  foreach ($p in $places) { if (Test-Path $p) { return $p } }
  return $null
}

$items = @{
  gh = @{
    Title = "the GitHub CLI"; Winget = "GitHub.cli"; Package = "gh"
    Places = @("$env:ProgramFiles\GitHub CLI\gh.exe", "$env:LOCALAPPDATA\Microsoft\WinGet\Links\gh.exe",
      "$env:USERPROFILE\scoop\shims\gh.exe", "$env:ProgramData\chocolatey\bin\gh.exe")
  }
  git = @{
    Title = "Git for Windows (git and sh)"; Winget = "Git.Git"; Package = "git"
    Places = @("$env:ProgramFiles\Git\cmd\git.exe", "${env:ProgramFiles(x86)}\Git\cmd\git.exe",
      "$env:LOCALAPPDATA\Programs\Git\cmd\git.exe", "$env:USERPROFILE\scoop\shims\git.exe")
  }
}
$agree = @("--accept-package-agreements", "--accept-source-agreements")

# Set when gh is among the items: only then is it logged in at the end.
$gh = $null
foreach ($name in $Install) {
  $item = $items[$name]
  if (-not $item) { Say "Unknown item '$name' (gh or git)." "Red"; exit 1 }
  $had = Find-Program $name $item.Places
  if ($had) { Say "PR Center: updating $($item.Title) with $Manager" } else { Say "PR Center: installing $($item.Title) with $Manager" }
  switch ($Manager) {
    # winget upgrade fails when there is nothing newer; what counts is that it is there after.
    "winget" { if ($had) { winget upgrade --id $item.Winget -e --source winget @agree } else { winget install --id $item.Winget -e --source winget @agree } }
    "scoop"  { if ($had) { scoop update $item.Package } else { scoop install $item.Package } }
    "choco"  { if ($had) { choco upgrade $item.Package -y } else { choco install $item.Package -y } }
  }
  $found = Find-Program $name $item.Places
  if (-not $found) { Say "$name is still not found. Install it by hand, then click Check again." "Red"; exit 1 }
  & $found --version
  if ($name -eq "gh") { $gh = $found }
}

if ($gh) {
  & $gh auth status *> $null
  if ($LASTEXITCODE -ne 0) {
    Say "PR Center: log in to GitHub (for GitHub Enterprise pick 'other')"
    & $gh auth login
  }
}

Say "Done. PR Center picks it up within a few seconds; this tab can be closed." "Green"
