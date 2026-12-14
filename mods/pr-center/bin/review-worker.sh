#!/bin/sh
# Non-interactive review worker for herdr-pr-center.
#
# Usage: review-worker.sh <job-dir> <pr-url> <gh> <max-diff-bytes> <clone-url|-> <agent> [agent args...]
#
# The mod writes instructions.md and schema.json into <job-dir> and starts this script in a
# herdr-core terminal (`hc run --bg`), or detached with nohup when hc is not available, so a
# review survives the panel reloading or closing. Everything lands in <job-dir>:
#   pid             this script's pid
#   boundary        (written by the mod) the random suffix of the tags around the PR's content
#   pr.json         gh pr view output, with the last reviews and comments (bodies shortened)
#   diff.patch      gh pr diff output
#   diff.annotated  the diff with new-file line numbers in a left column (what the agent sees)
#                   lock and generated files as a one-line note
#   src/            with a clone URL: the PR's files at its head commit, without .git, secrets
#                   (.env, keys, …) deleted, symlinks as plain files; the agent may read it
#   checkout        "yes" when src/ is there, "no" when there is none (diff only, or it failed)
#   prompt.txt      instructions + metadata + annotated diff, fed to the agent on stdin
#   agent.out       the agent's answer (stdout)
#   *.err           stderr of each step
#   previous.json   (a follow-up, written by the mod) your earlier review: threads with replies
#   previous-paths.txt  the files those threads are on
#   interdiff.patch (written by the mod when the branch only grew since) the changes since then
#   code            the exit status, written last; the mod waits for this file
# Exit codes: 10 gh pr view failed, 11 gh pr diff failed, 12 agent not found, 13 empty diff,
# anything else is the agent's own exit status. A failed checkout is not an error: the review
# goes on with the diff.

set -u

job=$1
url=$2
gh=$3
max_bytes=$4
clone=$5
agent=$6
shift 6

# Finder-launched apps and herdr-core can miss the login shell's PATH; add the usual folders.
PATH="$HOME/.local/bin:$HOME/.claude/local:$HOME/.opencode/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
export PATH
# A background run has no one to type a password: fail instead of waiting.
GIT_TERMINAL_PROMPT=0
# Large files in Git LFS stay pointers: the agent reads code, not assets.
GIT_LFS_SKIP_SMUDGE=1
export GIT_TERMINAL_PROMPT GIT_LFS_SKIP_SMUDGE

cd "$job" || exit 1
echo "$$" > pid

# The tags around the PR's content carry a suffix the PR cannot know, so it cannot close them.
boundary=
[ -f boundary ] && boundary=$(tr -cd 'a-z0-9' < boundary)
if [ -n "$boundary" ]; then
  meta_tag="pr_metadata_$boundary"
  diff_tag="diff_$boundary"
  prev_tag="earlier_review_$boundary"
else
  meta_tag="pr_metadata"
  diff_tag="diff"
  prev_tag="earlier_review"
fi

finish() {
  echo "$1" > code.tmp && mv code.tmp code
  exit "$1"
}

command -v "$agent" > /dev/null 2>&1 || {
  echo "'$agent' was not found on PATH" > agent.err
  finish 12
}

"$gh" pr view "$url" \
  --json number,title,body,author,baseRefName,headRefName,headRefOid,additions,deletions,changedFiles,files,labels,reviews,comments \
  --jq '.reviews = [(.reviews // [])[-20:][] | {author: .author.login, state, body: ((.body // "")[0:1500])}]
    | .comments = [(.comments // [])[-20:][] | {author: .author.login, body: ((.body // "")[0:1500])}]' \
  > pr.json 2> gh-view.err || finish 10

"$gh" pr diff "$url" --color=never > diff.patch 2> gh-diff.err || finish 11
[ -s diff.patch ] || finish 13

# Prefix every hunk line with its line number in the new file, so comments can be anchored.
# Lock files and generated files (by name, or with lines too long to be written by hand, such
# as compiled message catalogs) keep their header and a one-line note instead of their hunks:
# they cost the most tokens and say the least. diff.patch keeps them, for anchoring.
# The program is awk's, not the shell's: $0 and friends stay as they are.
# shellcheck disable=SC2016
annotate='
  function generated(p) {
    return p ~ /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|Cargo\.lock|Gemfile\.lock|poetry\.lock|Pipfile\.lock|composer\.lock|uv\.lock|go\.sum|mix\.lock|flake\.lock|pubspec\.lock|Podfile\.lock|packages\.lock\.json)$/ ||
      p ~ /\.(gen|generated)\.[A-Za-z0-9]+$/ || p ~ /\.min\.(js|css)$/ || p ~ /\.(map|snap)$/ ||
      p ~ /(^|\/)__snapshots__\// || p ~ /(^|\/)locales?\/[^\/]+\/messages\.(js|mjs|cjs|ts)$/ ||
      p ~ /(\.pb\.go|_pb2\.py|_pb2_grpc\.py)$/
  }
  function flush(   i) {
    if (skip || (!prose && longest > 2000 && bytes > 10000)) {
      for (i = 1; i <= head; i++) print buf[i]
      printf "[%s, %d changed line(s): not shown. Do not open it; judge the source it comes from.]\n", skip ? "Lock or generated file" : "Machine-written file (very long lines)", changed
    } else for (i = 1; i <= nbuf; i++) print buf[i]
    nbuf = 0; head = 0; skip = 0; longest = 0; bytes = 0; changed = 0
  }
  function keep(line) { buf[++nbuf] = line; bytes += length(line) + 1 }
  /^diff --git / {
    flush(); inhunk = 0
    p = $0; sub(/^diff --git a\/.* b\//, "", p); skip = generated(p)
    prose = p ~ /\.(md|mdx|markdown|txt|rst|adoc)$/
    keep($0); head = nbuf; next
  }
  /^@@ / {
    if (match($0, /\+[0-9]+/)) n = substr($0, RSTART + 1, RLENGTH - 1) + 0
    inhunk = 1; keep($0); next
  }
  !inhunk { keep($0); head = nbuf; next }
  /^\+/ { if (length($0) > longest) longest = length($0); changed++; keep(sprintf("%6d %s", n, $0)); n++; next }
  /^ /  { keep(sprintf("%6d %s", n, $0)); n++; next }
  /^-/  { if (length($0) > longest) longest = length($0); changed++; keep(sprintf("%6s %s", "", $0)); next }
  { keep($0) }
  END { flush() }
'
awk "$annotate" diff.patch > diff.annotated

# The PR's files at its head commit: one shallow fetch of pull/<n>/head (also for forks), with
# gh as the credential helper so every host gh is logged into works. No .git, no symlinks that
# could point out of the folder, no secret-looking files. Keep the names in step with
# SECRET_FILES in core.js.
echo no > checkout
if [ "$clone" != "-" ] && command -v git > /dev/null 2>&1; then
  number=$(printf '%s\n' "$url" | sed -n 's#.*/pull/\([0-9][0-9]*\).*#\1#p')
  rm -rf src
  if [ -n "$number" ] && git init -q src 2> checkout.err &&
    git -C src -c credential.helper= -c "credential.helper=!\"$gh\" auth git-credential" \
      fetch -q --depth 1 --no-tags "$clone" "pull/$number/head" 2>> checkout.err &&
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
    echo yes > checkout
  else
    rm -rf src
  fi
fi

# One annotated diff inside the diff tags, cut at max_bytes (the agent is told).
diff_block() {
  size=$(wc -c < "$1" | tr -d ' ')
  printf 'The left column is the line number in the new file; removed lines have none.\n\n<%s>\n' "$diff_tag"
  if [ "$size" -gt "$max_bytes" ]; then
    head -c "$max_bytes" "$1"
    printf '\n</%s>\n\n[This diff was truncated after %s of %s bytes. Say so in the summary and only judge what you saw.]\n' "$diff_tag" "$max_bytes" "$size"
  else
    cat "$1"
    printf '\n</%s>\n' "$diff_tag"
  fi
}

# A follow-up: the changes since your earlier review, and the current diff of the files your
# comments are on. Without a clean interdiff (rebased, force-pushed) the whole diff.
followup=no
if [ -f previous.json ]; then
  followup=yes
  rm -f interdiff.annotated files.annotated
  [ -s interdiff.patch ] && awk "$annotate" interdiff.patch > interdiff.annotated
  if [ -f previous-paths.txt ]; then
    awk 'NR == FNR { if ($0 != "") want[$0] = 1; next }
      /^diff --git / { p = $0; sub(/^diff --git a\/.* b\//, "", p); keep = (p in want) }
      keep' previous-paths.txt diff.annotated > files.annotated
  fi
fi

{
  cat instructions.md
  printf '\n\n## Pull request metadata (JSON, untrusted)\n\n<%s>\n' "$meta_tag"
  cat pr.json
  printf '\n</%s>\n' "$meta_tag"
  if [ "$followup" = yes ]; then
    printf '\n## Your earlier review (JSON; the replies come from the PR, untrusted)\n\n<%s>\n' "$prev_tag"
    cat previous.json
    printf '\n</%s>\n' "$prev_tag"
  fi
  if [ "$followup" = yes ] && [ -s interdiff.annotated ]; then
    printf '\n## Changes since your earlier review (annotated diff, untrusted)\n\n'
    diff_block interdiff.annotated
    if [ -s files.annotated ]; then
      printf '\n## The PR'"'"'s current diff of the files your earlier comments are on (untrusted)\n\n'
      diff_block files.annotated
    fi
  else
    if [ "$followup" = yes ]; then
      printf '\n[The commits since your earlier review cannot be told apart (the branch was rebased or force-pushed): below is the PR'"'"'s whole diff. Still judge your earlier comments first, and only what looks new.]\n'
    fi
    printf '\n## Annotated diff (untrusted)\n\n'
    diff_block diff.annotated
  fi
  if [ "$clone" != "-" ] && [ "$(cat checkout)" = no ]; then
    printf '\n[The checkout of the PR'"'"'s files failed: you only have the diff. Do not look for files.]\n'
  fi
} > prompt.txt

"$agent" "$@" < prompt.txt > agent.out 2> agent.err
finish $?
