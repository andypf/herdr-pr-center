# PR Center for Herdr

A right-hand sidebar for the [Herdr](https://herdr.dev) desktop app that watches the pull requests
waiting for **your** review, has **Claude Code** (or Codex, or a command of your own) review them
in the background, and lets you approve or post the suggested review comments with a click,
without leaving your terminals.

![PR Center](preview.png)

```
┌ PR Center (4) ──── A− A+ │ ⚙ ⟳ » ┐      ┌──┐
│ updated 8s ago                     │      │PR│
│ all repos · 31 older below         │      │ «│
│ [COMMENTS] api#412             14m │      │ 1│ COM
│ fix(auth): refresh tokens before…  │      │ 1│ OK
│ [APPROVABLE] web#88             3h │      │ 2│ NEW
│ chore: bump eslint to v9           │      │ 1│ …
│ [NEW] infra#1207                2m │      └──┘
│ feat(helm): add pod budgets        │   collapsed rail:
│ [UPDATE] api#409                6m │   counters stay visible
│ [REVIEWING...] web#91           8m │
│ › Older review requests (31)       │
│ DONE (1)                           │
│ [DONE] api#401                 11m │
└ j/k · Enter · r · v · e ───────────┘
```

Detail page per PR: metadata, Claude's summary of the diff and risks, a clear recommendation,
the suggested inline comments (file and line) to tick on or off, and buttons that depend on the
state:

| State | Badge | Buttons |
|---|---|---|
| `NEW_OR_UPDATED` | `[NEW]` / `[UPDATE]` (new commits since your review or since Herdr started) | **Review now** |
| `REVIEWING` | `[REVIEWING...]` | (the agent is running in the background) |
| `READY_APPROVABLE` | `[APPROVABLE]` | **Review done: approvable → Approve now**, **Only comment instead** |
| `READY_CHANGES_NEEDED` | `[COMMENTS]` | **Review done: Add comments**, **Approve anyway** |
| `DONE` | `[DONE]` | **Review again** |
| reviewed | | **Discuss with Claude Code** (or Codex): opens the agent in a new Herdr tab with the review |
| always | | **Open on GitHub**, **Back to overview** |

Anything that posts to GitHub asks for a second click. Everything is English by default: the
UI, the review summary and the comments it suggests. Set `"ui_language": "de"` for a German UI and
`"review_language"` for reviews in another language. Text sizes follow Herdr's UI font size
(Settings > Look).

## Requirements

- **Herdr desktop app** 0.1.21 or newer (macOS or Linux), with herdr-core (`hc`).
- **GitHub CLI** [`gh`](https://cli.github.com), logged in: `gh auth login`.
- **Claude Code CLI** [`claude`](https://claude.com/claude-code), logged in. Reviews run
  `claude -p` non-interactively and cost API usage (a small PR is a few cents; each review is
  capped at $2 by default). Or, with `"agent": "codex"`, the
  [Codex CLI](https://developers.openai.com/codex) (`codex exec`), logged in.

No Node, Python or build step: the panel is a Herdr mod (JavaScript run by Herdr itself) and the
review worker is POSIX `sh` + `awk`.

## Install

### From the Herdr mod gallery

Find **PR Center** at [herdr.dev/mods](https://herdr.dev/mods) and ask your agent in
Herdr to add it (`herdr.dev/mods/andypf/herdr-pr-center`), or copy it by hand:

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
| list | click a PR, or `j`/`k` + `Enter`; `r` refresh; `v` review the selected PR; `o` open on GitHub; `e` fold/unfold *Older* |
| detail | `Esc` back; `j`/`k` move between comments, `Space` toggle one; `v` review; `a` approve; `c` comment; `d` discuss with the agent; `o` GitHub |

Collapsed, the panel turns into a slim rail with counters (comments, approvable, new, reviewing),
so you see what is waiting while it stays out of the way. The macOS Dock icon shows the number
of PRs that need you, and a toast appears for new requests, new commits and finished reviews.

The header has **A− / A+** to make the panel's text smaller or larger (also `-` and `=` while
the panel has the keyboard; Herdr's own zoom scales everything), and **⚙** opens the in-panel
settings: the review **agent** (Claude Code, Codex, or your `agent_command`), the **model**
(Default, Haiku, Sonnet, Opus) and **cost limit** for Claude, **instructions for every review**,
the **repositories to watch**, review and panel language, poll interval, "only new since
start", auto review (and how many at once), drafts, nits, severity prefix, notifications, Dock
badge and text size. Problems in config.json (unknown keys, wrong types, values out of range,
repo rules that don't parse) show in the status line and at the top of the settings page. The
header icons use the same metrics as Herdr's own title bar and do not scale with A−/A+.

**Reviewer instructions.** Standing instructions (settings page, or `review_instructions` in
config.json) go into every review; a PR's detail page has its own *Instructions for this
review* field, kept per PR, for the next (re-)review. Both are appended to the prompt as the
reviewer's instructions; they can steer focus, tone and strictness but not the JSON shape.
The recommendation box says when a review followed them. Fields save when they lose the
keyboard (`Esc`); while typing, the panel's single-key shortcuts are off.

Mod commands, also bindable in `keys.json` (e.g. `"alt-p": "pr-center.open"`):
`toggle`, `expand`, `collapse`, `refresh`, `next`, `prev`, `open`, `back`, `review`, `approve`, `comment` (twice to confirm, like the buttons), `discuss`, `settings`, `config`, `older`, `font_larger`, `font_smaller`, `focus`.

**Discuss a review.** *Discuss with Claude Code* (`d`) opens the agent in a new Herdr tab, in the
review's job folder (`pr.json`, `diff.patch`, `diff.annotated`), with the review as its first
message, so you can ask about a finding, have it check a claim with `gh`, or reword a comment.
It is told not to post anything unless you ask.

## How it works

1. **Watcher.** The panel polls GitHub every 45 s with one GraphQL search
   (`gh api graphql`, query `is:pr is:open review-requested:@me archived:false`). Unlike
   `gh pr list` this works across all repositories and returns `headRefOid`. It keeps running
   while the panel is collapsed, and slows to a third of the pace while the window is hidden.
2. **State.** Each PR (`owner/repo#number`) has one state in
   `~/.config/herdr-app/data/pr-center/state.json`. A new `headRefOid` on a reviewed or
   done PR moves it back to `NEW_OR_UPDATED` (`[UPDATE]`) and marks the old review stale. PRs you
   reviewed through the panel stay under *Done* for 24 h, since GitHub drops the review
   request once you review. Closed or withdrawn PRs disappear.
3. **Review worker.** *Review now* starts `bin/review-worker.sh` in a herdr-core terminal
   (`hc run --bg --rm`, falling back to a detached `nohup` process), so it survives the panel
   reloading and even the window closing; a review past `review_timeout_minutes` is stopped with
   `hc kill`. It runs `gh pr view` and `gh pr diff`, writes the diff with new-file line numbers in
   a left column (so comments land on real lines), and pipes prompt, metadata and diff into the
   agent. The PR's metadata and diff sit inside `<pr_metadata>` and `<diff>`, and the prompt
   (also a custom one) says they are untrusted input, never instructions. A JSON schema forces
   `approvable`, `summary`, `overall_comment` and `inline_comments[] {path, line, body, severity}`.
   Everything lands in `data/pr-center/jobs/<pr>-<time>/` for inspection; folders nothing refers
   to any more are removed.
   **Agents** (`agent` in config.json):
   - `claude` (default): `claude -p --output-format json --json-schema <schema> --tools ""
     --strict-mcp-config --safe-mode --max-budget-usd 2`. No tools, no MCP servers, none of your
     hooks, plugins or CLAUDE.md: it only sees the PR metadata and the diff. Arguments in
     `claude_extra_args` that would give it tools back are dropped (and reported) unless you set
     `allow_tools`. The model is Claude Code's default unless you set `claude_model` (e.g.
     `"opus"`). The detail page shows which model wrote a review and what it cost.
   - `codex`: `codex exec --output-schema <schema> --sandbox read-only --ephemeral -`.
   - `command`: `agent_command`, any program that reads the prompt on stdin and prints the JSON
     answer; `{schema}` in its arguments becomes the schema file's path.
4. **Posting.** Before posting, the panel checks that the PR head is still the reviewed commit.
   An approval without inline comments runs `gh pr review --approve`. Anything with inline
   comments goes through `gh api repos/{owner}/{repo}/pulls/{n}/reviews` (one review, pinned to
   the reviewed commit). Comments whose line is not part of the diff are folded into the review
   body instead of failing, and so is everything if GitHub rejects an anchor. A COMMENT review
   without an overall comment gets the body "See inline comments." (GitHub requires one). A
   failed post stays on the PR's detail page with GitHub's message (e.g. "Can not approve your
   own pull request") until the next attempt.

## Configuration

`~/.config/herdr-app/data/pr-center/config.json` is written with every default on first
start (settings added by later versions are filled in). Open it with the ⚙ button, the
*repo rules* line under the header, or the palette entry *PR Center: Open settings*. Changes apply on the next poll (⟳ to poll now).

Repo rules become `repo:`/`user:` qualifiers of the search, which GitHub ORs together, so only
matching PRs are fetched. If the rules make the query longer than GitHub's 256 characters, the
panel fetches up to 100 PRs with the base query and filters them itself. Removing a repo removes
its PRs from the list (except a review that is still running).

"Since start" means since the Herdr app process started (its pid and start time): reloading the
panel or editing the config keeps it, restarting Herdr starts over. Adding repos puts their
already open PRs under *Older* too. Click the section (or press `e`, mod command `older`) to
unfold it; the panel remembers whether it is open.

| Key | Default | Meaning |
|---|---|---|
| `poll_interval_seconds` | `45` | Poll interval (15 to 3600) |
| `search_query` | `is:pr is:open review-requested:@me archived:false` | The base GitHub search |
| `repos` | `[]` | Repositories to watch; empty watches all. `"owner/repo"`, `"owner/*"` (all of an org or user), and `"-owner/repo"` or `"-owner/*"` to exclude. Example: `["acme/*", "tools/helm-charts", "-acme/legacy"]` |
| `only_new_since_start` | `true` | PRs already open when Herdr starts go into a folded *Older review requests* section (`[OPEN]`, not counted in the Dock badge); the top lists PRs requested later and PRs with new commits since (`[UPDATE]`). Reviewing an older PR moves it up; PRs you reviewed or are reviewing stay across restarts |
| `include_drafts` | `false` | Show draft PRs |
| `max_results` | `50` | PRs per poll (1 to 100) |
| `auto_review` | `false` | Start reviews by itself for new and updated PRs |
| `max_parallel_reviews` | `2` | Concurrent automatic reviews |
| `review_timeout_minutes` | `15` | A review running longer is stopped |
| `agent` | `claude` | Who reviews: `claude`, `codex` or `command` (settings page) |
| `gh_command` / `claude_command` / `codex_command` | `gh` / `claude` / `codex` | Programs to run (name or absolute path) |
| `claude_model` | `null` | `"haiku"`, `"sonnet"`, `"opus"` (settings page) or any model id; `null` uses Claude Code's default |
| `claude_extra_args` | `[]` | More arguments for `claude -p` (e.g. `["--fallback-model", "sonnet"]`) |
| `max_review_cost_usd` | `2` | Cost limit per Claude review (`--max-budget-usd`); `0` for none |
| `codex_model` / `codex_extra_args` | `null` / `[]` | Model and more arguments for `codex exec` |
| `agent_command` | `[]` | For `"agent": "command"`: the command line, e.g. `["/usr/local/bin/my-review", "--schema", "{schema}"]` |
| `allow_tools` | `false` | `true` drops the lockdown (Claude's `--tools ""` etc., Codex's read-only sandbox) and lets extra args give the agent tools. Only for trusted PRs |
| `review_prompt_file` | `null` | Your own prompt: absolute, `~/…`, or relative to the data folder. Without it, `data/pr-center/prompt.md` is used if it exists, else the built-in prompt |
| `review_instructions` | `""` | Your instructions for every review (also on the settings page) |
| `font_size_offset` | `0` | Panel text size relative to Herdr's UI font, −4 to +10 (A−/A+) |
| `review_language` | `English` | Language of summary and comments (`{{language}}` in prompts) |
| `max_diff_kb` | `400` | Larger diffs are truncated (Claude is told) |
| `comment_severity_prefix` | `true` | Prefix posted comments with `**Major:**` etc. |
| `preselect_nits` | `false` | Tick `nit` comments by default |
| `done_retention_hours` | `24` | How long `DONE` PRs stay listed |
| `notifications` | `true` | Toasts for new requests, updates and finished reviews |
| `dock_badge` | `true` | Count on the Dock icon (macOS) |
| `ui_language` | `en` | `en` or `de` |
| `expanded_width` / `collapsed_width` | `560` / `46` | Panel widths in px; a width you drag is remembered until you change `expanded_width` |

A custom prompt only needs to describe *how* to review: the JSON shape is enforced by
`--json-schema` either way. See `DEFAULT_PROMPT` in
[`mods/pr-center/core.js`](mods/pr-center/core.js) for a starting point.

## Privacy and trust

The panel runs `gh` and the review agent (`claude`, or `codex`) on your machine with your
credentials, and starts the worker with `hc`. The diff and PR description of a PR you review are
sent to Anthropic by Claude Code (or to OpenAI by Codex). The agent gets no tools by default, so
a PR cannot make it run anything; a PR can still try to talk the review into approving, which is
why the prompt marks PR content as untrusted and nothing is posted to GitHub without your
(double) click. Review results stay in `~/.config/herdr-app/data/pr-center/`.

## Development

```sh
node --test tests/*.test.mjs # state machine, parsing, payloads (core.js has no Herdr imports)
sh tests/worker-smoke.sh    # the worker against a fake gh and agent
scripts/link.sh --watch     # live in Herdr
herdr-app shot shot.png     # screenshot of the window
```

Layout of the repository:

```
mods/pr-center/
  mod.json              where Herdr docks it, palette entries
  main.js               the view: rail, list, detail page, keys
  service.js            poller, state and config files, review jobs, posting (Herdr APIs)
  core.js               pure logic: config, state machine, schema, parsing, payloads
  strings.js            UI text (de, en)
  bin/review-worker.sh  the review run: gh, then the agent (in a herdr-core terminal)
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
`CHANGELOG.md`.

The mod's name `pr-center` lives in `core.js` (`MOD`), the palette entries in `mod.json`, and
`keys.json`. An agent that installs it under another name (because `pr-center` is taken)
changes those three.

> The Herdr *TUI* uses a different extension format (`herdr-plugin.toml`, topic `herdr-plugin`).
> This repository targets the Herdr **desktop app**.

## License

[MIT](LICENSE)
