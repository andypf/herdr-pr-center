# Configuration

`~/.config/herdr-app/data/pr-center/config.json` is written with every default on first start
(settings added by later versions are filled in). The settings page writes the first group;
the rest is for config.json only. Changes apply on the next poll (click *updated …* in the panel to poll now).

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
| `verify_auto` | `false` | Checks outside the diff that a search cannot settle: `false` asks first (*Check in the repository* / *I'll check it myself*), `true` starts the check at once |
| `verify_cost_usd` | `0.5` | Cost limit of a check in the repository (Claude Code, `--max-budget-usd`; *Limit per check* in the settings); `0` for none |
| `verify_model` | `sonnet` | The model of a check in the repository (Claude Code); `""` for the review's (Settings > Costs) |
| `repo_guides` | `true` | Give the agent the repository's guides for agents from its default branch: `AGENTS.md`, `CLAUDE.md`, `.github/copilot-instructions.md`, `.github/instructions/*.md`, `REVIEW.md`, `CONTRIBUTING.md` and skills (`SKILL.md` with the Markdown in its folder). Short guides go in full, skills by name and description (16 KB each part); a check in the repository reads a skill's full text where it applies |
| `auto_review` | `false` | Start reviews by itself for new and updated PRs |
| `only_new_since_start` | `true` | PRs open when Herdr starts do not toast and are not reviewed automatically (they still rank like any other) |
| `urgent_labels` | `["security", "hotfix", "urgent", "critical", "blocker", "release-blocker", "p0", "p1"]` | Labels that put a PR under *Needs you* (a bot's: first in *Up next*) |
| `review_sla_hours` | `24` | Working hours (Monday to Friday) a personal request may wait before it is *Waiting on you* |
| `stale_after_days` | `30` | Requests waiting longer go under *When you have time* as *Stale* |
| `bot_authors` | `["renovate", "dependabot", …]` | Authors counted as bots besides GitHub Apps |
| `poll_interval_seconds` | `45` | Poll interval (15 to 3600) |
| `search_query` | `is:pr is:open review-requested:@me archived:false` | The base GitHub search |
| `followup_query` | `is:pr is:open reviewed-by:@me -author:@me archived:false` | The PRs you reviewed, which come back when commits land after your review; `""` turns it off |
| `mine_query` | `is:pr is:open author:@me archived:false` | Your own open PRs for *My PRs* (where each stands: conflict, CI, changes asked, new comments, approved, waiting); `""` turns the section off |
| `comment_followup_query` | `is:pr is:open commenter:@me -author:@me -reviewed-by:@me archived:false` | The same for PRs you only commented on: back when commits land after your last comment; `""` turns it off |
| `include_drafts` | `false` | Show draft PRs (the list's *Drafts* switch) |
| `max_results` | `50` | PRs per poll and host (1 to 100) |
| `max_parallel_reviews` | `2` | Concurrent automatic reviews (Settings > Automation) |
| `review_timeout_minutes` | `15` | A review or question running longer is stopped |
| `max_review_cost_usd` | `2` | Cost limit per Claude review or question (`--max-budget-usd`); `0` for none |
| `max_diff_kb` | `400` | Larger diffs are truncated (the agent is told). Lock files and generated files (`*.gen.ts`, `*.min.js`, snapshots, compiled message catalogs, code with lines over 2000 characters) do not count: the agent sees a one-line note instead of their hunks |
| `review_prompt_file` | `null` | Your own prompt for first reviews: absolute, `~/…`, or relative to the data folder. Without it, `data/pr-center/prompt.md` is used if it exists, else the built-in prompt. Follow-ups use their own |
| `comment_severity_prefix` | `true` | Prefix posted comments with `**Major:**` etc. |
| `preselect_nits` | `false` | Tick `nit` comments by default |
| `done_retention_hours` | `24` | How long `DONE` PRs and closed PRs stay listed |
| `notifications` / `dock_badge` | `true` / `true` | Toasts (Settings > Notifications); the count on the Dock icon (macOS) |
| `font_size_offset` | `0` | Panel text size relative to Herdr's UI font, −4 to +10 (A−/A+) |
| `expanded_width` / `collapsed_width` | `560` / `46` | Panel widths in px; a width you drag is remembered until you change `expanded_width` |
| `gh_command` / `claude_command` / `codex_command` / `opencode_command` | `gh` / … | Programs to run (name or absolute path) |
| `claude_extra_args` / `codex_extra_args` | `[]` | More arguments, e.g. `["--fallback-model", "sonnet"]` |
| `agent_command` | `[]` | For `"agent": "command"`, e.g. `["/usr/local/bin/my-review", "--schema", "{schema}"]` |
| `allow_tools` | `false` | `true` drops the lockdown and lets extra args give the agent tools. Only for trusted PRs |

A custom prompt only needs to describe *how* to review: the answer's shape is enforced either
way. See `DEFAULT_PROMPT` in [`mods/pr-center/core.js`](../mods/pr-center/core.js) for a starting
point.

"Since start" means since the Herdr app process started (its pid and start time): reloading the
panel or editing the config keeps it, restarting Herdr starts over.

The mod commands, for `keys.json` (e.g. `"alt-p": "pr-center.open"`): `toggle`, `expand`,
`collapse`, `show` (open the PR of the last toast), `closed`, `mine` (unfold *My PRs*), `later`
(fold or unfold *When you have time*; `older` still works), `refresh`, `search`, `next`, `prev`,
`open`, `back`, `review`, `stop`, `approve`, `comment`, `request_changes` (`stop` and the last
three twice to confirm, like the buttons), `settings` (open the settings page), `config` (open
`config.json` in your editor), `font_larger`, `font_smaller`, `focus`.

`review_context` (0.3 and before) is no longer read: every review reads the diff only and hands
what it needs from the rest of the repository over as checks. Left in a config.json, it is
ignored.
