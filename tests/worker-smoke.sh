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
  "$tmp/bin/gh" "$tmp/bin/claude" 100000 --output-format json --tools ""

fail() { echo "FAIL: $1" >&2; exit 1; }
[ "$(cat "$tmp/job/code")" = "0" ] || fail "exit code $(cat "$tmp/job/code")"
grep -q '"approvable":true' "$tmp/job/claude.json" || fail "claude.json"
grep -q '^     2 +TWO$' "$tmp/job/diff.annotated" || fail "annotation of added line"
grep -q '^       -two$' "$tmp/job/diff.annotated" || fail "annotation of removed line"
grep -q 'Review this.' "$tmp/prompt-seen.txt" || fail "instructions in prompt"
grep -q '"headRefOid":"aaa"' "$tmp/prompt-seen.txt" || fail "metadata in prompt"
[ "$(sed -n 1p "$tmp/args-seen.txt")" = "-p" ] || fail "claude runs with -p"
[ "$(tail -n 1 "$tmp/args-seen.txt")" = "" ] || fail "empty --tools value survives"

# A missing claude exits 12 without calling gh.
rm -f "$tmp/job/code"
sh "$root/mods/pr-center/bin/review-worker.sh" "$tmp/job" "u" "$tmp/bin/gh" "no-such-claude" 100 || true
[ "$(cat "$tmp/job/code")" = "12" ] || fail "missing claude should exit 12"

echo "worker smoke test passed"
