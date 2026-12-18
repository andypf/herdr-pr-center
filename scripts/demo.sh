#!/bin/sh
# A Herdr home with the panel and example data, for screenshots: a fake gh answers with fixed
# PRs (scripts/demo/), nothing goes to GitHub, and your own Herdr and its data stay untouched.
#
#   scripts/demo.sh [folder]     make it (default: $TMPDIR/prc-demo) and say how to start it
#
# Then: HERDR_APP_HOME=<folder> herdr-app            a second Herdr window with the demo
#       HERDR_APP_HOME=<folder> herdr-app shot x.png  a screenshot of it
# Run it again for fresh times ("2h ago"); reviews still go to your real agent if you click
# Review now (the PRs' diffs do not exist, so they fail).

set -eu

repo=$(cd "$(dirname "$0")/.." && pwd)
home=${1:-"${TMPDIR:-/tmp}/prc-demo"}
home=$(mkdir -p "$home" && cd "$home" && pwd)

command -v node > /dev/null || { echo "node is needed for the example data" >&2; exit 1; }
node "$repo/scripts/demo/make.mjs" "$home"
[ -f "$home/keys.json" ] || echo '{ "global": {} }' > "$home/keys.json"
HERDR_APP_HOME=$home sh "$repo/scripts/link.sh" --no-keys > /dev/null
echo "Start it:    HERDR_APP_HOME=$home herdr-app"
echo "Screenshot:  HERDR_APP_HOME=$home herdr-app shot shot.png"
