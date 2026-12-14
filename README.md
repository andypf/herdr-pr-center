# PR Center for Herdr

A right-hand sidebar for the [Herdr](https://herdr.dev) desktop app that watches the pull requests
waiting for **your** review on every GitHub account you use, has an AI agent (**Claude Code**,
**Codex** or **OpenCode**) review them in the background, answers your questions about a review
right in the panel, and lets you approve or post the suggested comments with a click, without
leaving your terminals.

![PR Center](preview.png)

```
┌ PR Center ② ───────────────────── ⌕ ? ⚙ » ┐      ┌───┐
│ ⟳ updated 1m ago · 2 accounts · all repos │      │ PR│
│ (All 22) (elektra 16) (juno 6)            │      │ « │
│ Needs you (2)                             │      │ 2 │ YOU
│ ● fix(auth): refresh tokens before…   2d  │      │ 3 │ NEXT
│   [Post 3 comments] @ann juno#2198 ✓ +4 −1│      │ 1 │ …
│ ● fix(sfs): harden in-use checks      4d  │      └───┘
│   [Waiting on you] @bob elektra#2287 ✓ +39│   collapsed rail
│ Up next (3)                               │
│ ● chore(deps): update rack [security] 10d │
│   [security] @renovate elektra#2280 ✓ +1−1│
│ ⌄ When you have time (12) Review 5 updates│
│ ● chore(deps): pin dependencies       43d │
│   [Dependency update] @renovate #2232 ✓   │
│ › Done (1)                                │
│ › Closed (3)                              │
└───────────────────────────────────────────┘
```

The list answers **what needs you first**, not what is newest. Every open PR sits in one of
three lanes; below them, folded, *Done* (what you finished here) and *Closed*. Each row leads with the title and a dot in Herdr's own status colors (`blocked` = waits
on you, as in the agents list); the reason is a badge below it; hover a row for the full reason.

| Lane | What lands there |
|---|---|
| **Needs you** | A finished agent review waiting for your click (*Post 3 comments*, *Ready to approve*) · new commits after a review you posted (*Re-review*) · new commits on a PR you reviewed, also on GitHub, without being asked again (*Updated since your review*; a bot's under *When you have time*) · an urgent label (`security`, `hotfix`, `urgent`, …) or a `release/*` / `hotfix/*` base · asked of you personally (or as code owner) for over one working day (*Waiting on you*) · others approved and you are still asked |
| **Up next** | Asked of you or as code owner · asked of your team while nobody has reviewed yet (`@team`) · a bot's update with an urgent label, first |
| **When you have time** (folded) | Your team already reviewed it · drafts · failing CI · approved already · waiting over 30 days (*Stale*) · then the **dependency updates** from bots, each tagged *Dependency update*, with *Review n updates* in the lane's header |
| **Done** (folded) | PRs you posted a review on through the panel (approved, commented, changes requested, drafted), for 24 h, until they get new commits or are closed |
| **Closed** (folded) | PRs you wrote, reviewed or commented on that were merged or closed in the last 24 h; a click opens one |

Within a lane, the longest waiting comes first. The time right of the title is how long the PR has
waited **for you**: since the request (yours, else your team's), not since the last push (for
*Updated since your review*: since the new commits), and under *Needs you* it turns `blocked`
once a personal request is overdue (one working day, Monday to Friday). The
second line always holds the reason as a badge, the author, the number (with the repo while
several show), CI (✓ ✗ •) and, on the right, the lines added and removed. Conventional-commit
prefixes (`chore(deps):`) are dimmed. The repo pills narrow the list: a click adds a repo to
those shown, ⌥-click or right-click hides one. The header pill and the Dock badge count only
**Needs you**; renovate does not interrupt you.

Detail page per PR: the reason and how long it has waited, metadata, the agent's summary of the
diff and risks, a clear recommendation, the suggested inline comments (file and line, with the
lines of the diff they point at, and a **suggested change** where the fix is small) to tick on or
off (or all / none at once) and **edit in place**, the overall comment (editable too), a field
to **ask the agent about the review**, and one main button in the footer, which never scrolls
away:

| State | Main button | Second choice (text button) |
|---|---|---|
| not reviewed | **Review now** (*Review again* after new commits) | |
| reviewing | a progress bar: *Claude Code is reviewing… 1:23* | *Stop review* |
| approvable | **Approve** (*Approve with 2 comments* when some are ticked) | *Comment instead of approving* · *Draft on GitHub* |
| comments | **Post 3 comments** (*Post the overall comment* with none ticked) | *Request changes* · *Approve instead* · *Draft on GitHub* |
| done | | |

The header shows the review's state beside the PR, since the header never scrolls either
(*Reviewing…*, *✓ Approvable*, *✎ 3 comments*, *✗ Review failed*, *✓ Approved*), and a review
that ends while you are on the page says so above the button (*Review ready: see the result
above ↑*).

**Reviewing again after the author pushed.** A PR you reviewed before (here or on GitHub) gets
a **follow-up** instead of a fresh review: *Your earlier comments (2 of 3 addressed)* lists each
of your comments with a verdict (*Addressed*, *Partly*, *Not addressed*, *Disputed*), the
author's last reply and a note; a click opens the thread. New comments only concern what
changed since your review. See *How it works*.

*Re-run* sits in the recommendation box; **‹ PRs** (back, also `Esc`) in the header, and **GitHub ↗** beside the PR's
`owner/repo#n`. Above the main button a line says what a post sends: *3 of 4 comments · with the
overall comment · on a30d9a0*. Reviews start and posts go out only through these buttons, and anything that posts to
GitHub asks for a second click. Single keys only move around, so typing into the wrong place
cannot start a paid review or post anything. The first review of a PR on a host other than
github.com (GitHub Enterprise, usually a company's code) also asks first, in the footer; see
*Privacy and trust*. *Draft on GitHub* saves the ticked comments as your pending review and
opens the PR there, to finish it yourself.

PR descriptions (Renovate's especially), summaries and answers are GitHub Markdown with HTML in
it: `<details>` become foldable blocks, `> [!WARNING]` and the other alerts get a heading, and
links, images, `<br>`, headings and lists turn into their Markdown. Raw HTML is never rendered.

## Requirements

- **Herdr desktop app** 0.1.21 or newer (macOS or Linux), with herdr-core (`hc`).
- **GitHub CLI** [`gh`](https://cli.github.com), logged in to every GitHub you use:
  `gh auth login` (github.com) and `gh auth login -h github.example.com` (GitHub Enterprise).
- One review agent, logged in. The settings page offers the ones that are installed:
  - [Claude Code](https://claude.com/claude-code) (`claude -p`), the default. Reviews cost API
    usage (a small PR is a few cents; with *Diff only* each run is capped at $2 by default, see
    *Cost limit per review*).
  - [Codex](https://developers.openai.com/codex) (`codex exec`).
  - [OpenCode](https://opencode.ai) (`opencode run`), with whatever model you configured there.

No Node, Python or build step: the panel is a Herdr mod (JavaScript run by Herdr itself) and the
workers are POSIX `sh` + `awk`.

## Install

### With your agent (recommended)

Paste this into the coding agent you use in Herdr (Claude Code, Codex, OpenCode, …):

```text
Read ~/.config/herdr-app/AGENTS.md, then add this mod: https://github.com/andypf/herdr-pr-center
```

Herdr's `AGENTS.md` tells the agent how to add a shared mod: it reads `RECIPE.md` and every
file first, tells you what the mod does beyond its own folder (this one reaches the network
through `gh`, runs programs: `gh`, `hc`, the review agent, and keeps its data in
`~/.config/herdr-app/data/pr-center/`), copies `mods/pr-center/` into
`~/.config/herdr-app/mods/` (renaming it if the name is taken), and merges the shortcut from
`keys.json` into yours. Herdr docks the panel on the right the first time it sees the folder.
Log `gh` in first (see *Requirements*); the panel finds your accounts and installed agents by
itself.

### By hand

```sh
git clone https://github.com/andypf/herdr-pr-center
cp -R herdr-pr-center/mods/pr-center ~/.config/herdr-app/mods/
```

Herdr docks the panel on the right of the shown layout the first time it sees the folder.
Then add the shortcut from [`keys.json`](keys.json) to your own `~/.config/herdr-app/keys.json`
(on Linux bind `ctrl-shift-g` instead of `cmd-shift-g`).

### Locally from a checkout (development)

```sh
git clone https://github.com/andypf/herdr-pr-center
cd herdr-pr-center
scripts/link.sh          # install into ~/.config/herdr-app/mods and add the shortcut
scripts/link.sh --watch  # same, then re-sync on every change (hot reload)
scripts/link.sh --unlink # remove it again (config and state stay)
```

This is the Herdr app's counterpart to the TUI's `herdr plugin link .`. Herdr loads a symlinked
mod but does not watch the link's target, so the script syncs a copy instead and Herdr
hot-reloads it on every sync. `herdr-app check ~/.config/herdr-app/mods/pr-center`
validates the installed copy.

## Use

| Where | Keys / clicks |
|---|---|
| anywhere | `cmd-shift-g` (Linux: `ctrl-shift-g`) collapses or expands the panel; the command palette has *PR Center: Toggle panel*, *Refresh now* and *Open settings* |
| list | click a PR, or `j`/`k` + `Enter`; `/` searches title, repo, number, author, branch and labels (`Esc` clears); a repo pill adds that repo to those shown (several at once; click again: out), ⌥-click or right-click hides it, *All* clears; `o` open on GitHub; `r` refresh; `e` fold/unfold *When you have time*, `d` *Done*; the `?` in the header shows the keys |
| detail | `Esc` back; `j`/`k` move between comments, `Space` ticks one; `o` GitHub; *Edit* on a comment, then `⌘`/`Ctrl`+`Enter` saves and `Esc` cancels; in the question field `⌘`/`Ctrl`+`Enter` asks |

The panel takes the keyboard only when you click into it. Collapsed, it turns into a slim rail
with counters (needs you, up next, reviewing). The macOS Dock icon shows how many PRs need you.
Toasts appear for new requests asked of you or your team (not from bots), for new commits on a
PR you reviewed or commented on, for finished reviews (clicking one opens that PR), and for PRs
you wrote, reviewed or commented on that were merged or closed (clicking unfolds *Closed*).

**Ask about a review.** Below the suggested comments, *Ask Claude Code* (or Codex, OpenCode)
takes a question, and the agent answers from the whole context: the PR's metadata, the annotated
diff, its review (each comment with the id shown on its card, `c0`, `c1`, …) and the conversation
so far. It can also change the review: *"look again at the error handling"* can bring **new
comments**, which join the suggested comments (marked *new*, anchored against the diff, ticked
like the others), and *"word c2 more friendly"* **rewords** a comment in place (marked
*edited*). The answer says what changed. It runs in the background with the same lockdown as
the review and posts nothing; you still post with the buttons. Answers come in the language of
your question, comments in English (see *Instructions*). The conversation stays with the review
until the PR is reviewed again.

**Settings** (⚙) hold only what most people change, in three groups (*Agent*, *Panel*,
*Pull requests*) with the long repository list last:

| Setting | What it does |
|---|---|
| Review agent | Claude Code, Codex or OpenCode; agents that are not installed are greyed out. A line below says how locked down the picked one is |
| What the agent sees | **Diff only** (default): description and diff, faster and cheaper; **Diff + repository**: each review checks the PR's head out, read-only, so the agent can read callers, tests and conventions, with no cost limit |
| Cost limit per review | Claude Code only: $0.50, $1, **$2** (default), $5 or none, for reviews and questions on the diff only; with *Diff + repository* there is no limit |
| Model | Claude: Default, Haiku, Sonnet, Opus, each the newest of its family (the recommendation box names the version used); to pin one, `"claude_model": "claude-opus-4-8"` in config.json. Codex and OpenCode use their own default; set `codex_model` / `opencode_model` in config.json for another |
| Instructions for the agent | Your standing instructions, for every review and every question (focus, tone, stack, strictness); they cannot change the answer format. By default: *Write all review comments (summary, overall comment and inline comments) in English.* |
| GitHub accounts | Every host `gh` is logged into, with a checkbox each and the login; a host whose login fails is marked with the command that fixes it |
| Reviews on company hosts | Every searched host other than github.com, ticked once you allowed its code to go to the agent's provider (the first review there asks). Untick to be asked again |
| Repositories | Every repository your review requests came from (drafts count too, even while they are hidden), grouped by owner (organisation or user), each with a checkbox and its PR count. Untick one and its PRs never show; untick an owner and none of its repositories do, also future ones. New repositories come ticked, so you miss nothing. The panel remembers repositories for 60 days after their last request, also unticked ones |
| Panel language | English or Deutsch; comments follow the instructions, answers the language of your question |
| Text size | A− / A+: the panel's text relative to Herdr's UI font (also `-` and `+` while the panel has the keyboard) |
| Review new PRs automatically | A switch, off by default; never for bots' dependency updates (*Review n updates* does those) or hosts you did not allow |

Everything else is in config.json (*More in config.json…*). Problems there (unknown keys, wrong
types, values out of range, repo rules that don't parse) show in the status line and at the top
of the settings page. Herdr's own zoom scales everything.

The panel takes its whole look from Herdr: every color is one of the theme's (the layout's look,
Settings > Look and its color overrides; light and dark), with Herdr's status colors for the
lanes as in the agents list (`blocked` waits on you, `working` runs, `done`), `ring` for
keyboard focus and `selection` for the commented line; text sizes follow Herdr's UI font, code
uses the terminal font.

Mod commands, also bindable in `keys.json` (e.g. `"alt-p": "pr-center.open"`):
`toggle`, `expand`, `collapse`, `show` (expand and open the PR of the last toast), `closed` (expand and unfold *Closed*), `refresh`,
`search`, `next`, `prev`, `open`, `back`, `review`, `stop` (a running review), `approve`,
`comment`, `request_changes` (`stop` and these twice to confirm, like the buttons), `settings`, `config`, `older`, `font_larger`,
`font_smaller`, `focus` (gives the panel the keyboard).

## How it works

1. **Which PRs.** Every 45 s the panel asks each GitHub account for the open pull requests that
   request your review: one GraphQL search per host (`gh api graphql --hostname <host>`, query
   `is:pr is:open review-requested:@me archived:false`), across all repositories you can see
   there. The accounts are the hosts `gh auth status` lists with a working login, or the ones you
   picked. Your repo lists become `repo:`/`user:` qualifiers of the search; a host that doesn't
   know one of those owners rejects the search, so the panel then asks for the plain query and
   filters itself (it does the same when the query would pass GitHub's 256 characters). A host
   that fails keeps its PRs listed and shows its error in the status line; the others go on. The
   search also brings who is asked (you, a team, as code owner) and since when
   (`ReviewRequestedEvent`), the latest reviews, `reviewDecision`, CI (`statusCheckRollup`),
   labels and whether the author is a bot: that is what the lanes rank by. A host whose schema
   lacks one of those fields (an older GitHub Enterprise) gets the basic search from then on; its
   PRs rank as team requests waiting since the panel first saw them. The poll keeps running while
   the panel is collapsed, and slows to a third of the pace while the window is hidden. A GitHub
   rate limit doubles the interval (up to 16×) until a poll goes through, and the status line
   says when the next one runs. A second search per host, `followup_query`
   (`is:pr is:open reviewed-by:@me -author:@me archived:false`), finds the PRs you reviewed:
   GitHub drops you from the requested reviewers once you review, so without it you would never
   hear that the author pushed fixes. Those with commits after your latest review (not an
   approval) come back under *Needs you* as *Updated since your review*; so do PRs you only
   commented on, once commits land after your last comment. Every 5 minutes the panel also
   looks for PRs you wrote, reviewed or commented on that were **merged or closed**: a toast, and
   for 24 h a folded *Closed* section (merged or closed, and whether it was yours, reviewed or
   commented); a click opens the PR.
2. **State.** Each PR (`owner/repo#number`, other hosts `host/owner/repo#number`) has one state
   in `~/.config/herdr-app/data/pr-center/state.json`. A new `headRefOid` on a reviewed or done
   PR moves it back to `NEW_OR_UPDATED` (`UPDATE`) and marks the old review stale. PRs you
   reviewed through the panel stay under *Done* for 24 h, since GitHub drops the review request
   once you review; new commits bring them back through the follow-up search, and once merged
   or closed they move to *Closed*. Withdrawn requests disappear. With `only_new_since_start`, the PRs open
   when Herdr starts, and those a new account or repo rule brings in, do not toast and are not
   reviewed automatically; they still rank in their lanes.
3. **Review worker.** *Review now* starts `bin/review-worker.sh` in a herdr-core terminal
   (`hc run --bg --rm`, falling back to a detached `nohup` process), so it survives the panel
   reloading and even the window closing; a review past `review_timeout_minutes` is stopped with
   `hc kill`. It runs `gh pr view` and `gh pr diff`, writes the diff with new-file line numbers in
   a left column (so comments land on real lines), and pipes prompt, metadata and diff into the
   agent. With *Diff + repository* it first fetches the PR's head (`git fetch --depth 1
   <repo> pull/<n>/head`, `gh` as the credential helper, so GitHub Enterprise works too) into
   `src/` in the job folder (Git LFS files stay pointers), then removes `.git`, turns symlinks
   into plain files and deletes secret-looking files whatever their case (`.env*`, `*.pem`,
   `*.key`, `id_rsa*`, `.npmrc`, `.git-credentials`, `kubeconfig`, `*.tfvars`, …). A checkout that fails is not an error: the review goes on with the diff, and
   the agent is told. **A PR you reviewed before** (here or on GitHub) gets a follow-up instead
   of a fresh review: the panel reads your earlier reviews and the threads you opened, with the
   author's replies and whether they are resolved or outdated, and, when the branch only grew
   since, the diff from the commit you reviewed to the head (GitHub's compare). The agent judges
   each earlier comment (*Addressed*, *Partly*, *Not addressed*, *Disputed*, with a note; a
   resolved thread is no proof) and looks for new problems only in what changed since. It sees
   that diff and the current diff of the files your comments are on, not the whole PR, so a
   follow-up is much cheaper. After a rebase or force-push the changes since cannot be told
   apart: it gets the whole diff and is told so. The metadata includes the PR's last 20 reviews and comments, so the agent
does not repeat what others said. The PR's metadata and diff sit inside `<pr_metadata_X>` and
`<diff_X>`, X a random suffix per review that the PR cannot know (so it cannot close the tags),
and the prompt
   (also a custom one) says they are untrusted input, never instructions, and that the agent must
   read nothing outside the checkout (or no files at all with *Diff only*), run no commands, open
   no `.env` files, keys or credentials and quote no secrets. That is a second line of defence;
   for Codex it is the only one. A
   JSON schema forces
   `approvable`, `summary`, `overall_comment` and `inline_comments[] {path, line, body, severity,
   suggestion}` (`suggestion`: the line's new text, or null); a follow-up adds
   `previous_comments[] {id, status, note}` and has a prompt of its own. A review or question
   that fails says why in words (the cost limit, the turn limit, the agent's own error).
   Everything lands in `data/pr-center/jobs/<pr>-<time>/` for inspection; folders nothing refers
   to any more are removed. **The agents, each as locked down as it allows:**
   - Claude Code: `claude -p --output-format json --json-schema <schema> --strict-mcp-config
     --safe-mode --max-budget-usd 2` (the cost limit; not with a checkout) plus, with a checkout, `--tools Read,Grep,Glob --add-dir
     <job>/src --settings '{"permissions":{"deny":["Read(**/.env)", …]}}'`, else `--tools ""`. No
     shell, no web, no MCP servers, none of your hooks, plugins or CLAUDE.md; reading outside the
     checkout (also through a symlink) is refused, since `-p` cannot ask. The safest choice.
   - Codex: `codex exec --output-schema <schema> --sandbox read-only --ephemeral -`. The
     read-only sandbox stops it from changing files or reaching the network, but it can still
     **read** any file on your computer, not only the checkout; only the prompt keeps it there.
     Prefer Claude Code for PRs you don't trust.
   - OpenCode: `opencode run --agent pr-center-review --format json --archived`, where the job
     folder's `opencode.json` defines that agent: every permission denied, then, with a
     checkout, `read` on `src/**` and `grep`/`glob` inside the job folder (other folders are
     refused as `external_directory`), secrets denied again. Its grep ignores read rules, which
     is why the worker deletes secrets from the checkout. Without a checkout it may do nothing.
     The schema goes into the prompt. Your global OpenCode plugins and instructions still load.
   - `agent_command` (config.json only): any program that reads the prompt on stdin and prints
     the JSON answer; `{schema}` in its arguments becomes the schema file's path.
   Arguments in `claude_extra_args` / `codex_extra_args` that would give the agent tools back are
   dropped (and reported) unless `allow_tools` is set.
4. **Questions.** *Ask* writes one prompt (instructions, metadata, annotated diff, the review
   with comment ids, the last 12 messages, the question) into the job folder and runs
   `bin/ask-worker.sh` the same way. A second schema forces `answer` (Markdown),
   `new_comments[]` (like the review's) and `updated_comments[] {id, body}`; the panel anchors
   the new ones against the diff and puts both into the review.
5. **Posting.** Before posting, the panel checks that the PR head is still the reviewed commit.
   Every post, an approval too, goes through `gh api --hostname <host>
   repos/{owner}/{repo}/pulls/{n}/reviews` (one review, pinned to the reviewed commit; event
   APPROVE, COMMENT or REQUEST_CHANGES, none for *Draft on GitHub*). A ticked comment's
   suggestion goes as a ```` ```suggestion ```` block on its line. Comments
   whose line is not part of the diff are folded into the review body instead of failing, and so
   is everything if GitHub rejects an anchor. A COMMENT review without an overall comment gets
   the body "See inline comments." (GitHub requires one). A failed post stays on the PR's detail
   page with GitHub's message (e.g. "Can not approve your own pull request", or a hint when you
   have a pending review of your own on the PR) until the next attempt.

## Configuration

`~/.config/herdr-app/data/pr-center/config.json` is written with every default on first start
(settings added by later versions are filled in). The settings page writes the first group;
the rest is for config.json only. Changes apply on the next poll (⟳ to poll now).

| Key | Default | Meaning |
|---|---|---|
| `github_hosts` | `[]` | Hosts to search; empty: every host whose `gh` login works |
| `review_hosts` | `[]` | Hosts other than github.com whose PR code may go to the agent without asking (*Reviews on company hosts*); `auto_review` skips the others |
| `ignore_repos` | `[]` | The unticked repositories (`"owner/repo"`, `"owner/*"` for a whole owner); `"-owner/repo"` in `repos`, as in 0.1, still works and moves here |
| `repos` | `[]` | config.json only: limit the search to these (`"owner/repo"`, `"owner/*"`); empty: all. The settings page notes when it is set |
| `agent` | `claude` | `claude`, `codex`, `opencode`, or `command` |
| `claude_model` / `codex_model` / `opencode_model` | `null` | The model; `null` uses the agent's default. OpenCode takes `"provider/model"` |
| `review_instructions` | `"Write all review comments (summary, overall comment and inline comments) in English."` | Your instructions for the agent |
| `review_language` / `ui_language` | `English` / `en` | Language of the review's text (`{{language}}` in prompts), and of the panel (`en`, `de`) |
| `review_context` | `diff` | `diff`: the diff only; `repo`: diff and a read-only checkout of the PR's head (no cost limit) |
| `auto_review` | `false` | Start reviews by itself for new and updated PRs |
| `only_new_since_start` | `true` | PRs open when Herdr starts do not toast and are not reviewed automatically (they still rank like any other) |
| `urgent_labels` | `["security", "hotfix", "urgent", "critical", "blocker", "release-blocker", "p0", "p1"]` | Labels that put a PR under *Needs you* (a bot's: first in *Up next*) |
| `review_sla_hours` | `24` | Working hours (Monday to Friday) a personal request may wait before it is *Waiting on you* |
| `stale_after_days` | `30` | Requests waiting longer go under *When you have time* as *Stale* |
| `bot_authors` | `["renovate", "dependabot", …]` | Authors counted as bots besides GitHub Apps |
| `poll_interval_seconds` | `45` | Poll interval (15 to 3600) |
| `search_query` | `is:pr is:open review-requested:@me archived:false` | The base GitHub search |
| `followup_query` | `is:pr is:open reviewed-by:@me -author:@me archived:false` | The PRs you reviewed, which come back when commits land after your review; `""` turns it off |
| `comment_followup_query` | `is:pr is:open commenter:@me -author:@me -reviewed-by:@me archived:false` | The same for PRs you only commented on: back when commits land after your last comment; `""` turns it off |
| `include_drafts` | `false` | Show draft PRs |
| `max_results` | `50` | PRs per poll and host (1 to 100) |
| `max_parallel_reviews` | `2` | Concurrent automatic reviews |
| `review_timeout_minutes` | `15` | A review or question running longer is stopped |
| `max_review_cost_usd` | `2` | Cost limit per Claude run on the diff only (`--max-budget-usd`); `0` for none. Not applied with `review_context: "repo"` |
| `max_diff_kb` | `400` | Larger diffs are truncated (the agent is told). Lock files and generated files (`*.gen.ts`, `*.min.js`, snapshots, compiled message catalogs, code with lines over 2000 characters) do not count: the agent sees a one-line note instead of their hunks |
| `review_prompt_file` | `null` | Your own prompt for first reviews: absolute, `~/…`, or relative to the data folder. Without it, `data/pr-center/prompt.md` is used if it exists, else the built-in prompt. Follow-ups use their own |
| `comment_severity_prefix` | `true` | Prefix posted comments with `**Major:**` etc. |
| `preselect_nits` | `false` | Tick `nit` comments by default |
| `done_retention_hours` | `24` | How long `DONE` PRs and closed PRs stay listed |
| `notifications` / `dock_badge` | `true` / `true` | Toasts; the count on the Dock icon (macOS) |
| `font_size_offset` | `0` | Panel text size relative to Herdr's UI font, −4 to +10 (A−/A+) |
| `expanded_width` / `collapsed_width` | `560` / `46` | Panel widths in px; a width you drag is remembered until you change `expanded_width` |
| `gh_command` / `claude_command` / `codex_command` / `opencode_command` | `gh` / … | Programs to run (name or absolute path) |
| `claude_extra_args` / `codex_extra_args` | `[]` | More arguments, e.g. `["--fallback-model", "sonnet"]` |
| `agent_command` | `[]` | For `"agent": "command"`, e.g. `["/usr/local/bin/my-review", "--schema", "{schema}"]` |
| `allow_tools` | `false` | `true` drops the lockdown and lets extra args give the agent tools. Only for trusted PRs |

A custom prompt only needs to describe *how* to review: the answer's shape is enforced either
way. See `DEFAULT_PROMPT` in [`mods/pr-center/core.js`](mods/pr-center/core.js) for a starting
point.

"Since start" means since the Herdr app process started (its pid and start time): reloading the
panel or editing the config keeps it, restarting Herdr starts over.

## Privacy and trust

The panel runs `gh` and the review agent on your machine with your credentials, and starts the
workers with `hc`. The diff and description of a PR you review or ask about (for a follow-up also your earlier
comments and the replies to them) are sent to the agent's model provider (Anthropic for Claude Code, OpenAI for Codex, whichever you configured in
OpenCode). For GitHub Enterprise hosts, which usually hold a company's code, the first review
asks before anything is sent ("Send this PR's diff and description from github.example.com to
Anthropic?", with *Allow and review* or *Cancel*), and automatic reviews skip a host until you
allowed it; check that your company permits it. With *Diff + repository* the PR's files are cloned into the job folder (without
`.git` and secret-looking files) and the agent may read them; it never gets your own checkouts.
Claude Code can read only that folder and run nothing; OpenCode likewise; Codex can read any
file (see *How it works*). A PR can
still try to talk the review into approving, which is why the prompt marks PR content as
untrusted and nothing is posted to GitHub without your (double) click. PR descriptions and the
agent's text are shown as Markdown with raw HTML turned off. Review results stay in
`~/.config/herdr-app/data/pr-center/`.

## Development

```sh
node --test tests/*.test.mjs # state machine, hosts, agents, parsing, payloads (core.js has no Herdr imports)
sh tests/worker-smoke.sh    # both workers against a fake gh and agent
scripts/link.sh --watch     # live in Herdr
herdr-app shot shot.png     # screenshot of the window
```

Layout of the repository:

```
mods/pr-center/
  mod.json              where Herdr docks it, palette entries
  main.js               the view: rail, list and pills, detail page and questions, settings
  service.js            poller, state and config files, agent and host detection, jobs, posting
  core.js               pure logic: config, hosts, state machine, agents, prompts, parsing, payloads
  strings.js            UI text (de, en)
  bin/review-worker.sh  a review: gh, then the agent (in a herdr-core terminal)
  bin/ask-worker.sh     a question about a review
keys.json               suggested shortcut, to merge into yours
RECIPE.md               the brief to rebuild this mod (Herdr gallery format)
CHANGELOG.md            what changed per version
scripts/link.sh         local install / watch / unlink
tests/                  node:test unit tests and the worker smoke test
```

### Publishing to the gallery

Herdr's gallery lists public repositories with the topic **`herdr-mod`** that contain the mod
folder, a `RECIPE.md` and a `preview.png` (it shows up at herdr.dev/mods within the hour).
Before tagging a release, take a screenshot with `herdr-app shot shot.png`, crop it to the panel
and save it as `preview.png`, check `RECIPE.md` against the files, and note the release in
`CHANGELOG.md`. Once it is listed, the install line can use the gallery address too:
`Read ~/.config/herdr-app/AGENTS.md, then add this mod: herdr.dev/mods/andypf/herdr-pr-center`.

The mod's name `pr-center` lives in `core.js` (`MOD`), the palette entries in `mod.json`, and
`keys.json`. An agent that installs it under another name (because `pr-center` is taken)
changes those three.

> The Herdr *TUI* uses a different extension format (`herdr-plugin.toml`, topic `herdr-plugin`).
> This repository targets the Herdr **desktop app**.

## License

[MIT](LICENSE)
