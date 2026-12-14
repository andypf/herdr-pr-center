# PR Center

A sidebar on the right of the Herdr window that lists the open pull requests waiting for your
review, each with a colored status badge. Clicking one opens a detail page inside the sidebar
with an AI review (Claude Code by default, or Codex, or a command of your own): a summary of the
diff, a clear approve-or-comment recommendation, and the suggested inline comments to tick on or
off, plus buttons that approve or post the review through the GitHub CLI and one that opens the
agent in a new tab to discuss the review. Collapsed, the sidebar is a slim rail of counters.

![PR Center](preview.png)

## What you see

English by default (`ui_language: "de"` switches the UI to German). Text sizes derive from
Herdr's `ui_font_size` (13 px by default) plus the panel's own offset (`font_size_offset`, A−/A+,
−4..+10): page titles base+3 (16 px), body base (13), text base−0.5, meta base−1.5 (11.5), badges
base−2.5 (10.5), rail labels base−3.5. The header does not scale.

- **Expanded (560 px by default, right edge of the layout):** a card in theme `surface`, 12 px
  radius, 1 px `border` (props `bare: true` drops the card look).
  - **Header**, 42 px, `chrome` background, 1 px bottom `border`: "PR Center" 13.5 px semibold,
    an `accent` pill with the number of PRs that need you, then on the right `A−` `A+` text
    buttons, a 1×16 px divider, and 26 px icon buttons with 15 px SVG icons: settings gear,
    refresh arrows (a spinning ring, `spinner.svg` with `.spin(900)`, while polling) and `»`
    collapse. Icons are `muted`, turning `foreground` on a `hover` background; the gear sits on
    `selected` while the settings page is open.
  - **Status line**, small `dim` text: "updated just now" / "updated 3m ago" (minutes, so it
    redraws once a minute), then "all repos · 30 older below" or "2 repo rules · …" (click: opens
    config.json). GitHub errors in `ansi1`; "⚠ 2 problems in config.json: …" in `blocked`
    (click: settings page); notices after posting (success `ansi2`, error `ansi1`) for 12 s.
  - **List:** one row per PR, two lines, 10×7 px padding, 7 px radius, `selected` for the
    keyboard cursor, `hover` on hover. Line 1: badge, `repo#number` in `muted`, age in `dim`.
    Line 2: the title, truncated. A failed review adds a third line in `ansi1`. Rows sort
    COMMENTS, APPROVABLE, NEW/UPDATE, REVIEWING; then a folded "Older review requests (n)"
    section (12 px chevron) and a "Done (n)" section with DONE rows whose title is `muted`.
  - **Badges**, semibold, text color on a 12 % tint (`1f` alpha) with a 33 % border (`55`):
    `[NEW]` accent, `[UPDATE]` ansi6, `[REVIEWING...]` working (pulsing opacity 0.45..1,
    1200 ms), `[APPROVABLE]` ansi2, `[COMMENTS]` blocked, `[DONE]` dim, `[OPEN]` muted (older).
  - **Footer**, `dim`: the keys for the current page.
- **Detail page** (replaces the list): badge and `owner/repo#n`; the title at base+3 semibold;
  "by author · age"; `base ← head`, `+adds` (ansi2), `−dels` (ansi1), file count; after posting
  "Approved 3m ago · 2 comment(s)" in ansi2. A recommendation box tinted by result (`14` alpha
  background, `55` border): approve ansi2 "✓", comments blocked "✎", running `working` and
  pulsing, with "Reviewed 2m ago by Claude Code (claude-opus-…) · $0.22" and "Followed your
  standing instructions" when it did. A stale warning (blocked tint) when new commits arrived
  after the review, a red box for a failed review or a failed post (with GitHub's message).
  Markdown sections SUMMARY and OVERALL COMMENT. SUGGESTED COMMENTS (n/m selected): cards with a
  16 px checkbox (`accent` when on, card at 60 % opacity when off), a severity pill (critical
  ansi1, major blocked, minor ansi4, nit dim), `…/dir/file.ts:42` in the terminal font, and the
  text; cards GitHub cannot anchor say they go into the overall comment. Then "Instructions for
  this review (optional)", a 3..10-row textarea. Without a review, the PR description shows.
  Full-width buttons (min 30 px, 7 px radius) sit in a footer.
- **Settings page** (gear): blocked box listing config.json problems, if any; chips (7 px radius,
  selected: `accent` border on a 18 % accent tint) for the review agent (Claude Code, Codex, and
  Custom when `agent_command` is set) with the command line below in the terminal font; for
  Claude the model (Default/Haiku/Sonnet/Opus, or "Custom: x") and the cost limit ($0.50, $1,
  $2, $5, No limit); for Codex the model from config.json. Textareas for standing reviewer
  instructions and the repositories to watch (one rule per line). Chips for review language
  (English/German/custom), panel language, poll interval (30 s, 45 s, 1, 2, 5 min), and On/Off
  for: fold PRs from before Herdr started, auto review (then: 1..4 at the same time), drafts,
  tick nits, severity prefix, notifications, Dock badge. Text size A−/Herdr/A+. Footer: "Edit
  config.json…" and "← Back to overview".
- **Collapsed (46 px):** "PR", an expand icon, then round counters (min 24×22 px, radius 10,
  filled with their color when > 0, `#0d0f12` text) with tiny labels: COM (blocked), OK (ansi2),
  NEW (accent), and a pulsing reviewing counter while reviews run. A click expands.
- The macOS Dock icon shows the count of PRs that need you.

## How it behaves

- Every 45 s (a third of that pace while the window is hidden) it runs one GitHub GraphQL search
  for `is:pr is:open review-requested:@me archived:false`, plus `repo:`/`user:` qualifiers from
  the config's `repos` rules (`owner/repo`, `owner/*`, `-owner/repo`; over GitHub's 256
  characters it fetches 100 and filters locally), and updates each PR's state: NEW_OR_UPDATED
  (new, or a new head commit after a review or approval: `[UPDATE]`), REVIEWING,
  READY_APPROVABLE, READY_CHANGES_NEEDED, DONE. DONE PRs stay 24 h; others vanish when they leave
  the search. Everything is kept in state.json and survives reloads and restarts.
- With `only_new_since_start` (default), the PRs open when Herdr starts go into the folded
  "Older review requests (n)" section (`[OPEN]`, a one-line hint when unfolded, fold state in
  localStorage, key `e`); only later requests and later commits appear on top. A new commit or
  starting a review moves an older PR up; older PRs never toast, auto-review or count in the
  badge. New requests, new commits and finished reviews toast; clicking the toast expands.
- "Review now" starts the worker in a herdr-core terminal; the badge turns `[REVIEWING...]`.
  When the agent answers, the PR becomes APPROVABLE or COMMENTS; a review past its time limit is
  stopped.
- Buttons per state: NEW_OR_UPDATED "Review now"; READY_APPROVABLE "Review done: approvable →
  Approve now" (ansi2) and "Only comment instead"; READY_CHANGES_NEEDED "Review done: Add
  comments" (`solid`) and "Approve anyway"; reviewed states also "Review again" and "Discuss with
  Claude Code" (or Codex); always "Open on GitHub" and "← Back to overview". Posting buttons turn
  `blocked` and say "Sure? Click again: …" for 4 s; a second click posts.
- "Discuss" opens a new Herdr tab running the agent interactively in the review's folder, with
  the review as its first message and the instruction not to post anything.
- Keys: list `j`/`k`/arrows, `Enter`, `r`, `v` (review), `o`, `e`; detail `Esc`/`h`, `j`/`k` over
  comments, `Space` toggles, `v`, `a`, `c`, `d` (discuss), `o`; `-`/`=` text size; while a
  textarea has the keyboard every key is text and `Esc` leaves it (which saves it).
  `cmd-shift-g` (`pr-center.toggle`) collapses or expands by resizing its own layout block.

## Built from

- One mod, `mods/pr-center/`; `mod.json` `{ "place": "right", "size": 560, "title": "PR Center",
  "focusable": true, "palette": [toggle, refresh, config] }`. Herdr docks it once.
- `main.js` (view), `service.js` (a Hub on `globalThis`, one per source version, shared by
  copies; one copy leads by a 5 s lease and polls), `core.js` (pure, unit-tested logic: config
  and its warnings, state and its migration, the agents' command lines, prompt, parsing,
  payloads), `strings.js` (en, de), `bin/review-worker.sh`, `icons/*.svg`.
- herdr: `exec`, `hc`, `readTextFile`, `writeTextFile`, `appHome`, `home`, `notify`, `setBadge`,
  `window`, `theme`, `settings`, `layout`, `run("layout.resize", {id, px})`,
  `run("tab.new", {name, folder, argv, task})`, `nextCommand`, `checking`, `props`,
  `localStorage`; `fs/promises` `mkdir`/`readdir`/`unlink`.
- gpui-base: `v_flex`, `h_flex`, `TextView.markdown`, `Scrollbar.vertical`, `ScrollHandle`,
  `Textarea`, `TextareaState`. gpui-kit: `div`, `svg` (`.spin`), `.loop`.
- Programs: `gh api graphql` (search), `gh pr view`, `gh pr diff`, `gh pr review --approve`,
  `gh api -X POST repos/{o}/{r}/pulls/{n}/reviews --input <file>`;
  `hc run --bg --json --no-parent --rm --name prc-… --cwd <job> -- sh review-worker.sh …`,
  `hc kill`; the agent:
  `claude -p --output-format json --json-schema <schema> --tools "" --strict-mcp-config
  --safe-mode [--model m] [--max-budget-usd n]`, or
  `codex exec --skip-git-repo-check --ephemeral --output-schema <file> --sandbox read-only -`,
  or `agent_command`; `sh`, `awk`, `kill`, `open`/`xdg-open`.
- Files: `~/.config/herdr-app/data/pr-center/{config.json,state.json,prompt.md,jobs/}`.

## Watch out

- `gh pr list` is scoped to one repository and has no `repository` field; use the GraphQL
  search to get every repository and `headRefOid` in one call.
- An `exec` is capped at 10 minutes and ends with its mod copy: run the worker in a herdr-core
  terminal (`hc run --bg --rm`), and fall back to `nohup sh worker … &` when that fails. The
  worker writes a `code` file last; the panel polls for it every 3 s.
- The agent needs line numbers it can trust: the worker prefixes each hunk line with its
  new-file number. Validate anchors against the diff before posting; GitHub answers 422 for
  lines outside a hunk. Fold those into the review body.
- PR content is untrusted: put it inside `<pr_metadata>`/`<diff>` and say so in the prompt,
  also after a custom prompt. Give the agent no tools, and drop extra arguments that would undo
  that (`--tools`, `--allowedTools`, `--mcp-config`, `--dangerously-skip-permissions`, Codex's
  `--sandbox`, `--yolo`, …) unless `allow_tools` is set.
- state.json must load through a normalizer that keeps reviews, done PRs, instructions and jobs:
  a load that falls back to an empty state loses them on every hot reload. A test checks that
  every `core.*` the view and service call is exported.
- Theme colors can be `#rrggbbaa` (glass layouts make `background` fully transparent); replace
  the alpha instead of appending it, and paint the card with `surface`.
- `"transparent"` is not a color: use `#00000000`. `herdr-app check` only renders the first
  page, so check the detail page, the settings page and the rail in the app.
- Herdr does not hot-reload a symlinked mod folder; sync a copy (`scripts/link.sh --watch`).
- A collapsed (narrow) block keeps the copy alive and polling; a hidden block would not start
  until shown.
- "Since Herdr start" must not reset when the mod hot-reloads: identify the app by the pid and
  start time of exec's parent (`echo "$PPID $(ps -o lstart= -p "$PPID")"`), cached on globalThis.
- One timer per copy (1 s): the leader polls; every copy redraws only when the data, an armed
  button or the status line's minute changes. Animations are native.
- Text states (`TextareaState.new`) throw when made inside `render`: make them in `init` or in
  the event handler that opens the page. Refill them when the settings page opens, since
  config.json may have been edited by hand.
- While a textarea has the keyboard the root `on_key_down` still sees keys: guard single-key
  shortcuts with a `typing` flag set from the field's focus/blur events.
- GitHub requires a body for COMMENT reviews, and refuses to let you approve your own PR.
- A new string key must exist in `strings.js` for both languages; a test checks every key the
  view uses.
- The name `pr-center` is in `core.js` (`MOD`), `mod.json` (palette commands) and `keys.json`;
  installing under another name means changing all three. On Linux bind `ctrl-shift-g`.

## Done when

- `herdr-app check ~/.config/herdr-app/mods/pr-center` passes, and `node --test tests/*.test.mjs`
  and `sh tests/worker-smoke.sh` pass.
- The panel lists your open review requests within one poll, and the Dock shows their count.
- Opening a PR and pressing "Review now" shows `[REVIEWING...]`, then within a few minutes
  `[APPROVABLE]` or `[COMMENTS]` with an English summary and anchored inline comments, and
  "Reviewed … by Claude Code (model) · $cost".
- Unticking a comment and posting leaves it out of the GitHub review; the PR then moves to
  Done as `[DONE]`.
- A push to a reviewed PR turns it into `[UPDATE]` and marks the old review stale.
- Restarting Herdr keeps reviewed and done PRs with their reviews and per-PR instructions.
- "Discuss with Claude Code" opens a new tab with the agent, in the job folder, holding the review.
- A config.json with `"poll_interval_seconds": 5` shows "⚠ 1 problem in config.json" and polls
  every 15 s.
- `cmd-shift-g` collapses the panel to the counter rail and expands it again.
