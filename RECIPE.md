# PR Center

A sidebar on the right of the Herdr window that lists the open pull requests waiting for your
review, each with a colored status badge. Clicking one opens a detail page inside the sidebar
with Claude Code's summary of the diff, a clear approve-or-comment recommendation, and the
suggested inline comments to tick on or off, plus buttons that approve or post the review
through the GitHub CLI. Collapsed, the sidebar is a slim rail of counters.

![PR Center](preview.png)

## What you see

English by default (`ui_language: "de"` switches the UI to German; the German labels below
are that variant). Text sizes derive from Herdr's `ui_font_size` (13 px default): titles +3,
header +1, body = base, meta −1.5, badges −2.5.


- **Expanded (default 560 px, right edge of the layout, theme `surface`, 12 px radius, 1 px
  `border`):**
  - Header, 40 px: "PR Center", an `accent` pill with the number of PRs that need you,
    a refresh button (a `◐◓◑◒` frame spinner while polling) and `»` to collapse.
  - Status line, small `dim` text: "updated 8s ago", GitHub errors in `ansi1`, and short
    notices after posting (success `ansi2`, error `ansi1`, gone after 12 s).
  - List: one row per PR, two lines. Line 1: badge, `repo#number` in `muted` 11 px, age in `dim`.
    Line 2: title, 12.5 px, truncated. Rows are sorted KOMMENTARE, APPROVABLE, NEU/UPDATE,
    REVIEWING, then a "ERLEDIGT (n)" section with DONE rows in `muted`.
  - Badges, 9.5 px semibold, text color on a 12 % tint with a 33 % border:
    `[NEU]` accent, `[UPDATE]` ansi6, `[REVIEWING...]` working (pulses), `[APPROVABLE]` ansi2,
    `[KOMMENTARE]` blocked, `[DONE]` dim.
  - Footer, 9.5 px `dim`: the keys for the current page.
- **Detail page** (replaces the list): badge and `owner/repo#n`; the title at 14 px semibold;
  "von author · age"; `base ← head`, `+adds` (ansi2), `−dels` (ansi1), file count. A
  recommendation box tinted by result (approve ansi2 "✓", comments blocked "✎", running
  working and pulsing), with "Review vor 2m · $0.22". A stale warning when new commits arrived
  after the review. Markdown sections ZUSAMMENFASSUNG and GESAMTKOMMENTAR. VORGESCHLAGENE
  KOMMENTARE (n/m ausgewählt): cards with a checkbox, a severity pill (critical ansi1,
  major blocked, minor ansi4, nit dim), `…/dir/file.ts:42` in the terminal font, and the text;
  cards GitHub cannot anchor say they go into the overall comment. Without a review, the PR
  description shows instead. Full-width buttons sit in a footer.
- **Collapsed (46 px):** "PR", "«", then round counters with tiny labels: KOM (blocked), OK
  (ansi2), NEU (accent), and a pulsing reviewing counter while reviews run. A click expands.
- The macOS Dock icon shows the count of PRs that need you.

- **Header (Herdr title-bar metrics):** 42 px, title 13.5 px semibold, then `A−` `A+` text
  buttons, a 1×16 px divider, and 26 px icon buttons with 15 px SVG icons (settings gear,
  refresh arrows or a spinning ring while polling, `»` collapse), muted turning foreground on
  hover. A−/A+ shift every content text size by 1 px (−4..+10, `font_size_offset`); the header
  stays fixed.
- **Settings page** (gear): chips for the model (Default/Haiku/Sonnet/Opus), a textarea for
  standing reviewer instructions, A−/Herdr/A+, review language, panel language, and on/off
  chips for "only new since start" and auto review; "Edit config.json…" and Back below.
- **Detail page, below the comments:** "Instructions for this review (optional)" textarea,
  stored per PR, used by the next review; "Followed your … instructions" under the
  recommendation when a review used them. A failed post shows a red box with GitHub's message.

## How it behaves

- Every 45 s (a third of that pace while the window is hidden) it runs one GitHub GraphQL search
  for `is:pr is:open review-requested:@me archived:false`, plus `repo:`/`user:` qualifiers from
  the config's `repos` rules (`owner/repo`, `owner/*`, `-owner/repo`), and updates each PR's state:
  NEW_OR_UPDATED (new, or a new head commit after a review or approval: `[UPDATE]`),
  REVIEWING, READY_APPROVABLE, READY_CHANGES_NEEDED, DONE. DONE PRs stay 24 h; others vanish
  when they leave the search. With `only_new_since_start` (default), the PRs open when Herdr
  starts go into a folded "Older review requests (n)" section below the list (chevron 12 px,
  `[OPEN]` badge in muted, a one-line hint when unfolded, fold state in localStorage, key `e`);
  only later requests and later commits (`[UPDATE]`) appear on top. A new commit or starting a
  review moves an older PR up; older PRs never toast, auto-review or count in the badge. The status line reads "2 repo rules · 31 older below" and opens config.json on click, like the ⚙ header button. New requests, new
  commits and finished reviews toast, and the toast expands the panel.
- "Jetzt reviewen" starts a detached worker; the badge turns `[REVIEWING...]` and the state
  survives reloads. When Claude answers, the PR becomes APPROVABLE or KOMMENTARE.
- Buttons per state: NEW_OR_UPDATED "Jetzt reviewen"; READY_APPROVABLE "Review fertig:
  Approvable → Jetzt approven" (green) and "Trotzdem nur kommentieren"; READY_CHANGES_NEEDED
  "Review fertig: Kommentare hinzufügen" (solid) and "Trotzdem approven"; reviewed states also
  "Erneut reviewen"; always "Auf GitHub öffnen" and "← Zurück zur Übersicht". Posting buttons
  turn `blocked` and say "Sicher? Nochmal klicken: …" for 4 s; a second click posts.
- Keys: list `j`/`k`/arrows, `Enter`, `r`, `v` (review), `o`; detail `Esc`/`h`, `j`/`k` over
  comments, `Space` toggles, `v`, `a`, `c`, `o`. `cmd-shift-g` (`pr-center.toggle`)
  collapses or expands by resizing its own layout block.

## Built from

- One mod, `mods/pr-center/`, `mod.json` `{ "place": "right", "size": 380,
  "focusable": true, "palette": [...] }`; Herdr docks it into the shown layout once. Props:
  `bare: true` drops the card look.
- `main.js` (view), `service.js` (a Hub on `globalThis`, one per source version, shared by
  copies; one copy leads by a 5 s lease and polls), `core.js` (pure, unit-tested logic),
  `strings.js` (de, en), `bin/review-worker.sh`.
- herdr: `exec`, `readTextFile`, `writeTextFile`, `appHome`, `home`, `notify`, `setBadge`,
  `window`, `theme`, `settings`, `layout`, `run("layout.resize", {id, px})`, `nextCommand`,
  `checking`, `props`, `localStorage`; `fs/promises` `mkdir`/`unlink`.
- gpui-base: `v_flex`, `h_flex`, `TextView.markdown`, `Scrollbar.vertical`, `ScrollHandle`.
- Programs: `gh api graphql` (search), `gh pr view`, `gh pr diff`, `gh pr review --approve`,
  `gh api -X POST repos/{o}/{r}/pulls/{n}/reviews --input <file>`,
  `claude -p --output-format json --json-schema <schema> --tools ""`, `sh`, `awk`, `kill`,
  `open`/`xdg-open`.
- Files: `~/.config/herdr-app/data/pr-center/{config.json,state.json,prompt.md,jobs/}`.

## Watch out

- `gh pr list` is scoped to one repository and has no `repository` field; use the GraphQL
  search to get every repository and `headRefOid` in one call.
- An `exec` is capped at 10 minutes and ends with its mod copy, so the review worker runs
  detached (`nohup sh worker …&`) and writes a `code` file last; the panel polls for it.
- `claude -p` needs line numbers it can trust: the worker prefixes each hunk line with its
  new-file number. Validate anchors against the diff before posting; GitHub answers 422 for
  lines outside a hunk. Fold those into the review body.
- Theme colors can be `#rrggbbaa` (glass layouts make `background` fully transparent); replace
  the alpha instead of appending it, and paint the card with `surface`.
- `"transparent"` is not a color: use `#00000000`. `herdr-app check` only renders the first
  page, so check the detail page and the rail in the app.
- Herdr does not hot-reload a symlinked mod folder; sync a copy.
- A collapsed (narrow) block keeps the copy alive and polling; a hidden block would not start
  until shown.
- "Since Herdr start" must not reset when the mod hot-reloads: identify the app by the pid and
  start time of exec's parent (`echo "$PPID $(ps -o lstart= -p "$PPID")"`), cached on globalThis.

- Text states (`TextareaState.new`) throw when made inside `render`: make them in `init` or in
  the event handler that opens the page.
- While a textarea has the keyboard the root `on_key_down` still sees keys: guard single-key
  shortcuts with a `typing` flag set from the field's focus/blur events.
- GitHub requires a body for COMMENT reviews, and refuses to let you approve your own PR.
- A new string key must exist in `strings.js`; a test checks every key the view uses.

## Done when

- `herdr-app check ~/.config/herdr-app/mods/pr-center` passes.
- The panel lists your open review requests with `[NEU]` badges within one poll, and the Dock
  shows their count.
- Opening a PR and pressing "Jetzt reviewen" shows `[REVIEWING...]`, then within a few minutes
  `[APPROVABLE]` or `[KOMMENTARE]` with an English summary and anchored inline comments.
- Unticking a comment and posting leaves it out of the GitHub review; the PR then moves to
  ERLEDIGT as `[DONE]`.
- A push to a reviewed PR turns it into `[UPDATE]` and marks the old review stale.
- `cmd-shift-g` collapses the panel to the counter rail and expands it again.
