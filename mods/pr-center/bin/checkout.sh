#!/bin/sh
# Checks the PR's files out for herdr-pr-center: the review worker with a clone URL, and the
# panel when a review's checks need the repository.
#
# Usage: checkout.sh <job-dir> <pr-url> <gh> <clone-url> [commit]
#
# With a commit (the one a review saw) that commit is fetched, so checks see what the review saw;
# when the host refuses it, the PR's head is (checkout.ref says which).
# Leaves in <job-dir>:
#   src/          the PR's files at its head commit, without .git, secrets (.env, keys, …)
#                 deleted, symlinks as plain files, machine-written files replaced by a note
#   checkout      "yes" when src/ is there, "no" when not
#   checkout.ref  "commit" or "head": what src/ holds
#   checkout.err  what git said
# Exits 0 either way: a failed checkout is not an error (the caller reads `checkout`).

set -u

job=$1
url=$2
gh=$3
clone=$4
commit=${5:-}

PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
export PATH
GIT_TERMINAL_PROMPT=0
GIT_LFS_SKIP_SMUDGE=1
export GIT_TERMINAL_PROMPT GIT_LFS_SKIP_SMUDGE

cd "$job" || exit 1

# The PR's files at its head commit: one shallow fetch of pull/<n>/head (also for forks), with
# gh as the credential helper so every host gh is logged into works. No .git, no symlinks that
# could point out of the folder, no secret-looking files. Keep the names in step with
# SECRET_FILES in core.js.
echo no > checkout
if [ "$clone" != "-" ] && command -v git > /dev/null 2>&1; then
  number=$(printf '%s\n' "$url" | sed -n 's#.*/pull/\([0-9][0-9]*\).*#\1#p')
  rm -rf src
  fetch() {
    git -C src -c credential.helper= -c "credential.helper=!\"$gh\" auth git-credential" \
      fetch -q --depth 1 --no-tags "$clone" "$1" 2>> checkout.err
  }
  ref="head"
  if [ -n "$number" ] && git init -q src 2> checkout.err &&
    { { [ -n "$commit" ] && fetch "$commit" && ref="commit"; } || fetch "pull/$number/head"; } &&
    git -C src -c core.symlinks=false -c advice.detachedHead=false checkout -q FETCH_HEAD 2>> checkout.err; then
    rm -rf src/.git
    find src -type f \( -iname '.env' -o -iname '.env.*' -o -iname '*.pem' -o -iname '*.key' \
      -o -iname '*.p12' -o -iname '*.pfx' -o -iname '*.p8' -o -iname '*.jks' -o -iname '*.keystore' \
      -o -iname 'id_rsa*' -o -iname 'id_dsa*' -o -iname 'id_ecdsa*' -o -iname 'id_ed25519*' \
      -o -iname '.netrc' -o -iname '.npmrc' -o -iname '.pypirc' -o -iname '.git-credentials' \
      -o -iname '.dockercfg' -o -iname '.htpasswd' -o -iname 'htpasswd' -o -iname '*.ovpn' \
      -o -iname 'kubeconfig' -o -iname '*.kubeconfig' -o -iname 'credentials' \
      -o -iname 'credentials.json' -o -iname 'service-account*.json' -o -iname 'secrets.yml' \
      -o -iname 'secrets.yaml' -o -iname '*.tfvars' -o -iname '*.tfstate' -o -iname '*.tfstate.*' \) \
      -exec rm -f {} + 2>> checkout.err
    echo "$ref" > checkout.ref
    # A machine-written file (a line over 2000 characters in over 10 KB, as the review worker's
    # diff filter: a compiled message catalog, a bundle) becomes a one-line note. A search in it would
    # otherwise pour the whole line into the agent's context; its source (a .po catalog, the
    # code) stays searchable. Prose keeps its long lines.
    find src -type f -size +10k 2>> checkout.err | while IFS= read -r f; do
      case "$f" in *.md|*.mdx|*.markdown|*.txt|*.rst|*.adoc|*.MD) continue ;; esac
      if awk 'length($0) > 2000 { found = 1; exit } END { exit !found }' "$f" 2> /dev/null; then
        printf '[Machine-written file (%s bytes, very long lines): left out of the checkout. Search its source instead.]\n' \
          "$(wc -c < "$f" | tr -d ' ')" > "$f"
      fi
    done
    echo yes > checkout
  else
    rm -rf src
  fi
fi
exit 0
