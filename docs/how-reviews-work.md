# How a review works

What happens between *Review now* and a comment on GitHub: what the panel loads, when a model runs,
which tools it gets, and what it costs. Function and file names point into `mods/pr-center/`
(`service.js` runs things, `core.js` decides, `bin/` holds the workers).

## At a glance

```text
  poll (45 s by default)         no model    gh search: PRs asked of you, follow-ups, your own
        │
  Review now / auto review       no model    service.startReview: job folder, prompt pieces
        │
  bin/review-worker.sh           no model    gh pr view + gh pr diff, guides, prompt.txt
        │
  ── the agent, once ──          MODEL       reads prompt.txt (diff only), no tools,
        │                                    cost limit; answers JSON: summary, comments, checks
  service.checkJob               no model    parse, anchor, mark discussed, tick, cost log
        │
  checks outside the diff        no model    bin/checkout.sh + grep: free
        │   (what a search leaves open)
  ── check in the repository ──  MODEL       only on your click (or "Always"): reads the
        │                                    checkout, Sonnet, at most $0.50
  you tick, edit, ask            MODEL       a question runs the agent once more (optional)
        │
  Approve / Post                 no model    gh api: one review, pinned to the reviewed commit
```

A model runs at most three kinds of times, and never by a single key: the **review**, a **check in
the repository**, and a **question** you ask. Everything else is the panel and `gh`.

| Step | Model | Tools | Sent to the model's provider | Cost |
|---|---|---|---|---|
| Finding PRs | no | – | nothing | free (GitHub API) |
| Review | yes, once | **none** | PR metadata, the diff, open threads, guides, your instructions; in a follow-up your earlier comments with replies | your model, stops at *Cost limit per review* ($2) |
| Searches for checks | no | – | nothing | free (disk and seconds) |
| Check in the repository | yes, on your click | read, search, list: **only** the checkout and the guides | the open checks, their comments, the diff of their files, what the searches found; files it reads | `verify_model` (Sonnet), at most `verify_cost_usd` ($0.50) |
| Question | yes, on your click | none, or reading the checkout once there is one | the diff, the review, the last 12 messages, your question | your model, the review's limit |
| Posting | no | – | nothing | free |

The cost of every run lands in the cost log (*Settings › Costs*, last 7 days).

## 1. Finding PRs (no model)

Every `poll_interval_seconds` (45 s by default, 15 to 3600) `Hub.poll` runs GraphQL searches with
`gh` on every account `gh` is logged into:

- **Asked of you:** `search_query` (`review-requested:@me`), with reviews, CI, labels and who is
  asked since when: what sorts the list into *Needs you*, *Up next* and *When you have time*
  (`core.priorityOf`).
- **Follow-ups:** PRs you reviewed or commented on that got commits since (`followup_query`,
  `comment_followup_query`).
- **Your own PRs** for *My PRs* (`mine_query`), at most every 90 s.
- **Closed** ones you were part of, every 5 minutes.

While the window is hidden it polls a third as often. When GitHub rate-limits, the interval doubles
each time (up to 16 times) until a poll goes through; after *Renew login* it polls every 15 s for 5
minutes, so the PRs are back as soon as access is granted.

`core.reconcile` merges the answers into the list. A PR with new commits after a review goes back to
*Review now*; the old review stays readable, marked as for an older commit.

## 2. Starting a review (no model)

A review starts when you click *Review now*, or by itself with *Review new PRs automatically*
(`auto_review`; never for bots' updates, PRs already open when Herdr started
(`only_new_since_start`), or your own PRs). At most `max_parallel_reviews` (2) run at once, the rest
wait. On a GitHub Enterprise host the first review asks whether code from there may go to the
agent's provider (`review_hosts`).

`Hub.startReview` prepares a job folder `data/pr-center/jobs/<pr>-<time>/`:

1. **A random boundary** (`boundary`): the PR's content goes inside tags with this suffix, so a PR
   cannot close them and pose as instructions.
2. **Open review threads** (`threads.json`): one GraphQL call for the PR's unresolved threads on
   current code, by anyone (in a follow-up yours come as the earlier review instead). The agent is
   told not to raise their points again.
3. **A follow-up** (`previous.json`, `interdiff.patch`): when you reviewed before, your earlier
   comments with their replies, and the changes since your review when the branch only grew
   (GitHub's compare; rebased or force-pushed: the whole diff).
4. **Where the guides come from** (`guides.want`): the repository's **default** branch, looked up
   with `gh api`. Not the PR's branch or its base branch: either could rewrite them.
5. **The instructions** (`instructions.md`, `core.buildPrompt`), in this order: the review prompt
   (`review_prompt_file`, else `prompt.md` in the data folder if you put one there, else the
   built-in one), the rules for untrusted content, the rules for code outside the diff (write it as
   a question and a check), the rules for threads and guides, for OpenCode and a custom command the
   answer format, and your own instructions last.
6. **The answer format** (`schema.json`): summary, overall comment, inline comments with severity
   and basis, up to 8 checks; a follow-up adds a verdict per earlier comment. Claude Code gets it as
   `--json-schema`, Codex as `--output-schema` (strict).
7. **The agent's command line** (`core.agentArgv`), see [the agents](#the-agents).

Then it starts `bin/review-worker.sh` in a background Herdr terminal (`hc run --bg`), so a review
survives the panel reloading or closing.

## 3. The worker (no model until its last line)

`bin/review-worker.sh` runs on its own and writes everything into the job folder:

1. `gh pr view` → `pr.json`: title, description, author, branches, files, labels, the last 20
   reviews and comments (shortened to 1500 characters each).
2. `gh pr diff` → `diff.patch`, then `diff.annotated`: every line gets its line number in the new
   file, so comments can be anchored. **Lock files and generated files** (by name, or with very long
   lines like compiled catalogs) are left out with a one-line note: they cost the most tokens and
   say the least.
3. **The guides:** a sparse, blob-less `git fetch` of only `AGENTS.md`, `CLAUDE.md`, Copilot's
   instructions, `REVIEW.md`, `CONTRIBUTING.md` and skills (`SKILL.md` folders) from the default
   branch, Markdown only (64 KB a file, 512 KB in all) → `guides/`. Short guides go into the prompt
   in full (8 KB each, 16 KB in all), skills by name and description. Nothing in them runs.
4. **`prompt.txt`**: the instructions, then the metadata, your earlier review (a follow-up), the
   guides, the open threads, and the annotated diff (cut at `max_diff_kb`, 400 KB; the agent is told
   when). Everything from the PR is marked untrusted.
5. **The agent, once:** `prompt.txt` on stdin, the answer to `agent.out`, the exit code to `code`.

The review itself sees the **diff only**: no checkout, no files, no tools.

## 4. The model's run

The agent reads the prompt and answers one JSON object. It may not read files or run anything (see
[the agents](#the-agents)). What it cannot see, code outside the diff, it must not state as a fact:
it writes such a point as a question (`basis: "assumption"`) and adds a **check**, a literal text to
search for and what a match or none means. A renamed or removed export, UI text, key or route gets a
check for its other uses too.

Limits: Claude Code stops at `max_review_cost_usd` ($2, `--max-budget-usd`); every agent is stopped
after `review_timeout_minutes` (15). The panel watches the job folder and picks the answer up when
`code` appears.

## 5. After the answer (no model)

`Hub.checkJob` turns the answer into the review you see:

- **Cost** from the agent's report into the cost log, also when the answer cannot be read.
- **Comments:** cleaned up; an assumption is shown and posted as at most *minor* (the agent's
  severity comes back if a check confirms it). Each is anchored to a line GitHub accepts; one that
  cannot be is folded into the review's body when posting.
- **Discussed:** a comment on a point an open thread raises is marked *Discussed by @ann* and not
  ticked.
- **Ticked by default:** comments the diff shows, not nits (`preselect_nits`), not assumptions, not
  discussed ones.
- **Recommendation:** *approve* or *changes*; for your own PR *ready for others to review* or *worth
  fixing first*.
- With checks, `Hub.runChecks` starts at once.

## 6. Checks outside the diff

**For free, at once** (`Hub.runChecks`, no model): `bin/checkout.sh` fetches the PR's files at the
reviewed commit (one shallow `git fetch`, `gh` as the credential helper), removes `.git`, and
secret-looking files (`.env`, keys, credentials, …), writes symlinks as plain files (none can point
out of the folder), and replaces machine-written files with a note. Each check's text is searched
with `grep -rIcF` (a fixed string, text files only), narrowed to its path glob. Lines the PR adds
itself do not count (`core.decideCheck`). Found or not decides the check where the agent said what
that means: a comment refuted this way reads **No issue** and is unticked. A check about other uses
of something the PR changed reads *No other uses* when nothing is found.

**A model, only if you want** (`Hub.startVerify`): what a search could not settle waits under
*Checks outside the diff* with **Check in the repository · at most $0.50** and **I'll check it
myself** (with *Checks outside the diff: Always*, `verify_auto`, it starts by itself where a cost
limit applies). That run (`bin/ask-worker.sh`) gets only the open checks, their comments, the diff
of their files and what the searches found, not the whole review; it may **read and search the
checkout and the guides, nothing else**, with `verify_model` (Sonnet) and at most `verify_cost_usd`.
It answers each check *refuted*, *confirmed* or *unclear* with evidence; a confirmed comment becomes
*✓ Checked*, a refuted one *No issue*, and what it finds beyond becomes a new comment.

## 7. Questions (a model, on your click)

A question on the detail page runs the agent once (`Hub.ask`, `bin/ask-worker.sh`) with the diff,
the review, the last 12 messages and your question, plus the threads and guides. Once the checks
checked the PR out, it may read that checkout too. It answers in the panel and may add or reword
comments; nothing is posted.

## 8. Posting (no model)

*Approve*, *Post*, *Request changes* or a pending review on GitHub, each after a second click
(`Hub.submit`):

1. The PR's head is looked up again: with new commits since the review, nothing is posted and the
   review is marked as for an older commit.
2. One review goes out with the ticked comments (`gh api …/pulls/<n>/reviews`), pinned to the
   reviewed commit (`commit_id`). If GitHub refuses a line, everything goes as one review body.
3. On your own PR only comments go (GitHub refuses approving it).

## The agents

What each agent may do in a review and in a check in the repository (`core.agentArgv`):

| Agent | Review (no checkout) | Check in the repository |
|---|---|---|
| Claude Code (`-p`) | `--tools ""` (none), `--strict-mcp-config` (no MCP servers), `--safe-mode` (no hooks, plugins or `CLAUDE.md` of yours) | `--tools Read,Grep,Glob`, `--add-dir` only the checkout and the guides, secret files denied by name |
| OpenCode (`run`) | its own agent `pr-center-review` that may do nothing | that agent may read only `src/` and `guides/`, grep and glob |
| Codex (`exec`) | `--sandbox read-only` | the same: **it can read any file** on the machine, only the prompt says where |
| Custom command | what you set up | what you set up |

`allow_tools: true` lifts these restrictions; flags in `*_extra_args` that would lift them are
dropped otherwise.

## The job folder

Each review keeps its folder in `~/.config/herdr-app/data/pr-center/jobs/` while it is listed:
`instructions.md`, `prompt.txt` (exactly what the model got), `agent.out` (its answer), `pr.json`,
`diff.patch` and `diff.annotated`, `threads.json`, `previous.json`, `guides/` and `guides.prompt`,
`src/` once the checks checked out, and per check or question `<name>.prompt` / `.out`. Reading
`prompt.txt` and `agent.out` is the quickest way to see why a review said what it said. The worker's
header (`bin/review-worker.sh`) lists every file.
