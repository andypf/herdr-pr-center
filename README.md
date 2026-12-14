# PR Center for Herdr

A right-hand sidebar for the [Herdr](https://herdr.dev) desktop app that watches the pull requests
waiting for **your** review on every GitHub account you use, has an AI agent (**Claude Code**,
**Codex** or **OpenCode**) review them in the background, answers your questions about a review
right in the panel, and lets you approve or post the suggested comments with a click, without
leaving your terminals.

![PR Center](preview.png)

```
┌ PR Center (4) ──── A− A+ │ ⚙ ⟳ » ┐      ┌──┐
│ updated just now                   │      │PR│
│ 2 GitHub accounts · all repos      │      │ «│
│ (All 9) (api 4) (web 3) (infra 2)  │      │ 1│ COM
│ [COMMENTS] api#412             14m │      │ 1│ OK
│ fix(auth): refresh tokens before…  │      │ 2│ NEW
│ [APPROVABLE] web#88             3h │      │ 1│ …
│ chore: bump eslint to v9           │      └──┘
│ [NEW] infra#1207                2m │   collapsed rail:
│ feat(helm): add pod budgets        │   counters stay visible
│ [REVIEWING...] web#91           8m │
│ › Older review requests (31)       │
│ DONE (1)                           │
│ [DONE] api#401                 11m │
└ j/k · Enter · o · r · e ───────────┘
```

Detail page per PR: metadata, the agent's summary of the diff and risks, a clear
recommendation, the suggested inline comments (file and line) to tick on or off, a field to
**ask the agent about the review**, and buttons that depend on the state:

| State | Badge | Buttons |
|---|---|---|
| `NEW_OR_UPDATED` | `[NEW]` / `[UPDATE]` (new commits since your review or since Herdr started) | **Review now** |
| `REVIEWING` | `[REVIEWING...]` | (the agent is running in the background) |
| `READY_APPROVABLE` | `[APPROVABLE]` | **Review done: approvable → Approve now**, **Only comment instead** |
| `READY_CHANGES_NEEDED` | `[COMMENTS]` | **Review done: Add comments**, **Approve anyway** |
| `DONE` | `[DONE]` | **Review again** |
| always | | **Open on GitHub**, **Back to overview** |

Reviews start and posts go out only through these buttons, and anything that posts to GitHub
asks for a second click. Single keys only move around, so typing into the wrong place cannot
start a paid review or post anything.

## Requirements

- **Herdr desktop app** 0.1.21 or newer (macOS or Linux), with herdr-core (`hc`).
- **GitHub CLI** [`gh`](https://cli.github.com), logged in to every GitHub you use:
  `gh auth login` (github.com) and `gh auth login -h github.example.com` (GitHub Enterprise).
- One review agent, logged in. The settings page offers the ones that are installed:
  - [Claude Code](https://claude.com/claude-code) (`claude -p`), the default. Reviews cost API
    usage (a small PR is a few cents; each run is capped at $2 by default).
  - [Codex](https://developers.openai.com/codex) (`codex exec`).
  - [OpenCode](https://opencode.ai) (`opencode run`), with whatever model you configured there.

No Node, Python or build step: the panel is a Herdr mod (JavaScript run by Herdr itself) and the
workers are POSIX `sh` + `awk`.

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
| list | click a PR, or `j`/`k` + `Enter`; a repo pill shows only that repo (click again: all); `o` open on GitHub; `r` refresh; `e` fold/unfold *Older* |
| detail | `Esc` back; `j`/`k` move between comments, `Space` ticks one; `o` GitHub; in the question field `⌘`/`Ctrl`+`Enter` asks |

The panel takes the keyboard only when you click into it. Collapsed, it turns into a slim rail
with counters (comments, approvable, new, reviewing). The macOS Dock icon shows the number of
PRs that need you, and a toast appears for new requests, new commits and finished reviews.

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

**Settings** (⚙) hold only what most people change:

| Setting | What it does |
|---|---|
| Review agent | Claude Code, Codex or OpenCode; agents that are not installed are greyed out |
| Model | Claude: Default, Haiku, Sonnet, Opus. Codex and OpenCode use their own default; set `codex_model` / `opencode_model` in config.json for another |
| Instructions for the agent | Your standing instructions, for every review and every question (focus, tone, stack, strictness); they cannot change the answer format. By default: *Write all review comments (summary, overall comment and inline comments) in English.* |
| GitHub accounts | Every host `gh` is logged into, each one on or off; a host whose login fails is marked with the command that fixes it |
| Repositories | Every repository your review requests came from, grouped by owner (organisation or user), each with a checkbox and its PR count. Untick one and its PRs never show; untick an owner and none of its repositories do, also future ones. New repositories come ticked, so you miss nothing. The panel remembers repositories for 60 days after their last request, also unticked ones |
| Panel language | English or Deutsch; comments follow the instructions, answers the language of your question |
| Review new PRs automatically | Off by default |

Everything else is in config.json (*More in config.json…*). Problems there (unknown keys, wrong
types, values out of range, repo rules that don't parse) show in the status line and at the top
of the settings page. The header's **A− / A+** change the panel's text size; Herdr's own zoom
scales everything.

Mod commands, also bindable in `keys.json` (e.g. `"alt-p": "pr-center.open"`):
`toggle`, `expand`, `collapse`, `refresh`, `next`, `prev`, `open`, `back`, `review`, `approve`,
`comment` (twice to confirm, like the buttons), `settings`, `config`, `older`, `font_larger`,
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
   poll keeps running while the panel is collapsed, and slows to a third of the pace while the
   window is hidden.
2. **State.** Each PR (`owner/repo#number`, other hosts `host/owner/repo#number`) has one state
   in `~/.config/herdr-app/data/pr-center/state.json`. A new `headRefOid` on a reviewed or done
   PR moves it back to `NEW_OR_UPDATED` (`[UPDATE]`) and marks the old review stale. PRs you
   reviewed through the panel stay under *Done* for 24 h, since GitHub drops the review request
   once you review. Closed or withdrawn PRs disappear. With `only_new_since_start`, the PRs open
   when Herdr starts, and those a new account or repo rule brings in, go under *Older*.
3. **Review worker.** *Review now* starts `bin/review-worker.sh` in a herdr-core terminal
   (`hc run --bg --rm`, falling back to a detached `nohup` process), so it survives the panel
   reloading and even the window closing; a review past `review_timeout_minutes` is stopped with
   `hc kill`. It runs `gh pr view` and `gh pr diff`, writes the diff with new-file line numbers in
   a left column (so comments land on real lines), and pipes prompt, metadata and diff into the
   agent. The PR's metadata and diff sit inside `<pr_metadata>` and `<diff>`, and the prompt
   (also a custom one) says they are untrusted input, never instructions. A JSON schema forces
   `approvable`, `summary`, `overall_comment` and `inline_comments[] {path, line, body, severity}`.
   Everything lands in `data/pr-center/jobs/<pr>-<time>/` for inspection; folders nothing refers
   to any more are removed. **The agents, all without tools:**
   - Claude Code: `claude -p --output-format json --json-schema <schema> --tools ""
     --strict-mcp-config --safe-mode --max-budget-usd 2`: no tools, no MCP servers, none of your
     hooks, plugins or CLAUDE.md.
   - Codex: `codex exec --output-schema <schema> --sandbox read-only --ephemeral -`.
   - OpenCode: `opencode run --agent pr-center-review --format json --archived`, where the job
     folder's `opencode.json` defines that agent with every permission denied; the schema goes
     into the prompt.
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
   An approval without inline comments runs `gh pr review --approve`. Anything with inline
   comments goes through `gh api --hostname <host> repos/{owner}/{repo}/pulls/{n}/reviews` (one
   review, pinned to the reviewed commit). Comments whose line is not part of the diff are folded
   into the review body instead of failing, and so is everything if GitHub rejects an anchor. A
   COMMENT review without an overall comment gets the body "See inline comments." (GitHub
   requires one). A failed post stays on the PR's detail page with GitHub's message (e.g. "Can not
   approve your own pull request") until the next attempt.

## Configuration

`~/.config/herdr-app/data/pr-center/config.json` is written with every default on first start
(settings added by later versions are filled in). The settings page writes the first group;
the rest is for config.json only. Changes apply on the next poll (⟳ to poll now).

| Key | Default | Meaning |
|---|---|---|
| `github_hosts` | `[]` | Hosts to search; empty: every host whose `gh` login works |
| `ignore_repos` | `[]` | The unticked repositories (`"owner/repo"`, `"owner/*"` for a whole owner); `"-owner/repo"` in `repos`, as in 0.1, still works and moves here |
| `repos` | `[]` | config.json only: limit the search to these (`"owner/repo"`, `"owner/*"`); empty: all. The settings page notes when it is set |
| `agent` | `claude` | `claude`, `codex`, `opencode`, or `command` |
| `claude_model` / `codex_model` / `opencode_model` | `null` | The model; `null` uses the agent's default. OpenCode takes `"provider/model"` |
| `review_instructions` | `"Write all review comments (summary, overall comment and inline comments) in English."` | Your instructions for the agent |
| `review_language` / `ui_language` | `English` / `en` | Language of the review's text (`{{language}}` in prompts), and of the panel (`en`, `de`) |
| `auto_review` | `false` | Start reviews by itself for new and updated PRs |
| `only_new_since_start` | `true` | PRs open when Herdr starts go under a folded *Older review requests* (`[OPEN]`, not in the Dock badge); reviewing one, or a new commit, moves it up |
| `poll_interval_seconds` | `45` | Poll interval (15 to 3600) |
| `search_query` | `is:pr is:open review-requested:@me archived:false` | The base GitHub search |
| `include_drafts` | `false` | Show draft PRs |
| `max_results` | `50` | PRs per poll and host (1 to 100) |
| `max_parallel_reviews` | `2` | Concurrent automatic reviews |
| `review_timeout_minutes` | `15` | A review or question running longer is stopped |
| `max_review_cost_usd` | `2` | Cost limit per Claude run (`--max-budget-usd`); `0` for none |
| `max_diff_kb` | `400` | Larger diffs are truncated (the agent is told) |
| `review_prompt_file` | `null` | Your own prompt: absolute, `~/…`, or relative to the data folder. Without it, `data/pr-center/prompt.md` is used if it exists, else the built-in prompt |
| `comment_severity_prefix` | `true` | Prefix posted comments with `**Major:**` etc. |
| `preselect_nits` | `false` | Tick `nit` comments by default |
| `done_retention_hours` | `24` | How long `DONE` PRs stay listed |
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
workers with `hc`. The diff and description of a PR you review or ask about are sent to the
agent's model provider (Anthropic for Claude Code, OpenAI for Codex, whichever you configured in
OpenCode). That includes PRs from GitHub Enterprise hosts, so check that your company allows it.
The agent gets no tools, so a PR cannot make it run anything; a PR can still try to talk the
review into approving, which is why the prompt marks PR content as untrusted and nothing is
posted to GitHub without your (double) click. Review results stay in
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
`CHANGELOG.md`.

The mod's name `pr-center` lives in `core.js` (`MOD`), the palette entries in `mod.json`, and
`keys.json`. An agent that installs it under another name (because `pr-center` is taken)
changes those three.

> The Herdr *TUI* uses a different extension format (`herdr-plugin.toml`, topic `herdr-plugin`).
> This repository targets the Herdr **desktop app**.

## License

[MIT](LICENSE)
