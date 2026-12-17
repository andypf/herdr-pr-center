#!/bin/sh
# Installs this checkout into the Herdr app, like `herdr plugin link .` for the TUI.
#
#   scripts/link.sh            copy mods/pr-center into ~/.config/herdr-app/mods/
#                              (and add the suggested shortcut if the key is free)
#   scripts/link.sh --watch    the same, then keep syncing on every change (for development)
#   scripts/link.sh --no-keys  skip the shortcut
#   scripts/link.sh --unlink   remove the mod and its shortcut (its config and state in data/ stay)
#
# Herdr loads a symlinked mod folder but does not watch the link's target, so edits would not
# hot-reload. A synced copy does: every sync reloads the panel in place.

set -eu

name=pr-center
repo=$(cd "$(dirname "$0")/.." && pwd)
src="$repo/mods/$name"
app_home=${HERDR_APP_HOME:-"$HOME/.config/herdr-app"}
dest="$app_home/mods/$name"
keys="$app_home/keys.json"
shortcut="cmd-shift-g"
[ "$(uname -s)" = "Darwin" ] || shortcut="ctrl-shift-g"

watch=0
add_keys=1
unlink=0
for arg in "$@"; do
  case "$arg" in
    --watch) watch=1 ;;
    --no-keys) add_keys=0 ;;
    --unlink) unlink=1 ;;
    *) echo "unknown option: $arg" >&2; exit 2 ;;
  esac
done

[ -d "$app_home" ] || { echo "Herdr app home not found at $app_home (start Herdr once, or set HERDR_APP_HOME)" >&2; exit 1; }

if [ "$unlink" = 1 ]; then
  rm -rf "$dest"
  echo "Removed $dest (config and state stay in $app_home/data/$name)"
  # The shortcut goes too, but only one that still toggles this panel.
  if [ -f "$keys" ] && command -v python3 > /dev/null; then
    python3 - "$keys" "$name" << 'EOF'
import json, sys
path, name = sys.argv[1:3]
with open(path) as f:
    keys = json.load(f)
section = keys.get("global", {})
gone = [k for k, v in section.items() if v == f"{name}.toggle"]
for k in gone:
    del section[k]
if gone:
    with open(path, "w") as f:
        json.dump(keys, f, indent=2, ensure_ascii=False)
        f.write("\n")
    print(f"Removed the shortcut {', '.join(gone)} from {path}")
EOF
  fi
  exit 0
fi
command -v gh > /dev/null || echo "warning: gh (GitHub CLI) is not on PATH: https://cli.github.com" >&2
command -v claude > /dev/null || command -v codex > /dev/null || command -v opencode > /dev/null ||
  echo "warning: no review agent on PATH (claude, codex or opencode): https://claude.com/claude-code" >&2

sync() {
  # Herdr writes its own helper files (jsconfig.json, *.d.ts) into mod folders; leave them be.
  if command -v rsync > /dev/null; then
    rsync -a --delete --exclude 'jsconfig.json' --exclude '*.d.ts' --exclude '.*' "$src/" "$dest/"
  else
    # Without rsync: replace everything but Herdr's helper files.
    find "$dest" -mindepth 1 -maxdepth 1 ! -name 'jsconfig.json' ! -name '*.d.ts' -exec rm -rf {} +
    cp -R "$src/." "$dest/"
  fi
  chmod +x "$dest"/bin/*.sh
}

[ -L "$dest" ] && rm "$dest"
mkdir -p "$dest"
sync
echo "Installed $src -> $dest"

if [ "$add_keys" = 1 ] && [ -f "$keys" ]; then
  if command -v python3 > /dev/null; then
    python3 - "$keys" "$shortcut" "$name" << 'EOF'
import json, sys
path, key, name = sys.argv[1:4]
with open(path) as f:
    keys = json.load(f)
section = keys.setdefault("global", {})
action = f"{name}.toggle"
if section.get(key) == action:
    print(f"Shortcut {key} already toggles the panel")
elif key in section:
    print(f"{key} is taken ({section[key]}); bind \"{action}\" to a key of your choice in keys.json")
else:
    section[key] = action
    with open(path, "w") as f:
        json.dump(keys, f, indent=2, ensure_ascii=False)
        f.write("\n")
    print(f"Added {key} -> {action} to {path}")
EOF
  else
    echo "Add to $keys under \"global\": \"$shortcut\": \"$name.toggle\""
  fi
fi

command -v herdr-app > /dev/null && herdr-app check "$dest"

if [ "$watch" = 1 ]; then
  echo "Watching $src (ctrl-c to stop)"
  stamp() { find "$src" -type f -exec stat -f '%m %N' {} + 2> /dev/null || find "$src" -type f -exec stat -c '%Y %n' {} +; }
  last=$(stamp)
  while sleep 1; do
    now=$(stamp)
    if [ "$now" != "$last" ]; then
      last=$now
      sync
      herdr-app check "$dest" || true
    fi
  done
fi
