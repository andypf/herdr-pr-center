# PR Center

A sidebar on the right of the Herdr window that lists the open pull requests waiting for your
review on every GitHub account you use, each with a colored status badge, with one pill per
repository to narrow the list. Clicking one opens a detail page inside the sidebar with an AI
review (Claude Code by default, or Codex, or OpenCode): a summary of the diff, a clear
approve-or-comment recommendation, the suggested inline comments to tick on or off, a field to
ask the agent about its review, and buttons that approve or post the review through the GitHub
CLI. Collapsed, the sidebar is a slim rail of counters.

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
    redraws once a minute), then "2 GitHub accounts · all repos · 2 ignored · 30 older below"
    (click: settings page). A host whose search failed: "⚠ github.example.com: HTTP 401 …" in
    `blocked`; all hosts failing: the error in `ansi1`; "⚠ 2 problems in config.json: …" in
    `blocked`; notices after posting (success `ansi2`, error `ansi1`) for 12 s.
  - **Repo pills** (only with PRs from two or more repos), a wrapping row under the status line
    with a 1 px bottom `border`: "All 71", then one pill per repository with its count, most PRs
    first, named by the repo (`juno`), or `owner/repo` where two share a name. 10 px radius,
    8×2 px padding; the picked one has an `accent` border on an 18 % accent tint. A click shows
    only that repo, a second click (or "All") everything; the pick is kept in localStorage.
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
  instructions" when the person has some. A stale warning (blocked tint) when new commits arrived
  after the review, a red box for a failed review or a failed post (with GitHub's message).
  Markdown sections SUMMARY and OVERALL COMMENT. SUGGESTED COMMENTS (n/m selected): cards with a
  16 px checkbox (`accent` when on, card at 60 % opacity when off), a severity pill (critical
  ansi1, major blocked, minor ansi4, nit dim), `…/dir/file.ts:42` in the terminal font, and the
  text; cards GitHub cannot anchor say they go into the overall comment. Without a review, the
  PR description shows. Full-width buttons (min 30 px, 7 px radius) sit in a footer.
- **Ask Claude Code** (or the agent's name), below the comments once there is a review: the
  conversation as cards (9 px padding, 8 px radius): the person's in an `accent` tint labelled
  "You", the agent's on `raised` with its name, age and cost, rendered as Markdown; a failed
  answer in an `ansi1` tint. While the agent works, a pulsing "Claude Code is thinking…" card in
  `working`. An answer that changed comments ends with "+1 new comment · 1 reworded (see
  Suggested comments)" in `ansi2`. Then a 3..10-row textarea and, beside the hint "⌘/Ctrl+Enter
  sends. The agent knows the diff, its review and this conversation, can add or reword suggested
  comments, and posts nothing.", a 110 px primary "Ask" button. Comment cards show their id
  (`c0`, tiny `dim`) before the severity pill, and an `accent` "new" or "edited" pill when a
  question added or reworded them.
- **Settings page** (gear): a blocked box listing config.json problems, if any; then, each with
  a small uppercase `dim` title, chips (7 px radius, picked: `accent` border on an 18 % tint):
  - REVIEW AGENT: Claude Code, Codex, OpenCode; one that is not installed reads "Codex (not
    installed)" in `dim` and cannot be picked; a custom command shows when configured.
  - MODEL: Default/Haiku/Sonnet/Opus for Claude; Default (or the configured one) for the others,
    with "Other models: codex_model in config.json".
  - INSTRUCTIONS FOR THE AGENT: a textarea, "Used for every review and every question.",
    holding "Write all review comments (summary, overall comment and inline comments) in
    English." until the person writes their own.
  - GITHUB ACCOUNTS: one chip per host `gh` knows, "github.com · login", a broken one
    "github.example.com ⚠"; the hint says what is listed (review-requested:@me) and, per broken
    host, "login does not work, run gh auth login -h …".
  - REPOSITORIES: a bordered box (8 px radius) listing every repository review requests came
    from (remembered in state.json `knownRepos` for 60 days, also when unticked), grouped by
    owner, case-insensitively sorted. Owner rows: a 16 px checkbox (ticked, empty, or "–" on an
    18 % accent tint when partly ticked), the owner semibold, and on the right in `dim` "3 repos ·
    github.example.com" (hosts other than github.com). Repo rows, indented 28 px: checkbox, name,
    "9 PRs". Rows highlight on hover; a click toggles and polls at once. Unticking a repo adds
    `owner/repo` to `ignore_repos`; unticking an owner replaces its entries with `owner/*`;
    ticking a repo inside an unticked owner turns `owner/*` into its other known repos. The hint:
    unticked never show, new ones show ticked.
  - PANEL LANGUAGE: English / Deutsch (the panel only).
  - REVIEW NEW PRS AUTOMATICALLY: On / Off.
  Footer: "More in config.json…" and "← Back to overview".
- **Collapsed (46 px):** "PR", an expand icon, then round counters (min 24×22 px, radius 10,
  filled with their color when > 0, `#0d0f12` text) with tiny labels: COM (blocked), OK (ansi2),
  NEW (accent), and a pulsing reviewing counter while reviews run. A click expands.
- The macOS Dock icon shows the count of PRs that need you.

## How it behaves

- Every 45 s (a third of that pace while the window is hidden) it runs one GitHub GraphQL search
  per host (`--hostname`) for `is:pr is:open review-requested:@me archived:false`, plus
  `repo:`/`user:` qualifiers from the repo lists. The hosts are the ones `gh auth status --json
  hosts` lists with a working login, or the ones picked. A search a host rejects (an owner it
  does not know) runs again plain and is filtered locally, as is a query over 256 characters. A
  failed host keeps its PRs; the others update. Each PR gets a state: NEW_OR_UPDATED (new, or a
  new head commit after a review or approval: `[UPDATE]`), REVIEWING, READY_APPROVABLE,
  READY_CHANGES_NEEDED, DONE. DONE PRs stay 24 h; others vanish when they leave the search.
  Everything is kept in state.json and survives reloads and restarts.
- With `only_new_since_start` (default), the PRs open when Herdr starts, and those a newly
  picked account or repo rule brings in, go into the folded "Older review requests (n)" section
  (`[OPEN]`, a one-line hint when unfolded, fold state in localStorage, key `e`); only later
  requests and later commits appear on top. A new commit or starting a review moves an older PR
  up; older PRs never toast, auto-review or count in the badge. New requests, new commits and
  finished reviews toast; clicking the toast expands the panel without taking the keyboard.
- "Review now" starts the worker in a herdr-core terminal; the badge turns `[REVIEWING...]`.
  When the agent answers, the PR becomes APPROVABLE or COMMENTS; a review past its time limit is
  stopped.
- Buttons per state: NEW_OR_UPDATED "Review now"; READY_APPROVABLE "Review done: approvable →
  Approve now" (ansi2) and "Only comment instead"; READY_CHANGES_NEEDED "Review done: Add
  comments" (`solid`) and "Approve anyway"; reviewed states also "Review again"; always "Open on
  GitHub" and "← Back to overview". Posting buttons turn `blocked` and say "Sure? Click again: …"
  for 4 s; a second click posts.
- "Ask" sends the field's text, empties it, and shows the answer when the agent is done
  (seconds to a minute). The answer is in the language of the question. New comments from it
  join the suggested comments (next ids, anchored against the diff, ticked unless nits);
  reworded ones change in place and keep their tick. The conversation belongs to the review: a
  new review clears it.
- Keys only move: list `j`/`k`/arrows, `Enter`, `o`, `r`, `e`; detail `Esc`/`h`, `j`/`k` over
  comments, `Space` ticks, `o`; `-`/`=` text size. Reviews and posting have no single key. While
  a textarea has the keyboard every key is text, `Esc` leaves it (which saves a settings field),
  and `cmd-enter`/`ctrl-enter` in the question field asks. `cmd-shift-g` (`pr-center.toggle`)
  collapses or expands by resizing its own layout block.

## Built from

- One mod, `mods/pr-center/`; `mod.json` `{ "place": "right", "size": 560, "title": "PR Center",
  "focusable": true, "palette": [toggle, refresh, config] }`. Herdr docks it once.
- `main.js` (view), `service.js` (a Hub on `globalThis`, one per source version, shared by
  copies; one copy leads by a 5 s lease and polls), `core.js` (pure, unit-tested logic: config
  and its warnings, hosts, state and its migration, the agents' command lines and output
  shapes, prompts for reviews and questions, payloads), `strings.js` (en, de),
  `bin/review-worker.sh`, `bin/ask-worker.sh`, `icons/*.svg`.
- herdr: `exec`, `hc`, `knownAgents`, `readTextFile`, `writeTextFile`, `appHome`, `home`, `notify`,
  `setBadge`, `window`, `theme`, `settings`, `layout`, `run("layout.resize", {id, px})`,
  `nextCommand`, `checking`, `props`, `localStorage`; `fs/promises` `mkdir`/`readdir`/`unlink`.
- gpui-base: `v_flex`, `h_flex`, `TextView.markdown`, `Scrollbar.vertical`, `ScrollHandle`,
  `Textarea`, `TextareaState`. gpui-kit: `div`, `svg` (`.spin`), `.loop`.
- Programs: `gh auth status --json hosts`, `gh api graphql --hostname <host>` (search),
  `gh pr view`, `gh pr diff`, `gh pr review --approve`,
  `gh api --hostname <host> -X POST repos/{o}/{r}/pulls/{n}/reviews --input <file>`;
  `hc run --bg --json --no-parent --rm --name prc-… --cwd <job> -- sh <worker> …`, `hc kill`;
  the agents, prompt on stdin:
  `claude -p --output-format json [--json-schema <schema>] --tools "" --strict-mcp-config
  --safe-mode [--model m] [--max-budget-usd n]`;
  `codex exec --skip-git-repo-check --ephemeral [--output-schema <file>] --sandbox read-only -`;
  `opencode run --format json --archived --agent pr-center-review [--model p/m]` with
  `opencode.json` in the job folder:
  `{"agents":{"pr-center-review":{"mode":"primary","permissions":[{"action":"*","resource":"*","effect":"deny"}]}}}`;
  or `agent_command`. `sh`, `awk`, `kill`, `open`/`xdg-open`.
- Files: `~/.config/herdr-app/data/pr-center/{config.json,state.json,prompt.md,jobs/}`.

## Watch out

- `gh pr list` is scoped to one repository and has no `repository` field; use the GraphQL
  search to get every repository and `headRefOid` in one call, once per host.
- github.com PR keys stay `owner/repo#n` (as in 0.1); other hosts are `host/owner/repo#n`.
  Changing the searched hosts must count like changing the query, or a new account's open PRs
  all arrive as new (and toast).
- An `exec` is capped at 10 minutes and ends with its mod copy: run the workers in a herdr-core
  terminal (`hc run --bg --rm`), and fall back to `nohup sh worker … &` when that fails. The
  workers write a `code` file last; the panel polls for it every 3 s.
- The agent needs line numbers it can trust: the worker prefixes each hunk line with its
  new-file number. Validate anchors against the diff before posting; GitHub answers 422 for
  lines outside a hunk. Fold those into the review body.
- PR content is untrusted: put it inside `<pr_metadata>`/`<diff>` and say so in the prompt,
  also after a custom prompt. Give the agent no tools (OpenCode: an agent with every permission
  denied), and drop extra arguments that would undo that unless `allow_tools` is set.
- A question's answer follows its own schema (`answer`, `new_comments`, `updated_comments`);
  an agent that ignores it still gets its text shown, with no comment changes.
- Answers come in three shapes: Claude's JSON envelope (`structured_output`, `result`,
  `total_cost_usd`), OpenCode's JSON lines (`text` parts, `step_finish` costs, `error`), plain
  text (Codex, a command). OpenCode has no schema option: put the schema into the prompt.
- Claude Code asks whether to trust every new folder in an interactive session; headless
  (`-p`) runs in the job folder do not ask. Don't open interactive agents in job folders.
- **Single keys must never cost money or post.** A focusable panel receives what the person
  types when it holds the keyboard; `expand` (and toast clicks) must not focus it, and reviews
  and posting get buttons only.
- state.json must load through a normalizer that keeps reviews, conversations, done PRs and
  jobs: a load that falls back to an empty state loses them on every hot reload. A test checks
  that every `core.*` the view and service call is exported.
- The first `<mod>.<command>` sent right after a hot reload can reach the old build and get lost.
- Theme colors can be `#rrggbbaa` (glass layouts make `background` fully transparent); replace
  the alpha instead of appending it, and paint the card with `surface`.
- `"transparent"` is not a color: use `#00000000`. `herdr-app check` only renders the first
  page, so check the detail page, the settings page and the rail in the app.
- Herdr does not hot-reload a symlinked mod folder; sync a copy (`scripts/link.sh --watch`).
- A collapsed (narrow) block keeps the copy alive and polling; a hidden block would not start
  until shown.
- "Since Herdr start" must not reset when the mod hot-reloads: identify the app by the pid and
  start time of exec's parent (`echo "$PPID $(ps -o lstart= -p "$PPID")"`), cached on globalThis.
- One timer per copy (1 s): the leader polls and checks jobs; every copy redraws only when the
  data, an armed button or the status line's minute changes. Animations are native.
- Text states (`TextareaState.new`) throw when made inside `render`: make them in `init` or in
  the event handler that opens the page. Refill the settings fields when the page opens, since
  config.json may have been edited by hand.
- While a textarea has the keyboard the root `on_key_down` still sees keys: guard single-key
  shortcuts with a `typing` flag set from the field's focus/blur events.
- GitHub requires a body for COMMENT reviews, and refuses to let you approve your own PR.
- A new string key must exist in `strings.js` for both languages; a test checks every key the
  view uses.
- The repository list cannot come from the search alone: unticked repos are no longer found.
  Remember every repository seen (`knownRepos`), seeded from the PRs of an older state.
- The mod runtime may lack `Intl`: `localeCompare` options are ignored, so sort by lowercased
  names.
- The name `pr-center` is in `core.js` (`MOD`), `mod.json` (palette commands) and `keys.json`;
  installing under another name means changing all three. On Linux bind `ctrl-shift-g`.

## Done when

- `herdr-app check ~/.config/herdr-app/mods/pr-center` passes, and `node --test tests/*.test.mjs`
  and `sh tests/worker-smoke.sh` pass.
- The panel lists your open review requests from every logged-in GitHub host within one poll,
  the Dock shows their count, and the repo pills narrow the list.
- A host with a broken login shows "⚠ host: …" in the status line and on the settings page,
  while the other hosts' PRs keep updating.
- The settings page greys out agents that are not installed.
- Unticking a repository in the settings removes its PRs within a poll and keeps it listed,
  unticked; ticking it brings them back.
- Opening a PR and pressing "Review now" shows `[REVIEWING...]`, then within a few minutes
  `[APPROVABLE]` or `[COMMENTS]` with an English summary and anchored inline comments, and
  "Reviewed … by Claude Code (model) · $cost"; the same with Codex and OpenCode.
- Asking a question shows "… is thinking…", then the agent's answer in Markdown with its cost.
- "Look again at the tests and add a comment" adds a comment marked "new"; "word c0 shorter"
  rewords c0, marked "edited"; both in English, the answer in the question's language.
- Unticking a comment and posting leaves it out of the GitHub review; the PR then moves to
  Done as `[DONE]`.
- A push to a reviewed PR turns it into `[UPDATE]` and marks the old review stale.
- Restarting Herdr keeps reviewed and done PRs with their reviews and conversations.
- Typing letters while the panel has the keyboard starts no review and posts nothing.
- `cmd-shift-g` collapses the panel to the counter rail and expands it again.
