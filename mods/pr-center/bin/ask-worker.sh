#!/bin/sh
# Runs the review agent once for a question about a finished review (herdr-pr-center).
#
# Usage: ask-worker.sh <job-dir> <name> <agent> [agent args...]
#
# The mod writes <name>.prompt into <job-dir> (what the reviewer saw, its review, the
# conversation and the question) and starts this script like the review worker. It leaves:
#   <name>.pid   this script's pid
#   <name>.out   the agent's answer (stdout)
#   <name>.err   its stderr
#   <name>.code  the exit status, written last; the mod waits for this file
# Exit code 12: the agent was not found; anything else is the agent's own exit status.

set -u

job=$1
name=$2
agent=$3
shift 3

PATH="$HOME/.local/bin:$HOME/.claude/local:$HOME/.opencode/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
export PATH

cd "$job" || exit 1
echo "$$" > "$name.pid"

finish() {
  echo "$1" > "$name.code.tmp" && mv "$name.code.tmp" "$name.code"
  exit "$1"
}

command -v "$agent" > /dev/null 2>&1 || {
  echo "'$agent' was not found on PATH" > "$name.err"
  finish 12
}

"$agent" "$@" < "$name.prompt" > "$name.out" 2> "$name.err"
finish $?
