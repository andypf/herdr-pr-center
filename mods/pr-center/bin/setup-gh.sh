#!/bin/sh
# Installs (or updates) the GitHub CLI and logs it in, for herdr-pr-center, on macOS and Linux
# (WSL too). The panel's setup card starts it in a Herdr tab on this computer, so everything it
# does, and any sudo password it asks for, happens in plain sight:
#
#   sh setup-gh.sh <brew|port|apt|dnf|yum|pacman|zypper|apk>
#
# Distribution packages of gh can be years old (too old for `gh auth status --json`): apt, yum
# and zypper (when its own repositories have none) use GitHub's repository, cli.github.com/packages.
# Keep the commands in step with INSTALL in core.js.

set -eu

pm=${1:-}
PATH="$PATH:/opt/homebrew/bin:/usr/local/bin:/opt/local/bin:/home/linuxbrew/.linuxbrew/bin"
export PATH

say() { printf '\n\033[1;36m%s\033[0m\n' "$*"; }
fail() { printf '\n\033[1;31m%s\033[0m\n' "$*" >&2; exit 1; }
# As root when needed: sudo asks in this tab.
root() { if [ "$(id -u)" = 0 ]; then "$@"; else sudo "$@"; fi; }

repo_rpm=https://cli.github.com/packages/rpm/gh-cli.repo

apt_repo() {
  keyring=/etc/apt/keyrings/githubcli-archive-keyring.gpg
  key=https://cli.github.com/packages/githubcli-archive-keyring.gpg
  root mkdir -p -m 755 /etc/apt/keyrings
  if command -v curl > /dev/null 2>&1; then
    curl -fsSL "$key" | root tee "$keyring" > /dev/null
  else
    command -v wget > /dev/null 2>&1 || { root apt-get update && root apt-get install -y wget; }
    wget -qO- "$key" | root tee "$keyring" > /dev/null
  fi
  root chmod go+r "$keyring"
  echo "deb [arch=$(dpkg --print-architecture) signed-by=$keyring] https://cli.github.com/packages stable main" |
    root tee /etc/apt/sources.list.d/github-cli.list > /dev/null
}

had=no
command -v gh > /dev/null 2>&1 && had=yes
if [ "$had" = yes ]; then
  say "PR Center: updating the GitHub CLI with $pm"
else
  say "PR Center: installing the GitHub CLI with $pm"
fi

case $pm in
  brew)
    if [ "$had" = yes ]; then brew upgrade gh || true; else brew install gh; fi
    ;;
  port)
    root port selfupdate || true
    if [ "$had" = yes ]; then root port upgrade gh || true; else root port install gh; fi
    ;;
  apt)
    apt_repo
    root apt-get update
    root apt-get install -y gh
    ;;
  dnf)
    if ! root dnf install -y gh; then
      root dnf install -y 'dnf-command(config-manager)' || true
      # dnf5 first, then dnf4's spelling.
      root dnf config-manager addrepo --from-repofile="$repo_rpm" 2> /dev/null ||
        root dnf config-manager --add-repo "$repo_rpm"
      root dnf install -y gh
    fi
    if [ "$had" = yes ]; then root dnf upgrade -y gh || true; fi
    ;;
  yum)
    root yum install -y yum-utils
    root yum-config-manager --add-repo "$repo_rpm"
    root yum install -y gh
    if [ "$had" = yes ]; then root yum update -y gh || true; fi
    ;;
  pacman)
    root pacman -S --needed --noconfirm github-cli
    ;;
  zypper)
    if ! root zypper --non-interactive install gh; then
      root zypper addrepo "$repo_rpm"
      root zypper --gpg-auto-import-keys refresh
      root zypper --non-interactive install gh
    fi
    if [ "$had" = yes ]; then root zypper --non-interactive update gh || true; fi
    ;;
  apk)
    root apk add --upgrade github-cli
    ;;
  *)
    fail "No supported package manager found ('$pm'). Install gh from https://cli.github.com, then click Check again."
    ;;
esac

command -v gh > /dev/null 2>&1 || fail "gh is still not found. Install it from https://cli.github.com, then click Check again."
gh --version

if ! gh auth status > /dev/null 2>&1; then
  say "PR Center: log in to GitHub (for GitHub Enterprise pick 'other')"
  gh auth login
fi

printf '\n\033[1;32m%s\033[0m\n' "Done. PR Center picks it up within a few seconds; this tab can be closed."
