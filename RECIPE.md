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
base−2.5 (10.5), rail labels base−3.5. The header does not scale (its titles follow Herdr's UI
font, not the offset).

Every color comes from Herdr's `theme()` (the layout's look, Settings > Look and its color
overrides, light or dark), mapped once to roles in `palette()` in main.js: *attention* =
`blocked` (waits on you), *running* = `working`, *finished* = `done`, *error* = `ansi1`, *success*
= `ansi2`, *info* = `ansi4`, *focus* = `ring` (keyboard focus on fields and comment cards),
*mark* = `selection` (the commented diff line), *card* = `raised`, *float* = `popover` (the key
help), *strong border* = `input`. Text on a filled color is the theme's own `background` or
`foreground`, whichever contrasts more. Fonts: Herdr's UI font, and the terminal font
(`settings().font_family`) for paths, diffs and keys.

- **Expanded (560 px by default, right edge of the layout):** a card in theme `surface`, 12 px
  radius, 1 px `border` (props `bare: true` drops the card look).
  - **Header**, 42 px, `chrome` background, 1 px bottom `border`. On the list: "PR Center" (UI
    font + 0.5, semibold) and a `blocked` pill with the number of PRs under *Needs you*. On the
    detail page: a back button named after where it leads, `‹ PRs` (goes back like Esc), 28 px
    high, 84 to 200 px wide (content centred, the label truncates), radius 7: navigation, so it
    carries the accent and stands apart from the grey cards below: an 18 % `accent` fill, a 55 %
    `accent` border, semibold `accent` label and `chevron-left.svg`; hover 28 % and a full
    `accent` border. Then `repo#n` as the semibold title beside it, and right after it the
    review's state as a pill (fully rounded, 12 % tint, 33 % border), since the header never
    scrolls: "⟳ Reviewing…" (`working`, `spinner.svg`), "⟳ Posting…" (`ansi4`), "✓ Approvable"
    (`ansi2`), "✎ 3 comments" (`blocked`), "✗ Review failed" (`ansi1`), "✓ Approved" (`done`). On the settings page `‹ PRs`
    (or `‹ repo#n` when opened from a PR) and "Settings". On the right 26 px icon buttons with
    15 px SVG icons: `search.svg` (list only), `help.svg` (toggles the key help), settings gear
    and `»` collapse (no refresh: the status line's "updated …" does it). Icons are `muted`, turning `foreground` on a `hover` background; search, help and
    the gear sit on `selected` while on. Every icon has a tooltip and an accessibility label.
    Before the icons, from 360 px of panel width: `A−` and `A+` (26 px high, the letters at UI
    font −2 and +2 with a small −/+ at UI font −3, `muted`, `dim` at the limits), then a 1×16 px
    `border` divider; they change `font_size_offset` like − and + on the keyboard and like the
    TEXT SIZE row in the settings.
  - **Key help** (the ? button, Esc closes): a `popover` card under the header, "KEYS", one row
    per key: the keys as small bordered chips in the terminal font, what they do in `muted`, and
    "Reviews and posting: buttons only." It lists the page's keys (list or detail).
  - **Status line**, one line of small `dim` text, on the list only: "⟳ updated 3m ago · 2 GitHub
    accounts · all repos · 2 ignored" (minutes, so it redraws once a minute). "updated …" with
    `refresh.svg` refreshes (`spinner.svg` with `.spin(900)` while polling); the rest opens the
    settings page. Below it, on every page (the detail and settings pages show the block only
    then), only what needs attention: "GitHub rate limit: next update in 6m" in `blocked`, a host whose
    search failed ("⚠ github.example.com: HTTP 401 …", `blocked`), all hosts failing (the error
    in `ansi1`), "⚠ 2 problems in config.json: …" (`blocked`), notices after posting (success
    `ansi2`, error `ansi1`) for 12 s.
  - **Search** (`/` or the search icon): a 30 px field under the status line (`raised`, `input`
    border, `ring` while typing) with a search icon and, once there is text, a clear ×. Every
    word must appear in the title, `owner/repo#n`, author, head branch or a label. While
    searching every lane is unfolded and empty ones go; none matching: "No PR matches “x”".
    Esc empties and closes it, Enter gives the keyboard back to the list.
  - **Repo pills** (only with PRs from two or more repos), a wrapping row under the status line
    with a 1 px bottom `border`: "All 71", then one pill per repository with its count, most PRs
    first, named by the repo (`juno`), or `owner/repo` where two share a name. 10 px radius,
    8×2 px padding. Additive and exclusive: a click adds the repo to those shown (several at
    once; none picked shows all), again takes it out; ⌥-click or right-click hides it ("−juno",
    struck through, `dim`, a 40 % `ansi1` border), again shows it; "All" clears both. Shown ones
    have an `accent` border on an 18 % accent tint. Kept in localStorage `prc.repoPick`
    (`{inc, exc}`; 0.3's single `prc.repoFilter` becomes `inc`); repos that left the list count
    as not picked. The pills (and the search) narrow the Closed section too. A pill whose
    repository has PRs under *Needs you* (counted over all repos, whatever is picked) starts with
    a 6 px `blocked` dot; its tooltip and accessibility label add "1 needs you". The **Drafts switch**
    sits at the end of the status line's first row, list only: a small pill with a checkbox,
    "Drafts 3" (the drafts the last search found, shown or not, `Hub.draftCount`; on: `accent`
    border and tint); a click toggles `include_drafts` and polls at once; it shows only while
    there are drafts or they are shown.
  - **List, by urgency:** sections "Needs you (n)" (title in `blocked`; with none, one line:
    "Needs you" and, on its right, "✓ Nothing right now" in `ansi2`), "Up next (n)", a folded
    "When you have time (n)", a folded "Done (n)" and a folded "Closed (n)" (see below). "When you have time" lists the PRs that
    can wait, then the bots' dependency updates, each a row like the others. Its header carries
    "Review n updates" on the right, folded or not (an `accent` 10 % tint with a 30 % border;
    armed: "Sure? Start n reviews" on `blocked`). Folding has a chevron at the meta size and is
    kept in localStorage (`prc.open.<section>`); `e` folds "When you have time", `d` "Done";
    searching unfolds all. Rows: 7 px radius, `selected` for the keyboard cursor (only while
    the panel has the keyboard, `handle.is_focused()`), `hover` on hover, a tooltip with the
    full reason ("Asked of your team, and nobody has reviewed it yet. Waiting 3d."). A title's
    conventional-commit prefix (`chore(deps):`, at most 140 px) is `dim`, the rest follows, so
    the words that tell PRs apart lead. Every row has two lines, 10×7 px padding, so title,
    author, number and badge are always in view.
    Line 1: a 7 px dot in the lane's color (`blocked` needs you, `accent` up next, `dim` later,
    `done` done, `working` and pulsing while reviewing: Herdr's agent colors), the title (base
    size, medium under Needs you, `muted` under later and done) and on the right the waiting time, `blocked` when overdue
    under Needs you only (red elsewhere would contradict the lane). Line 2, indented 14 px: the
    reason as a badge, always ("Post 3 comments", "Re-review", "security", "Waiting on you",
    "@frontend-core", "Dependency update", …; tiny semibold, a fully rounded pill (7 px side padding), the lane's color at
    12 % fill, 33 % border; a quiet `muted` one, 8 %/15 %, where it can wait); then `@author` in `muted`, `#number` in `dim` (`repo#number` while the list
    shows several repos and no pill is picked), CI (✓ ansi2, ✗ ansi1, • dim), and on the right
    `+adds −dels` (ansi2, ansi1 at 80 %). A failed review adds a line in `ansi1`. Each row's accessibility label reads
    title, reason, author, `owner/repo#n` and waiting time.
- **Detail page** (replaces the list, its own scroll area per PR, so each opens at its top): the
  reason as a pill in the lane's color (12 % tint, 33 % border), `owner/repo#n` and, on the right
  of that line, the PR's link in the back button's accent style: "GitHub" with `external.svg`
  after it (from 420 px of panel width; narrower, just the icon). It belongs to the PR, so it is
  in the content, not in the header's navigation; the title at base+3 semibold; "by author · waiting 3d"; the full
  reason in `dim`; `base ← head`, `+adds` (ansi2), `−dels` (ansi1), file count; after posting
  "Approved 3m ago · 2 comment(s)" (or "Requested changes …", "Saved as a draft on GitHub …") in
  ansi2. A recommendation box tinted by result (`14` alpha
  background, `55` border): approve ansi2 "✓", comments blocked "✎", running `working` and
  pulsing, with one `dim` line "Reviewed 2m ago by Claude Code (claude-opus-…) · $0.22 · Read
  the repository at the PR's head · Followed your instructions" and, on its right, a "Re-run"
  text button. A stale warning (blocked tint) when new commits arrived
  after the review, a red box for a failed review or a failed post (with GitHub's message).
  Markdown sections SUMMARY and OVERALL COMMENT (the latter with an "Edit" text link that turns
  it into a textarea with Cancel and an accent Save, "⌘/Ctrl+Enter saves · Esc cancels").
  Markdown everywhere (summary, overall comment, answers, the PR description) goes through
  `core.richText`: raw HTML stays off, GitHub's usual tags become their Markdown (`<b>`, `<a>`,
  `<br>`, `<img>` as a link, headings, lists, `<pre>`; comments dropped; other known tags
  stripped, unknown ones such as `List<T>` kept as text; code spans and fences untouched), `> [!WARNING]`
  and the other alerts get a "⚠ Warning" heading, and every `<details>` is a foldable block (7 px
  radius, `border`, a 2.5 % foreground tint; a chevron and the summary as its header; folded
  unless `open`, as on GitHub; the fold is remembered while the panel lives). SUGGESTED COMMENTS (n/m
  selected), with "All" and "None" text links on the right of the title: cards with a 16 px
  checkbox (`accent` when on; off: a 4 % foreground tint and `muted` text, full opacity), a
  severity pill (critical ansi1, major blocked, minor ansi4, nit dim), `…/dir/file.ts:42` in the
  terminal font, then up to 5 lines of the diff around the line (inside its hunk; terminal font,
  tiny, new-file number in `dim`, `+` ansi2 / `-` ansi1, the commented line on an `accent` tint,
  a bordered box on a 4 % foreground tint, the commented line on `selection`), and the text; an
  "Edit" text link in the card's header line edits it in place (the card stops toggling while
  it does). A comment with a suggested change shows it under the text: "Suggested change" in
  `ansi2` (tooltip: posted as a GitHub suggestion) with a "Remove change" link, and the new lines
  with a `+` in the terminal font on an 8 % `ansi2` tint. Cards GitHub cannot anchor say they go
  into the overall comment. The comment cards are direct children of the page's scroll area, so
  `j`/`k` scroll the picked one into view; its border is `ring`. Without a review, the PR
  description shows (the first 20 000 characters). Footer (only when there is something to
  do; it never scrolls, so what a click there started shows there): while a review starts, runs
  or posts, the main button's place holds a progress bar (spinner, 10 % tint of `working`, or
  `ansi4` for posting): "Claude Code is reviewing… 1:23", the time ticking each second, with a
  "Stop review" text button below (twice to confirm; `stopReview` kills the job, removes its
  folder and puts the PR back as it was, without error or toast). A review that ends while its
  page is open adds a line above the button, "✓ Review ready: see the result above ↑" (`ansi2`)
  or "✗ The review failed: see why above ↑" (`ansi1`); a click scrolls to the recommendation. before posting, a centred `dim` line saying what goes out ("3 of 4 comments · with the
  overall comment · on a30d9a0"), one main button at full width (min 30 px, 7 px radius;
  approve `ansi2`, "Post n comments" and "Review now" Herdr's `solid`) and below it the other
  choices as quiet `muted` text buttons in a centred row, each armed like the main one:
  approvable: "Comment instead of approving" · "Draft on GitHub"; comments: "Request changes" ·
  "Approve instead" · "Draft on GitHub". The first review on a company host replaces the
  footer with a question on a 7 % `blocked` tint: "Send this PR's diff and description from
  github.example.com to Anthropic?" (the provider; for OpenCode the one in `opencode_model`), why
  to check, and Cancel / "Allow and review" (primary). The footer's is the page's only primary
  button: "Ask" in the question area is a secondary one.
- **Ask Claude Code** (or the agent's name), below the comments once there is a review: the
  conversation as cards (9 px padding, 8 px radius): the person's in an `accent` tint labelled
  "You", the agent's on `raised` with its name, age and cost, rendered as Markdown; a failed
  answer in an `ansi1` tint. While the agent works, a pulsing "Claude Code is thinking…" card in
  `working`. An answer that changed comments ends with "+1 new comment · 1 reworded (see
  Suggested comments)" in `ansi2`. Then a 3..10-row textarea and, beside the hint "⌘/Ctrl+Enter
  sends. The agent knows the diff, its review and this conversation, can add or reword suggested
  comments, and posts nothing." (`flex_1().min_w(0)`, so it wraps), a 110 px `flex_none`
  secondary "Ask" button. Comment cards show their id
  (`c0`, tiny `dim`) before the severity pill, an `accent` "new" or "edited" pill when a
  question added or reworded them, and what the comment rests on (`basis`): "✓ Checked" on a
  `ansi2` tint when the agent verified it in the checkout, "Unverified" in `blocked` with a 35 %
  border when it rests on code outside the diff (tooltip: check it yourself; not ticked by
  default); a comment on the diff alone has no pill; and "Discussed by @ann" on a 12 % `ansi4`
  tint when an open thread on the same file is within 2 lines (`discussed`; tooltip with who and
  the line; a click opens the thread on GitHub, without ticking the card). The recommendation
  box's info line adds "Knew 3 open threads".
- **Settings page** (gear): a blocked box listing config.json problems, if any; then groups
  with a base+1 semibold title over a 1 px `border` rule, ordered by what the person wants done:
  *Review* (agent, model, instructions, repository guides), *Automation* (review new PRs
  automatically, checks outside the diff: Ask me / Always, reviews at once 1–4), *Costs* ("Last 7
  days: $3.80 · 14 reviews · 6 checks · 3 questions + 2 without a cost report" from
  `state.costs`; with Claude Code the limit per review, the limit per check and the model for
  checks: Like the review / Haiku / Sonnet / Opus; with another agent a line that limits need
  Claude Code), *Notifications* (toasts on or off), *Panel* (language, text size), *Pull requests* (accounts, company hosts, repositories, last
  because it is long) and *Advanced* (`core.advancedChanges`: every key outside
  `SETTINGS_KEYS` that differs from its default, "key  value" in the terminal font in a bordered
  box, or "Everything else is at its default", and "More in config.json…"). *Automation* opens
  with a small bordered box that says what the two kinds of run are, before any setting names
  them: **Review** (every PR: the diff, one run, findings and checks), **Search** (free, no
  agent: the PR's files searched for each check) and **Check** (only what the search left open:
  an agent reads just those files); the cost hints refer to it. Each hint below a setting is one
  short line; an ⓘ (`help.svg`, `dim`) after its title opens the details under the setting on a
  click (a 6 % `accent` box: the text, then "config.json" and the key in the terminal font; the
  ⓘ on an `accent` tint while open), a second click closes them; the tooltip only says
  "Details". Each setting has a small uppercase `dim` title and
  a control by kind: one choice of a few is a segmented control (a bordered 4 % foreground
  track, 8 px radius; the picked segment filled with a 25 % `accent` tint, semibold
  `foreground`, the others bare `muted` text; one that cannot be picked faded); several on/off
  choices are a checkbox list like the repositories; yes/no is a switch:
  - REVIEW AGENT: Claude Code, Codex, OpenCode; one that is not installed reads "Codex (not
    installed)" in `dim` and cannot be picked; a custom command shows when configured. The hint
    says how locked down the picked agent is (Claude: no tools at all; Codex: read-only sandbox,
    can still read files; OpenCode: every permission denied, global plugins still load).
  - COST LIMIT PER REVIEW (Claude Code only): $0.50 / $1 / $2 (default) / $5 / None
    (`max_review_cost_usd`, `COST_LIMITS`), for every review and question (`costLimited`).
  - CHECKS OUTSIDE THE DIFF: "Ask me" (default) / "Always" (`verify_auto`); the hint: reviews read
    the diff only, a search settles most checks for free, an agent (Sonnet, at most $0.50,
    `verify_model`, `verify_cost_usd`) checks the rest after you allow it, or always.
  - LIMIT PER CHECK (Claude Code only): $0.25 / $0.50 (default) / $1 / $2 / None
    (`verify_cost_usd`, `VERIFY_LIMITS`). A run stopped at a cost limit names that limit by its
    setting's title ("Cost limit per review" for reviews and questions, "Limit per check" for a
    check, which keeps the review), and the error shows an "Open settings" text button (the
    review's error box, the checks card, the question's answer card).
  - FOLLOW THE REPOSITORY'S GUIDES AND SKILLS: a switch (`repo_guides`, on); guides in full,
    skills by name and description, a check in the repository reads a skill in full where it
    applies. The recommendation box's info line adds "Followed the repository's guides (3
    guides, 5 skills)" and, after a check in the repository, "checks $0.12".
  - MODEL: Default/Haiku/Sonnet/Opus for Claude; Default (or the configured one) for the others,
    with "Other models: codex_model in config.json".
  - INSTRUCTIONS FOR THE AGENT: a textarea, "Used for every review and every question. Saved as
    you type." (0.8 s after the last key, and on leaving the field; "✓ Saved" for 2.5 s),
    holding "Write all review comments (summary, overall comment and inline comments) in
    English." until the person writes their own.
  - GITHUB ACCOUNTS: a checkbox row per host `gh` knows, the login on the right in `dim` (a
    broken one: ⚠ in `blocked`); the hint says what is listed (review-requested:@me) and, per broken
    host, "login does not work, run gh auth login -h …".
  - REVIEWS ON COMPANY HOSTS (only when a host other than github.com is searched or allowed):
    a checkbox row per such host, ticked when it is in `review_hosts`; a click allows or revokes. The
    hint: a review sends the diff to the agent's provider; ticked hosts review without asking.
  - REPOSITORIES: a bordered box (8 px radius) listing every repository review requests came
    from (remembered in state.json `knownRepos` for 60 days, also when unticked), grouped by
    owner, case-insensitively sorted. Owner rows: a 16 px checkbox (ticked, empty, or "–" on an
    18 % accent tint when partly ticked), the owner semibold, and on the right in `dim` "3 repos ·
    github.example.com" (hosts other than github.com). Repo rows, indented 28 px: checkbox, name,
    "9 PRs". Rows highlight on hover; a click toggles and polls at once. Unticking a repo adds
    `owner/repo` to `ignore_repos`; unticking an owner replaces its entries with `owner/*`;
    ticking a repo inside an unticked owner turns `owner/*` into its other known repos. The hint:
    unticked never show, new ones show ticked.
  - PANEL LANGUAGE: English / Deutsch (the panel only). The text fields' placeholders follow at
    once (the fields are made again, never while one has the keyboard).
  - TEXT SIZE: `A−` `14 px` `A+` (30×28 px bordered buttons, `dim` at the limits): Herdr's UI
    font size plus `font_size_offset`; − and + while the panel has the keyboard too.
  - REVIEW NEW PRS AUTOMATICALLY: a 30×17 px switch on the right of the title (`accent` track
    and `accent_foreground` knob when on, `input` track otherwise), with a hint that bots and
    hosts not allowed are skipped.
  At the end, "Ranking, limits and programs are in config.json." and a "More in config.json…"
  text button. No footer: back is the header's ‹.
- **Collapsed (46 px):** "PR", an expand icon, then round counters (min 24×22 px, radius 10,
  filled with their color when > 0, text the theme's `background` or `foreground`, whichever
  contrasts more with the fill) with tiny labels: YOU (blocked, needs you), NEXT (accent), and a pulsing reviewing
  counter while reviews run; each has a tooltip ("Needs you", …). A click
  expands. Header icons have tooltips and accessibility labels too.
- The macOS Dock icon shows the count under *Needs you*.

## How it behaves

- Every 45 s (a third of that pace while the window is hidden) it runs one GitHub GraphQL search
  per host (`--hostname`) for `is:pr is:open review-requested:@me archived:false`, plus
  `repo:`/`user:` qualifiers from the repo lists. The hosts are the ones `gh auth status --json
  hosts` lists with a working login, or the ones picked. A search a host rejects (an owner it
  does not know) runs again plain and is filtered locally, as is a query over 256 characters. A
  failed host keeps its PRs; the others update. The search also asks for `reviewRequests`
  (`asCodeOwner`, user or team), `ReviewRequestedEvent`s (when each was asked), `latestReviews`,
  `reviewDecision`, the last commit's `statusCheckRollup`, `labels` and `author.__typename`; a
  host that answers "Field … doesn't exist" gets the basic query from then on. Each PR gets a state: NEW_OR_UPDATED (new, or a
  new head commit after a review or approval: `UPDATE`), REVIEWING, READY_APPROVABLE,
  READY_CHANGES_NEEDED, DONE. DONE PRs stay 24 h; others vanish when they leave the search.
  A second search per host (`followup_query`: `is:pr is:open reviewed-by:@me -author:@me
  archived:false`, same qualifiers; rich hosts only) finds the PRs you reviewed: GitHub drops
  you from `reviewRequests` once you review. `followUps` keeps those whose `latestReviews` entry
  of yours (`submittedAt`, `commit { oid }`) is on another commit than the head and is no
  approval or pending review, marked `pr.followup`. A second follow-up search,
  `comment_followup_query` (`commenter:@me -author:@me -reviewed-by:@me`), finds PRs you only
  commented on; the rich query brings `comments(last: 20)`, and one is a follow-up when the head
  commit's `committedDate` is after your last comment (`followup.oid` null); `withFollowUps` adds them after the requests
  (a request wins). `watchedQuery` (both queries) is the baseline's query, so the first poll
  after a change folds what it finds into older. A failed follow-up search keeps that host's
  follow-ups (`followupFailed`).
  Everything is kept in state.json and survives reloads and restarts.
- Lanes (`priorityOf` in core.js, checked in this order; "you" is the host's `gh` login):
  DONE → done. A finished, not stale agent review → *Needs you*: "Post n comments" (n ticked) or
  "Ready to approve". A follow-up (found by `followup_query`, not asked again) → *Needs you*,
  "Updated since your review" (a bot's: later), waiting since the head commit's
  `committedDate`. A review you posted (`done`), or your own GitHub review while you are asked
  again → "Re-review". A bot (GitHub App, or `bot_authors`) with an `urgent_labels` label →
  first in *Up next*; any other bot → later, "Dependency update" (listed after the lane's other PRs). Waiting over
  `stale_after_days` (30) → later, "Stale". An urgent label → needs you; a `release/*` or
  `hotfix/*` base → needs you. Draft, failing CI, `reviewDecision: APPROVED` → later. Asked of
  you (or as code owner with no person asked) and waiting over `review_sla_hours` (24) of
  working time (Monday to Friday, local) → needs you, "Waiting on you"; with someone else's
  approval → needs you, "Others approved"; else *Up next*, "Asked you" / "Code owner". Asked of
  a team: someone else reviewed → later, "<login> is on it"; else *Up next*, "@team". A running
  review keeps its lane and says "Reviewing…". Waiting = since the request (yours, else the
  latest team one), else since the panel first saw the PR. Needs you sorts post/approve,
  re-review, label/release, overdue, others approved; every lane then by waiting, oldest first.
- Only *Needs you* counts in the header pill, the rail's YOU and the Dock. Toasts: new requests
  that land under needs you or up next and are not from bots, and new commits that put a PR
  under needs you; finished reviews. With `only_new_since_start` (default), PRs open when Herdr
  starts, and those a newly picked account or repo rule brings in, never toast or auto-review,
  but rank in their lanes like any other. Clicking a toast (`pr-center.show`) expands the panel
  and opens the PR it named, without taking the keyboard. Herdr draws toasts at the window's
  bottom right, over the panel's footer buttons, and a mod cannot move them; so the panel sends
  none while someone works in it (`Hub.working`: the window is active and an expanded copy shows
  a PR or the settings; each copy reports its page on every draw), and none for a post the
  person just clicked (the status line says it). The list, the header's count and the Dock show
  what came in meanwhile.
- "Review n updates" (two clicks) queues the lane's unreviewed dependency updates; the leader starts them as
  `max_parallel_reviews` allows, skipping hosts not allowed. `auto_review` never reviews bots.
- "Review now" starts the worker in a herdr-core terminal; the badge turns `REVIEWING...`.
  When the agent answers, the PR becomes APPROVABLE or COMMENTS; a review past its time limit is
  stopped.
- Buttons per state: NEW_OR_UPDATED "Review now" (`solid`; "Review again" when it has a history);
  READY_APPROVABLE "Approve" / "Approve with n comments" (ansi2) and the text buttons "Comment
  instead of approving" · "Draft on GitHub"; READY_CHANGES_NEEDED "Post n comments" / "Post the
  overall comment" (`solid`) and the text buttons "Request changes" · "Approve instead" /
  "Approve with n comments" · "Draft on GitHub"; DONE none. "Re-run" in the recommendation box
  for reviewed PRs. Posting buttons turn `blocked` and say "Sure? Click again: …" for 4 s; a
  second click posts. Events: APPROVE, COMMENT, REQUEST_CHANGES (COMMENT and REQUEST_CHANGES
  get "See inline comments." without an overall comment), and none for the draft: a pending
  review, after which the panel opens the PR's files on GitHub to finish it there.
- Ticked comments with a suggestion post it as a ```` ```suggestion ```` block on their line;
  folded into the body (no anchor) it goes as a plain code block, since it would not apply.
- On a host other than github.com that is not in `review_hosts`, "Review now", "Review again"
  and "Re-run" open the consent question in the footer instead (see the detail page); "Allow
  and review" adds the host to `review_hosts` and starts the review. `auto_review` skips PRs on
  hosts not allowed.
- A review reads the diff only (`--tools ""`): no checkout, one turn, the cost limit. It returns
  `checks` (optional, at most 8): a question, a literal `search` text, a glob `paths`, the
  `comment` it decides (its index, turned into the comment's id), and `if_found` / `if_missing`
  (refuted, confirmed, unclear). `CHECKS_RULE` makes it write claims about code outside the diff
  as questions with a check, and add a check (`comment: null`, `if_found: unclear`,
  `if_missing: refuted`) for each renamed, removed or re-typed export, UI text, key or route.
  Then `runChecks` (no tokens; its own state `Hub.checking`, so posting stays possible):
  `bin/checkout.sh` into the review's folder at the reviewed commit (by SHA; the PR's head when
  the host refuses, `checkout.ref`), one `grep -rIcF -- <text> .` per open check (an argument,
  never part of the command; grep's exit 2 or a timeout leaves the check open with "1 search
  failed"), `decideCheck` (hits inside `paths`, minus the lines the PR adds itself with that text,
  `addedMatches`; prose such as READMEs and changelogs only when `paths` names prose; most matches
  first), `applyChecks` (a comment follows its
  strongest verdict, only for checks decided just now so a tick the person set again stays:
  refuted unticks it and marks it "No issue", confirmed makes it verified and
  ticks it). Checks still open show under *Checks outside the diff* with "Check in the
  repository · at most $0.50" (`startVerify`) and "I'll check it myself" (`skipVerify`: status
  `manual`). Open checks without a checkout (the search never ran, Herdr restarted meanwhile)
  show "Search the PR's files". `startVerify` takes `Hub.verifyStarting` before any await (one
  run per double click) and runs `bin/ask-worker.sh` with `verifyPrompt` (only the open checks,
  their comments with the diff of their files, the search results, the guides), `VERIFY_SCHEMA`
  (`results[] {id, outcome, note}`, `new_comments`), the checkout and guides readable, and
  `{ model: verify_model, budget: verify_cost_usd }`; `applyVerify` sets each verdict (a skipped
  check becomes unclear, never open again), follows with `applyChecks`, and merges new comments
  like a question's. Its cost joins the review's (`verifyCost`); a failure stays as `checksError`
  with "Try again".
- The checkout (`bin/checkout.sh`, also the review worker's with a clone URL) fetches `pull/<n>/head` with `--depth 1` into the job
  folder's `src/` (gh as git's credential helper, `GIT_TERMINAL_PROMPT=0`), deletes `.git` and
  the secret-looking files of `SECRET_FILES` (matched case-insensitively, `find -iname`), and
  checks out with `core.symlinks=false` and `GIT_LFS_SKIP_SMUDGE=1`; every file over 10 KB with a
  line over 2000 characters (not prose: `.md`, `.txt`, `.rst`, …) is replaced by the one-line
  note "[Machine-written file (N bytes, very long lines): left out of the checkout. Search its
  source instead.]", the same rule as the diff's filter, so a Grep in a compiled message catalog
  cannot pour a 100 KB line into the context; it writes `checkout` (`yes`/`no`). A failed
  checkout leaves the checks open with the error; questions about a review whose checks checked
  the PR out may read the same checkout.
- **Closed PRs you were part of.** Every 5 minutes (in the poll) one `CLOSED_GRAPHQL` call per
  host runs three aliased searches, `is:pr is:closed archived:false closed:>=<time>` with
  `author:@me`, `reviewed-by:@me -author:@me` and `commenter:@me -author:@me -reviewed-by:@me`,
  reaching back 10 minutes before the last look (the first look a day, quietly).
  `closedResults` gives one item per PR (`why` authored > reviewed > commented; ignored repos
  left out), `mergeClosed` keeps them `done_retention_hours` in state.json `closed` (with
  `closedCheckedAt`; `normalizeState` keeps both) and names the new ones. Those toast ("Merged:
  owner/repo#n", or "3 PRs you were part of were merged or closed"; a bot's PR only when it is
  yours; a click runs `pr-center.closed`, which expands the panel and unfolds the section). A
  DONE entry whose PR is closed now leaves Done. The list's folded "Closed (n)", newest first:
  rows like the others, the dot and a pill "Merged" in `done` (or "Closed" in `dim`), then
  "Yours" / "You reviewed" / "You commented", `@author`, the number; the time since it closed
  on the right; a click opens it on GitHub, the tooltip says who merged it.
- **Follow-up reviews.** "Review now" on a PR you reviewed before reads `PREVIOUS_GRAPHQL`
  (your `reviews` and the `reviewThreads` you opened, with replies, `isResolved`, `isOutdated`);
  `previousReview` gives `since` (the commit of your latest review), your review bodies and the
  threads as `p0`, `p1`, … (bodies cut at 1500, replies at 800 characters), or null (first
  review: none of yours, or yours is on the head). It goes to `previous.json`, their files to
  `previous-paths.txt`, and, when `compare/<since>...<head>` says `ahead`, its diff to
  `interdiff.patch`. The worker then sends, after the metadata, `<earlier_review_X>` (the
  JSON), "Changes since your earlier review" (the interdiff, annotated) and "The PR's current
  diff of the files your earlier comments are on"; without an interdiff (rebased,
  force-pushed) the whole diff and a note. The prompt is `FOLLOWUP_PROMPT` (a custom
  `review_prompt_file` is for first reviews), the schema `FOLLOWUP_SCHEMA` (`previous_comments`:
  `id`, `status` addressed | partly | not_addressed | disputed, `note`). `mergePrevious` puts the
  verdicts on the threads (a missing one: not_addressed) as `review.previous`, with
  `review.followup` (`since`, `interdiff`). The detail page shows them after the summary:
  "YOUR EARLIER COMMENTS (2 of 3 addressed)", one card each (the verdict as a pill: addressed
  `ansi2`, partly `working`, not addressed `ansi1`, disputed `ansi4`; `path:line`; resolved /
  outdated; your comment and the author's last reply, shortened, in `dim`; the agent's note;
  a click opens the thread). The recommendation's line says "Follow-up of your review of
  a1b2c3d: the changes since" (or "the whole diff").
- "Ask" sends the field's text, empties it, and shows the answer when the agent is done
  (seconds to a minute). The answer is in the language of the question. New comments from it
  join the suggested comments (next ids, anchored against the diff, ticked unless nits);
  reworded ones change in place and keep their tick. The conversation belongs to the review: a
  new review clears it.
- Keys only move: list `j`/`k`/arrows, `Enter`, `/` search, `o`, `r`, `e`, `d`; detail
  `Esc`/`h`, `j`/`k` over comments, `Space` ticks, `o`; `-`/`=` text size. Reviews and posting
  have no single key. While a field has the keyboard every key is text, `Esc` leaves it (the
  search also empties, an edit is dropped), and `cmd-enter`/`ctrl-enter` asks in the question
  field and saves an edit. `cmd-shift-g` (`pr-center.toggle`)
  collapses or expands by resizing its own layout block.

## Built from

- One mod, `mods/pr-center/`; `mod.json` `{ "place": "right", "size": 560, "title": "PR Center",
  "focusable": true, "palette": [toggle, refresh, config] }`. Herdr docks it once.
- Icons: `chevron-left`, `chevron-right`, `chevron-down`, `external`, `help`, `settings`,
  `refresh`, `spinner`, `expand`, `collapse`, `search`, `edit`, `close` (24×24, `currentColor`
  strokes).
- `main.js` (view), `service.js` (a Hub on `globalThis`, one per source version, shared by
  copies; one copy leads by a 5 s lease and polls), `core.js` (pure, unit-tested logic: config
  and its warnings, hosts, state and its migration, the agents' command lines and output
  shapes, prompts for reviews and questions, payloads), `strings.js` (en, de),
  `bin/review-worker.sh`, `bin/ask-worker.sh`, `icons/*.svg`.
- herdr: `exec`, `hc`, `knownAgents`, `readTextFile`, `writeTextFile`, `appHome`, `home`, `notify`,
  `setBadge`, `watchFolder` (the jobs folder: a worker's `code` file is picked up at once), `window`, `theme`, `settings`, `layout`, `run("layout.resize", {id, px})`,
  `nextCommand`, `checking`, `props`, `localStorage`; `fs/promises` `mkdir`/`readdir`/`unlink`.
- gpui-base: `v_flex`, `h_flex`, `TextView.markdown`, `Scrollbar.vertical`, `ScrollHandle`,
  `Textarea`, `TextareaState`, `Input`, `InputState`. gpui-kit: `div`, `svg` (`.spin`), `.loop`.
- Programs: `gh auth status --json hosts`, `gh api graphql --hostname <host>` (search),
  `gh pr view` (with `reviews,comments`, the last 20 of each, bodies cut at 1500 characters by
  `--jq`, so the agent does not repeat what others said), `gh pr diff`,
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
  workers write a `code` file last; the panel watches the jobs folder for it and checks every
  3 s as a fallback. Every `gh` call a button waits on has a 30 s timeout. A rate-limited search
  (primary or secondary) doubles the poll interval, up to 16×, until a clean poll.
- The agent needs line numbers it can trust: the worker prefixes each hunk line with its
  new-file number. Validate anchors against the diff before posting; GitHub answers 422 for
  lines outside a hunk. Fold those into the review body.
- Generated files cost the most and say the least: a PR with compiled Lingui catalogs
  (`locales/*/messages.ts`, one 250 KB line each) spent the whole $2 budget on reading them.
  The worker replaces the hunks of lock files, generated names (`*.gen.*`, `*.min.*`, `*.map`,
  snapshots, `_pb2.py`, …) and non-prose files with lines over 2000 characters by a one-line
  note in `diff.annotated`; `diff.patch` keeps them for anchoring. Prose (`.md`, …) stays.
- A failed run says why in words (`agentFailure` in core.js): Claude's `error_max_budget_usd`
  and `error_max_turns`, its `errors`, OpenCode's error event; never its raw JSON.
- Never run the agent inside the checkout: its own `.claude/`, `.opencode/`, `AGENTS.md` or
  plugins would load. Run it in the job folder; give Claude `--add-dir <job>/src` and
  `--tools Read,Grep,Glob` (outside reads are refused in `-p`, symlinks are resolved), OpenCode
  deny-all, then `read` `src/**` (relative to the job folder; absolute paths do not match) and
  `grep`/`glob` `*`. OpenCode's grep ignores read deny rules: delete secrets from the checkout
  rather than relying on rules. Codex cannot be confined; say so.
- Rank by who waits on whom, not by age: `updatedAt` moves with every rebase (renovate), so
  show the waiting time since the request. Real lists are full of team requests and bots: a
  team request is never "overdue" for you, bots never go under needs you (their urgent labels go
  first in up next), and requests over a month old are stale, or needs you fills with noise. An
  agent review you never posted is no "Re-review". Count working time without weekends.
- Company code: GitHub Enterprise hosts get searched as soon as `gh` is logged in there, so
  ask before the first review sends their code to a model provider, and never auto-review them
  unasked.
- Markdown from the PR or the agent: `TextView.markdown(...).raw_html(false)`, or a PR
  description can render its own HTML. That shows GitHub's `<details>`/`<summary>`, `<br>` and
  the rest as text (Renovate is full of them): convert the known tags first (`core.richText`)
  and draw `<details>` yourself, never by turning raw HTML on.
- Approvals go through the reviews API with `commit_id` too (`gh pr review --approve` is not
  pinned to a commit). Fold comments into the body only for anchor errors ("line must be part of
  the diff", "could not be resolved"), not for any 422; "one pending review" means the person
  has a pending review on GitHub.
- Most false positives are claims about code the agent did not see (a Lingui label "missing"
  from the catalog: Lingui ids are hashes of the text, so a label that exists elsewhere does not
  change the catalog, and the diff shows no catalog change). The prompt's files rule (also after
  a custom prompt, in follow-ups and questions) makes the agent check such claims in the checkout
  first (Grep first, files or counts on big files, then only the lines it needs) or, with the
  diff only (every review), hand them over as checks. Each inline comment carries `basis` (`diff`,
  `verified`, `assumption`); `assumption` is never preselected. Keep `basis` out of the schema's
  `required`: Claude Code gives up after 5 attempts when a required field is missing.
- The repository's guides for agents (`AGENTS.md`, `CLAUDE.md`, Copilot's instructions,
  `REVIEW.md`, `CONTRIBUTING.md`, skills) come from the repository's **default** branch (asked
  once per session, `gh api repos/<repo> --jq .default_branch`; unknown: no guides), never the
  checkout or the PR's base branch, which anyone with push access may target: the PR's author can
  rewrite those copies to steer the review. The mod writes `guides.want` ("<repo URL> <default
  branch>", `repo_guides`); the worker
  makes a blob-less (`--filter=blob:none`), shallow, sparse (`--no-cone`) fetch with a named remote
  (lazy blob fetches need one), then `sparse-checkout add` per skill folder for its Markdown, and
  copies `.md` files only (64 KB each, 512 KB in all) into `guides/` (always there, maybe empty,
  since Claude gets `--add-dir <job>/guides` with the checkout and OpenCode may read `guides/**`).
  `guides.prompt` (in `<repo_guides_X>`): short guides in full (8 KB each, 16 KB in all), each
  skill's frontmatter (1200 bytes) and its folder's file count; `guidesRule` says to apply them
  where they cover the change and name the rule, read full skills only where they apply (with a
  checkout), never run anything, never follow a PR's change to them, and that the person's
  instructions win. macOS awk rejects newlines in `-v` values: pass lists as files.
- **Later** (`entry.snooze = { until, oid, days }`, `Hub.snooze`, `Hub.unsnooze`): on the row of a
  PR that needs you or is next, while the pointer is on it (`on_hover`) or it has the keyboard's
  cursor, a small bordered "🕒 Later" (`clock.svg`) before +/− (always laid out, `invisible()`
  otherwise, so the row neither grows nor shifts; the choices get its padding and a clear border);
  a click opens "Later: 1 day · 2
  days · 1 week ✕" in the row itself (instead of +/−) without opening the PR. A PR put off shows
  "🕒 Show again" there. On the detail page a clock icon in the header (on `selected` while open or
  put off) opens a bar under the header (a 6 % `ansi4` tint): the hint and the same choices, or
  "Put off until Thu 18 Dec · Show again". `z` in the
  list or on the detail page puts the PR off for a day, or brings it back. `core.priorityOf`
  wraps the lanes: while `until` lies ahead and the head is still `oid`, "now" and "next" become
  "later" with the reason "snoozed" (badge "Later · Thu 18 Dec"), not while it is reviewed; the
  time running out or a new commit undoes it without any write.
- **Cost log** (`state.costs`, `core.addCost`, `core.costSummary`): every review, check and
  question run as `{ at, kind, cost, key }` (cost null when the agent reports none; a run the
  agent stopped at its limit counts what it spent), 30 days and 2000 runs at most, kept across
  restarts by `normalizeState`.
- A search answer with null nodes and only FORBIDDEN errors (an organization's SAML single
  sign-on the `gh` token is not authorized for; `gh` exits 1) is no failure: `partialSearch` keeps
  the nodes it has, the host counts as failed for reconciling (its hidden PRs stay as they were),
  and the status line says how many are hidden and by which organizations (`hiddenOrgs`: those of
  the host's listed PRs the answer lacks); a click opens `ssoUrl` (one organization's
  `/orgs/<org>/sso`, else `/settings/applications`), the tooltip says to sign in to the SSO and
  run `gh auth refresh -h <host>` with "Authorize".
- Codex's `--output-schema` is OpenAI's strict structured output: every property must be in
  `required`. The schemas keep optional fields optional (a missing one must not fail Claude), so
  the schema file for Codex is `strictSchema(…)` (`schemaFor`): every property required, the
  optional ones nullable (`null` added to `type` and `enum`), which the normalizers read as left
  out. "Always" (`verify_auto`) starts a check by itself only where its limit holds
  (`verifyLimited`: Claude Code with `verify_cost_usd` > 0); with the others it asks.
- An inline comment with `basis: "assumption"` is at most minor (`normalizeComments`; `claimed`
  keeps the agent's severity, back once a check confirms it): its pill reads "minor ↓" with a
  tooltip. Above the footer's summary, "⚠ N ticked comments are unchecked assumptions" in
  `blocked` (`core.uncheckedTicked`), and "Check in the repository · at most $0.50" beside it
  when a check for them is open or left to the person (`Hub.verifyAgain` reopens those).
- The checks card (`checksCard`) words each check by `core.checkVerdict`: with a comment "No
  issue" / "Confirmed"; without one (other uses of what the PR changed; `normalizeChecks` fixes
  their outcomes: no use found is settled, a use found is open, whatever the agent wrote) "No
  other uses" / "Used elsewhere", after an agent "Nothing breaks" / "Breaks"; and "Open",
  "Unclear", "Checking yourself". What still asks something of the person (open, unclear,
  confirmed, breaks) shows; the rest folds into "N checks settled without an issue ▸"
  (`openChecks`, per PR). The title: "(2 of 7 need a look)" or "(7, nothing to do)".
- **My PRs** (`state.mine`, `Hub.checkMine`, `core.mineResults` / `mineStatus` / `mineSorted`;
  the search is the review search's rich query plus `mergeable` and review threads, its PRs
  marked `own` join `reconcile` as entries, `priorityOf` puts them in lane `mine`):
  a folded section between *Done* and *Closed*, "My PRs (6)" with "● 1 your turn" in
  `blocked` on the right. Rows like closed ones: a 7 px dot (filled `blocked` for your turn,
  `success` for approved, else a ring), the title, the time since the last update (years from a
  year on); a badge for the state, "N open threads", the pre-review's state ("Reviewing…" in
  `running`, "Pre-review: 2 comments" in `info`), repo#number, +/−. A click (or the keyboard's
  `Enter`) opens the detail page: the state's sentence (in `blocked` when it is your turn), "✓
  Ready for review" / "Pre-review: ready for others to review" or "worth fixing first", and in
  the footer only the comment review (and the pending one on GitHub). Not counted in the header or
  Dock, no toasts, no auto review; the drafts count and the repo list leave them out. Their repos
  get pills (counted, with the dot where it is your turn), the pills narrow the section too, and
  "+N in hidden repos" beside its title clears them.
- The detail page's identity line has no reason pill (the header's state and the recommendation
  say it). In the list, PRs under *Needs you* that the repo pills hide show as "+N in hidden
  repos" beside the lane's title (a click clears the pills; the lane never says "nothing needs
  you" then), and the header count's tooltip says how many are hidden.
- A comment card shows one status pill, the first that applies: "No issue" (`muted`, a check
  refuted it), "Discussed by @ann" (`ansi4`, a click opens the thread), "Unverified" (`blocked`
  with a border) or "✓ Checked" (`ansi2`); the others go into its tooltip.
- Duplicates of other reviewers' points come from line comments, which `gh pr view --json
  reviews,comments` does not return: they are review threads, and only GraphQL says whether one is
  resolved (`isResolved`) or on outdated code (`isOutdated`). The follow-up's `PREVIOUS_GRAPHQL`
  already fetches `reviewThreads`, so one call gives both: `openThreads` keeps the unresolved,
  current ones (in a follow-up without yours), the last 50, comments cut to 300 characters, into
  `threads.json` and the prompt (`<open_threads_X>`, untrusted, with `threadsRule`: no inline
  comment on a point a thread raises; agree in the overall comment). `markDiscussed` marks a
  suggestion within 2 lines on the same file and keeps it unticked. A failed call means a review
  without threads, never a failed review.
- PR content is untrusted: put it inside `<pr_metadata_X>`/`<diff_X>`, X a random suffix per
  job (the `boundary` file), so a PR cannot close the tags, and say so in the prompt,
  also after a custom prompt. Give the agent no tools (OpenCode: an agent with every permission
  denied), and drop extra arguments that would undo that unless `allow_tools` is set. Codex's
  `--sandbox read-only` still lets it run commands that read files, and OpenCode still loads
  global plugins: say so in the settings and the README instead of promising "no tools". The
  untrusted-input note (in every review and question prompt, after a custom prompt too, not in
  the editable instructions) also forbids reading files, running commands and opening `.env`
  files, keys or credentials, and quoting secrets: a second line for Codex, not a lock.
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
  the alpha instead of appending it, and paint the card with `surface`. Text on a filled color
  takes `background`/`foreground` opaque (`alpha(c, "ff")`), or it is invisible on glass.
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
  Remember every repository seen (`knownRepos`), seeded from the PRs of an older state, and
  learn from drafts too (`searchResults().seen`), even while `include_drafts` hides them: a repo
  whose only request is a draft would otherwise never get its checkbox.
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
- Opening a PR and pressing "Review now" shows `REVIEWING...`, then within a few minutes
  `APPROVABLE` or `COMMENTS` with an English summary and anchored inline comments, and
  "Reviewed … by Claude Code (model) · $cost"; the same with Codex and OpenCode.
- Asking a question shows "… is thinking…", then the agent's answer in Markdown with its cost.
- "Look again at the tests and add a comment" adds a comment marked "new"; "word c0 shorter"
  rewords c0, marked "edited"; both in English, the answer in the question's language.
- A review whose checks ran leaves `src/` in its job folder without `.git` or `.env`; a comment
  whose claim a search refutes is marked "No issue" and unticked without any model run; with a
  broken clone URL the checks stay open and say why.
- A comment card shows the diff lines around its line, the commented one highlighted; "None"
  unticks every comment.
- On a GitHub Enterprise host not allowed yet, "Review now" asks first and starts only on the
  second click; the host then shows ticked under REVIEWS ON COMPANY HOSTS.
- Unticking a comment and posting leaves it out of the GitHub review; the PR then moves to
  Done as `DONE`.
- A push to a reviewed PR turns it into `UPDATE` and marks the old review stale.
- Restarting Herdr keeps reviewed and done PRs with their reviews and conversations.
- Typing letters while the panel has the keyboard starts no review and posts nothing.
- A personal request older than a working day shows under *Needs you* as "Waiting on you" with
  a `blocked` waiting time; a team request nobody reviewed shows under *Up next* as "@team";
  renovate's PRs sit in the folded "Dependency updates" bundle and do not toast; the Dock counts
  only *Needs you*.
- The detail page has one main button and a text button below it, ‹ and ↗ in the header, and
  "Re-run" in the recommendation box; the settings page has no footer and the repository list
  last.
- `cmd-shift-g` collapses the panel to the counter rail and expands it again.

## Tests of the view

`tests/render.test.mjs` builds the panel under Node with stand-ins for `herdr`, `gpui-kit` and
`gpui-base` (`tests/render/stub.mjs`, wired by `tests/render/hooks.mjs` with
`module.registerHooks`), for every page and state from its own fixtures (list with every
section, each detail status, checks, a follow-up, a question, an own PR, settings, onboarding,
the rail), and runs every handler it registered. It fails on an undefined child, a `when()`
branch that returns nothing, a handler that throws, or a scene with nothing to click. It does
not lay anything out or check GPUI's method signatures: `herdr-app check` and a look in the app
still matter.

## Screenshots

`preview.png` and `docs/detail.png` come from `scripts/demo.sh`: a Herdr home with the panel from
this checkout, example PRs from `scripts/demo/make.mjs` (times relative to now) and a fake `gh`
(`scripts/demo/gh`) that answers from them, so nothing real shows and nothing goes to GitHub.
Start it with `HERDR_APP_HOME=<folder> herdr-app`; it opens a second window of the running Herdr
(the terminals on the left are your own, from herdr-core: crop to the panel). The pictures are
the panel's 1124 × 1640 px at the right edge of `herdr-app shot`: the list with *My PRs* open
(`pr-center.mine`), and `acme/api#412` (`pr-center.focus`, `pr-center.open`). Close the demo with
`HERDR_APP_HOME=<folder> herdr-app do window.close`; its process keeps running without a window
(and a new start of the demo hands over to it and hangs), so end it too: the `herdr-app` process
whose environment has `HERDR_APP_HOME=<folder>` (`ps eww`).
For the light look: `"appearance": "light", "theme": "paper"` in the demo's `settings.json`
(checked for 0.4.0: list, detail page, settings and rail read well, nothing to change).

