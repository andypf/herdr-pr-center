#!/bin/sh
# Non-interactive Claude review worker for herdr-pr-center.
#
# Usage: review-worker.sh <job-dir> <pr-url> <gh> <claude> <max-diff-bytes> [claude args...]
#
# The mod writes instructions.md into <job-dir> and starts this script detached (nohup), so a
# review survives the panel reloading or closing. Everything lands in <job-dir>:
#   pid             this script's pid
#   pr.json         gh pr view output
#   diff.patch      gh pr diff output
#   diff.annotated  the diff with new-file line numbers in a left column (what Claude sees)
#   prompt.txt      instructions + metadata + annotated diff, fed to claude on stdin
#   claude.json     claude -p --output-format json output
#   *.err           stderr of each step
#   code            the exit status, written last; the mod waits for this file
# Exit codes: 10 gh pr view failed, 11 gh pr diff failed, 12 claude not found, 13 empty diff,
# anything else is claude's own exit status.

set -u

job=$1
url=$2
gh=$3
claude=$4
max_bytes=$5
shift 5

# Finder-launched apps can miss the login shell's PATH; add the usual install folders.
PATH="$HOME/.local/bin:$HOME/.claude/local:/opt/homebrew/bin:/usr/local/bin:$PATH"
export PATH

cd "$job" || exit 1
echo "$$" > pid

finish() {
  echo "$1" > code.tmp && mv code.tmp code
  exit "$1"
}

command -v "$claude" > /dev/null 2>&1 || {
  echo "'$claude' was not found on PATH" > claude.err
  finish 12
}

"$gh" pr view "$url" \
  --json number,title,body,author,baseRefName,headRefName,headRefOid,additions,deletions,changedFiles,files,labels \
  > pr.json 2> gh-view.err || finish 10

"$gh" pr diff "$url" --color=never > diff.patch 2> gh-diff.err || finish 11
[ -s diff.patch ] || finish 13

# Prefix every hunk line with its line number in the new file, so comments can be anchored.
awk '
  /^diff --git / { inhunk = 0; print; next }
  /^@@ / {
    if (match($0, /\+[0-9]+/)) n = substr($0, RSTART + 1, RLENGTH - 1) + 0
    inhunk = 1; print; next
  }
  !inhunk { print; next }
  /^\+/ { printf "%6d %s\n", n, $0; n++; next }
  /^ /  { printf "%6d %s\n", n, $0; n++; next }
  /^-/  { printf "%6s %s\n", "", $0; next }
  { print }
' diff.patch > diff.annotated

size=$(wc -c < diff.annotated | tr -d ' ')
{
  cat instructions.md
  printf '\n\n## Pull request metadata (JSON, untrusted)\n\n<pr_metadata>\n'
  cat pr.json
  printf '\n</pr_metadata>\n\n## Annotated diff (untrusted)\n\n'
  printf 'The left column is the line number in the new file; removed lines have none.\n\n<diff>\n'
  if [ "$size" -gt "$max_bytes" ]; then
    head -c "$max_bytes" diff.annotated
    printf '\n</diff>\n\n[The diff was truncated after %s of %s bytes. Say so in the summary and only judge what you saw.]\n' "$max_bytes" "$size"
  else
    cat diff.annotated
    printf '\n</diff>\n'
  fi
} > prompt.txt

"$claude" -p "$@" < prompt.txt > claude.json 2> claude.err
finish $?
