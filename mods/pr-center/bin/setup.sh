#!/bin/sh
# Installs (or updates) what herdr-pr-center needs, on macOS and Linux (WSL too). The panel's
# onboarding starts it in a Herdr tab on this computer, so everything it does, and any sudo
# password it asks for, happens in plain sight:
#
#   sh setup.sh <brew|port|apt|dnf|yum|pacman|zypper|apk> <gh|git>...
#
# With gh among them it runs `gh auth login` at the end when gh is not logged in yet.
# Distribution packages of gh can be years old (too old for `gh auth status --json`): apt, yum
# and zypper (when its own repositories have none) use GitHub's repository, cli.github.com/packages.
# Keep the commands in step with INSTALL in core.js.

set -eu

pm=${1:-}
[ $# -gt 0 ] && shift
[ $# -gt 0 ] || set -- gh
PATH="$PATH:/opt/homebrew/bin:/usr/local/bin:/opt/local/bin:/home/linuxbrew/.linuxbrew/bin"
export PATH

say() { printf '\n\033[1;36m%s\033[0m\n' "$*"; }
fail() { printf '\n\033[1;31m%s\033[0m\n' "$*" >&2; exit 1; }
# As root when needed: sudo asks in this tab.
root() { if [ "$(id -u)" = 0 ]; then "$@"; else sudo "$@"; fi; }
has() { command -v "$1" > /dev/null 2>&1; }

repo_rpm=https://cli.github.com/packages/rpm/gh-cli.repo

apt_repo() {
  keyring=/etc/apt/keyrings/githubcli-archive-keyring.gpg
  key=https://cli.github.com/packages/githubcli-archive-keyring.gpg
  root mkdir -p -m 755 /etc/apt/keyrings
  if has curl; then
    curl -fsSL "$key" | root tee "$keyring" > /dev/null
  else
    has wget || { root apt-get update && root apt-get install -y wget; }
    wget -qO- "$key" | root tee "$keyring" > /dev/null
  fi
  root chmod go+r "$keyring"
  echo "deb [arch=$(dpkg --print-architecture) signed-by=$keyring] https://cli.github.com/packages stable main" |
    root tee /etc/apt/sources.list.d/github-cli.list > /dev/null
}

install_gh() {
  had=no
  has gh && had=yes
  if [ "$had" = yes ]; then say "PR Center: updating the GitHub CLI with $pm"; else say "PR Center: installing the GitHub CLI with $pm"; fi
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
  has gh || fail "gh is still not found. Install it from https://cli.github.com, then click Check again."
  gh --version
}

install_git() {
  say "PR Center: installing git with $pm"
  case $pm in
    brew) brew install git ;;
    port) root port install git ;;
    apt) root apt-get update && root apt-get install -y git ;;
    dnf) root dnf install -y git ;;
    yum) root yum install -y git ;;
    pacman) root pacman -S --needed --noconfirm git ;;
    zypper) root zypper --non-interactive install git ;;
    apk) root apk add git ;;
    *) fail "No supported package manager found ('$pm'). Install git, then click Check again." ;;
  esac
  has git || fail "git is still not found. Install it, then click Check again."
  git --version
}

login=no
for item in "$@"; do
  case $item in
    gh) install_gh; login=yes ;;
    git) install_git ;;
    *) fail "Unknown item '$item' (gh or git)." ;;
  esac
done

if [ "$login" = yes ] && ! gh auth status > /dev/null 2>&1; then
  say "PR Center: log in to GitHub (for GitHub Enterprise pick 'other')"
  gh auth login
fi

printf '\n\033[1;32m%s\033[0m\n' "Done. PR Center picks it up within a few seconds; this tab can be closed."
