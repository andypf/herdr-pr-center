#!/bin/sh
# Runs bin/review-worker.sh against fake gh and claude binaries and checks what it leaves behind.
set -eu

root=$(cd "$(dirname "$0")/.." && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/bin" "$tmp/job"

cat > "$tmp/bin/gh" << 'EOF'
#!/bin/sh
case "$1 $2" in
  "pr view") echo '{"number":7,"title":"Fix","body":"b","headRefOid":"aaa"}' ;;
  "pr diff") printf 'diff --git a/a.txt b/a.txt\n--- a/a.txt\n+++ b/a.txt\n@@ -1,2 +1,2 @@\n one\n-two\n+TWO\n' ;;
  *) exit 1 ;;
esac
EOF

cat > "$tmp/bin/claude" << 'EOF'
#!/bin/sh
# Echo the arguments and a structured answer; keep the prompt for the checks below.
cat > "$(dirname "$0")/../prompt-seen.txt"
printf '%s\n' "$@" > "$(dirname "$0")/../args-seen.txt"
echo '{"type":"result","is_error":false,"structured_output":{"approvable":true,"summary":"ok","overall_comment":"lgtm","inline_comments":[]}}'
EOF
chmod +x "$tmp/bin/gh" "$tmp/bin/claude"
echo "Review this." > "$tmp/job/instructions.md"

sh "$root/mods/pr-center/bin/review-worker.sh" "$tmp/job" "https://github.com/acme/api/pull/7" \
  "$tmp/bin/gh" 100000 "$tmp/bin/claude" -p --output-format json --tools ""

fail() { echo "FAIL: $1" >&2; exit 1; }
[ "$(cat "$tmp/job/code")" = "0" ] || fail "exit code $(cat "$tmp/job/code")"
grep -q '"approvable":true' "$tmp/job/agent.out" || fail "agent.out"
grep -q '^     2 +TWO$' "$tmp/job/diff.annotated" || fail "annotation of added line"
grep -q '^       -two$' "$tmp/job/diff.annotated" || fail "annotation of removed line"
grep -q 'Review this.' "$tmp/prompt-seen.txt" || fail "instructions in prompt"
grep -q '"headRefOid":"aaa"' "$tmp/prompt-seen.txt" || fail "metadata in prompt"
grep -q '^<diff>$' "$tmp/prompt-seen.txt" && grep -q '^</diff>$' "$tmp/prompt-seen.txt" || fail "diff marked as untrusted"
grep -q '^<pr_metadata>$' "$tmp/prompt-seen.txt" || fail "metadata marked as untrusted"
[ "$(sed -n 1p "$tmp/args-seen.txt")" = "-p" ] || fail "claude runs with -p"
[ "$(tail -n 1 "$tmp/args-seen.txt")" = "" ] || fail "empty --tools value survives"

# A missing agent exits 12 without calling gh.
rm -f "$tmp/job/code"
sh "$root/mods/pr-center/bin/review-worker.sh" "$tmp/job" "u" "$tmp/bin/gh" 100 "no-such-agent" || true
[ "$(cat "$tmp/job/code")" = "12" ] || fail "missing agent should exit 12"

# The question worker feeds <name>.prompt to the agent and writes <name>.code last.
printf 'Why?' > "$tmp/job/ask-0-1.prompt"
sh "$root/mods/pr-center/bin/ask-worker.sh" "$tmp/job" ask-0-1 "$tmp/bin/claude" -p --output-format json || fail "ask worker"
[ "$(cat "$tmp/job/ask-0-1.code")" = "0" ] || fail "ask exit code"
grep -q '"approvable":true' "$tmp/job/ask-0-1.out" || fail "ask-0-1.out"
grep -q '^Why?$' "$tmp/prompt-seen.txt" || fail "question in prompt"
sh "$root/mods/pr-center/bin/ask-worker.sh" "$tmp/job" ask-1-2 "no-such-agent" || true
[ "$(cat "$tmp/job/ask-1-2.code")" = "12" ] || fail "missing agent should exit 12 (ask)"

echo "worker smoke test passed"
