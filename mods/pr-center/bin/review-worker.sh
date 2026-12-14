#!/bin/sh
# Non-interactive review worker for herdr-pr-center.
#
# Usage: review-worker.sh <job-dir> <pr-url> <gh> <max-diff-bytes> <agent> [agent args...]
#
# The mod writes instructions.md and schema.json into <job-dir> and starts this script in a
# herdr-core terminal (`hc run --bg`), or detached with nohup when hc is not available, so a
# review survives the panel reloading or closing. Everything lands in <job-dir>:
#   pid             this script's pid
#   pr.json         gh pr view output
#   diff.patch      gh pr diff output
#   diff.annotated  the diff with new-file line numbers in a left column (what the agent sees)
#   prompt.txt      instructions + metadata + annotated diff, fed to the agent on stdin
#   agent.out       the agent's answer (stdout)
#   *.err           stderr of each step
#   code            the exit status, written last; the mod waits for this file
# Exit codes: 10 gh pr view failed, 11 gh pr diff failed, 12 agent not found, 13 empty diff,
# anything else is the agent's own exit status.

set -u

job=$1
url=$2
gh=$3
max_bytes=$4
agent=$5
shift 5

# Finder-launched apps and herdr-core can miss the login shell's PATH; add the usual folders.
PATH="$HOME/.local/bin:$HOME/.claude/local:$HOME/.opencode/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
export PATH

cd "$job" || exit 1
echo "$$" > pid

finish() {
  echo "$1" > code.tmp && mv code.tmp code
  exit "$1"
}

command -v "$agent" > /dev/null 2>&1 || {
  echo "'$agent' was not found on PATH" > agent.err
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

"$agent" "$@" < prompt.txt > agent.out 2> agent.err
finish $?
