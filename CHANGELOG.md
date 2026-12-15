# Changelog

## Unreleased

### New

- **Onboarding.** Until everything the list needs is there, the panel shows a checklist instead:
  review agent, GitHub CLI, GitHub login, and on Windows `sh`; with *Diff + repository* also
  `git`. Each row is checked (spinner), there (✓ with what was found), missing (✗ with how to
  fix it on this machine and, where the panel can, a button), waiting on another row (○) or
  optional (⚠ in yellow). A missing review agent is the only red: the panel cannot set that up
  for you. Agent, `gh` and its login keep the list away; `sh` and `git` only stop some reviews and
  show as a yellow card above the list. Once all is there it says *All set* and the list comes.
  It shows at a start only when something was missing last time; otherwise the list comes at
  once, the check runs behind it, and the onboarding returns if something goes missing later.
- **Install gh and git with a click.** *Install gh and log in* opens a tab on this computer (also
  when a remote space is shown) that installs `gh` with this machine's package manager (winget,
  scoop, choco; brew, MacPorts; apt, dnf, yum, pacman, zypper, apk) and runs `gh auth login`;
  everything, a sudo password or a Windows prompt too, in sight. *Install git* does the same for
  `git`; on Windows *Install Git for Windows* brings `git` and the `sh` reviews run in. With more
  than one missing, *Install everything missing* does all in one tab. apt, yum and zypper use
  GitHub's own repository for `gh`, distribution packages can be years old. The panel checks
  every few seconds meanwhile, finds what was installed by its full path (no Herdr restart for
  PATH) and loads the list. A `gh` too old for `gh auth status --json` shows as *too old* with
  *Update gh*, not as logged out.
- **Check setup.** Settings > Panel has *Check setup*: it checks everything again and shows the
  checklist, which steps aside by itself when all is there.
- **The exact system.** The onboarding says where it runs, e.g. *Windows 11 (26200) · winget ·
  AMD64* or *Ubuntu 24.04 LTS (WSL) · apt · x86_64*; on Linux the distribution's own package
  manager (from `/etc/os-release`) wins over others that happen to be there.
- **The chosen agent counts.** The onboarding also shows when the agent picked in the settings
  is not installed, even if another one is, with *Use Claude Code* (or OpenCode) to switch;
  before, the review failed with *Review agent not found*.
- Without `gh` or a login the panel no longer polls GitHub, so no raw `spawn gh` error shows.

### Fixed

- **Windows: reviews find `sh`.** The workers and every POSIX call (`kill`, `rm`, `ls`, `ps`)
  go through one `sh`: on macOS and Linux plain `sh`, on Windows the first that runs of `sh` on
  PATH (WSL, Git Bash), the one next to `git`, and Git for Windows' usual places, by full path.
  No PATH change needed; before, `kill -0` failed there and running reviews looked dead.

## 0.3.0

### New

- **Edit before you post.** Every suggested comment and the overall comment has *Edit*: change
  the text in place (⌘/Ctrl+Enter saves, Esc cancels) instead of asking the agent to reword it.
- **Code suggestions.** The agent can propose the new text of a line; it shows under the
  comment as *Suggested change* and is posted as a GitHub ```` ```suggestion ```` the author
  applies with one click (*Remove change* drops it).
- **Request changes** and **Draft on GitHub** beside the main button: post the ticked comments as
  "Changes requested", or save them as your pending review and finish it on GitHub.
- **GitHub's HTML renders.** PR descriptions, summaries and answers convert `<details>`,
  `<summary>`, `<br>`, links, images, headings and lists to Markdown; `<details>` are foldable
  blocks, folded as on GitHub; `> [!WARNING]` and the other alerts get a heading; HTML comments
  go. Raw HTML stays off.
- **Rows lead with the title** and the waiting time; below, always, the reason as a badge in the
  lane's color (*Dependency update* for bots), the author, the number (with the repo only while
  several show), CI and `+adds −dels`. Conventional-commit prefixes (`chore(deps):`) are dimmed
  so the rest of the title leads. With nothing under *Needs you* that section is a single line.
- **Dependency updates are no longer a third level.** They close *When you have time* as rows
  tagged *Dependency update*, and *Review n updates* sits in the lane's header.
- **Search** (`/` or the search icon) over title, repo, number, author, branch and labels.
- **Key help** under the header (the ? button) instead of a tooltip; `d` folds *Done*.
- **Toasts open their PR.**
- The agent sees the PR's earlier reviews and comments (the last 20 of each) and is told not to
  repeat them.
- Herdr's look everywhere: every color by role from Herdr's theme in one palette (focus in
  `ring`, the commented diff line in `selection`, the key help on `popover`), text on filled
  colors in the theme's own dark or light text, sizes from Herdr's UI font. Back and GitHub
  carry the accent so they stand apart from the content.
- The text size moved from the header to *Settings > Panel*; the status line is one line.
- **The list ranks by what needs you first.** Three lanes instead of a sort by state: *Needs
  you* (a finished review waiting for your click, re-reviews after you posted, urgent labels
  and release branches, personal requests over one working day, others approved and you are
  still asked), *Up next* (asked of you, or of your team while nobody has reviewed yet) and a
  folded *When you have time* (your team is on it, drafts, failing CI, approved already, stale
  requests, and bots' dependency updates, with **Review n updates**). Each row shows the reason
  in words, a dot in Herdr's status colors, CI, size and how long it has waited **for you**
  (since the request, not the last push); its tooltip explains the reason. The search brings who
  is asked and since when, reviews, CI, labels and whether a bot wrote it; older GitHub
  Enterprise servers fall back to the basic search. `urgent_labels`, `review_sla_hours`,
  `stale_after_days` and `bot_authors` in config.json.
- Only *Needs you* counts in the header, the rail (YOU, NEXT) and the Dock, and toasts skip bots
  and PRs that can wait. Auto review skips bots.
- **The agent can read the repository.** With *What the agent sees: Diff + repository*
  (`review_context: "repo"`; the default is *Diff only*) every review checks the PR's head out, shallow and read-only, without
  `.git`, symlinks or secret-looking files (`.env*`, keys, `.npmrc`, `kubeconfig`, …), so the
  agent can read callers, tests and conventions around the change. Claude Code may read only
  that folder (Read, Grep, Glob; no shell, no web), OpenCode likewise; Codex can read any file,
  which the settings say. Questions about the review read the same checkout. A checkout that
  fails falls back to the diff. *Diff only* keeps the old behaviour.
- **Asks before company code leaves.** The first review of a PR on a host other than github.com
  (GitHub Enterprise) asks in the footer whether its code may go to the agent's provider;
  the host is then remembered (`review_hosts`, *Reviews on company hosts* in the settings, where
  it can be taken back). Automatic reviews skip hosts not allowed.
- **The code under each comment.** Suggested comments show the diff lines around their line,
  the commented one highlighted.
- **All / None** beside *Suggested comments*.
- **Tooltips** and accessibility labels on the header icons, rows, comment cards, chips and the rail's counters.
- The settings say how locked down the picked agent is.
- Every review and question prompt tells the agent to read nothing outside the checkout (no
  files at all with *Diff only*), run no commands, open no `.env` files, keys or credentials, and
  never quote a secret, also with your own prompt and instructions.

### Fixed

- The first review on a company host asks in the footer (who gets the code, *Allow and review*
  or *Cancel*) instead of inside an 8-second armed button.
- The instructions save as you type (and say *Saved*), not only when the field loses focus.
- Placeholders follow the panel's language without a reload.
- `j`/`k` on the detail page scroll the picked comment into view.
- `gh` calls behind a button time out after 30 s; GitHub rate limits slow the poll down (up to
  16×) and say so in the status line.
- For OpenCode the consent question names the provider of `opencode_model`.
- Lanes are worked out once per change instead of several times per draw.
- Finished reviews and answers show at once (the jobs folder is watched).
- Numbers on filled colors (the rail's counters, the header's *Needs you* count, armed buttons)
  were invisible in glass layouts, whose `background` is transparent; they use it opaque now.
- The keyboard cursor (a row, a comment card's ring) shows only while the panel has the
  keyboard, so it no longer reads as a pick.
- Waiting times are red only under *Needs you*, not on overdue rows of the other lanes.
- A question that changes no comment no longer fails with *Failed to provide valid structured
  output*: only the answer is required (and only `approvable`, `summary` and `overall_comment`
  in a review); an agent that still misses the form says so in words.
- **Review texts can be selected and copied** with the mouse (⌘C / Ctrl+C): summary, overall
  comment, suggested comments, your earlier comments and their notes, questions and answers,
  the title and errors. Selecting inside a comment card does not tick it. Leaked tool-call tags
  (`</answer> </invoke>`) at the end of an agent's text are dropped.
- **Generated files no longer eat the budget.** Lock files, generated files and compiled
  message catalogs reach the agent as a one-line note instead of their hunks (a PR with two
  250 KB Lingui catalogs had spent the whole $2 limit on them). Prose stays.
- **Cost limit in the settings** (Claude Code: $0.50, $1, $2, $5, none). It holds for the diff
  only; with *Diff + repository* a review runs without a limit, since reading files is what costs.
- **Repo pills add up and exclude.** A click adds a repo to those shown (several at once),
  ⌥-click or right-click hides one (*−juno*, struck through); *All* clears both.
- **Merged or closed PRs you were part of** (written, reviewed or commented on) toast, and stay
  24 h in a folded *Closed* section; a PR you finished here leaves *Done* once it is closed.
- PRs you only **commented on** come back as *Updated since your review* too, when commits land
  after your last comment (`comment_followup_query`).
- **Follow-ups on PRs you reviewed.** GitHub drops you from the requested reviewers once you
  review, so new commits went unnoticed. A second search (`followup_query`) brings back the PRs
  you reviewed (here or on GitHub) once commits land after your review: *Needs you*, *Updated
  since your review*. Their review is a follow-up: the agent judges each of your earlier
  comments against the code (*Addressed*, *Partly*, *Not addressed*, *Disputed*) and looks for new
  problems only in the changes since your review, which it gets instead of the whole diff (on
  aurora-dashboard#1601: 9 KB instead of 297 KB). The detail page lists your earlier comments
  with their verdicts; a click opens the thread.
- **The review's state stays in view.** While a review runs, the footer (which never scrolls)
  shows *Claude Code is reviewing… 1:23* where the button was, with *Stop review*; when it ends,
  a line there leads up to the result. The header shows the state beside the PR (*Reviewing…*,
  *✓ Approvable*, *✎ 3 comments*, *✗ Review failed*). Before, the footer vanished and the only
  sign was at the top of the page, scrolled away.
- A review or question that fails says why in words (*Stopped at the cost limit: $2.13 spent,
  $2 allowed …*, the turn limit, the agent's own error) instead of Claude's raw JSON.

### Security

- Secret-looking files are deleted from the checkout whatever their case (`.ENV`,
  `Deploy.PEM`), and more of them (`.git-credentials`, `.dockercfg`, `*.p8`, `*.ovpn`,
  `service-account*.json`, `secrets.y*ml`, `*.tfstate.*`, `htpasswd`). Git LFS files stay
  pointers.
- The tags around the PR's content carry a random suffix per review, so a PR cannot close
  `</diff>` and pass its own text off as instructions.


- A repository whose only review request is a draft now shows in the settings' repository
  list (the draft itself stays hidden unless `include_drafts` is set).
- PR descriptions and the agent's text render Markdown with raw HTML off.
- Approving without inline comments is pinned to the reviewed commit too (reviews API with
  `commit_id` instead of `gh pr review --approve`).
- Comments are folded into the review body only when GitHub rejects an anchor, not on any 422.
  A pending review of your own on the PR gets a message that says what to do.
- The *Ask* button no longer slides out of view next to its hint.
- Text on filled colors (armed and approve buttons, rail counters) is dark or white, whichever
  reads better, also in light themes. Unticked comment cards keep their text contrast.
- The PR description is loaded again each time its page opens.
- Job folders are removed only when their path lies inside the jobs folder (no `..`).
- `scripts/link.sh` warns only when none of Claude Code, Codex and OpenCode is installed.

### Changed

- The *Older review requests* section is gone: PRs open when Herdr started rank like any other
  (the oldest are often the most pressing); `only_new_since_start` now only keeps them from
  toasting and being reviewed automatically.
- The detail page: one main button with a concrete label (*Post 3 comments*, *Approve*,
  *Approve with 2 comments*) and the opposite choice as a quiet text button below it; *Re-run*
  in the recommendation box; `‹ PRs` back (named after where it leads) with the PR as the
  title beside it, and ↗ GitHub, in the header; the keys behind a `?` in the header instead of a
  footer. Before posting, a line says what goes out (which comments, the overall comment, the
  commit). *Ask* is a secondary button, so the footer's is the page's one primary action. The
  back button (in the header) and *GitHub ↗* (beside the PR's `owner/repo#n`, since it belongs to
  the PR) are secondary buttons (a border on a raised fill, an accent icon), 84 to 200 px wide,
  plain to see on any background while the filled main button still stands out. Each PR's page opens at
  its top.
- The settings page: groups *Agent*, *Panel*, *Pull requests*, the model right under the agent,
  the long repository list last, auto review as a switch, no footer. One choice of a few
  (agent, model, what the agent sees, language) is a segmented control with the pick filled;
  GitHub accounts and company hosts are checkbox lists like the repositories.
- The header has no refresh button: *updated …* in the status line refreshes (with a spinner
  while it runs). The status line's summary is on the list only; the detail and settings pages
  show it only for something that needs attention.
- README and RECIPE no longer say that every agent runs without tools: Codex's read-only sandbox
  can still read files, and OpenCode loads global plugins.

## 0.2.0

### New

- **Ask about a review, in the panel.** Below the suggested comments, a question field sends
  your question to the agent, which answers from the diff, its review and the conversation (no
  tools, posts nothing), and can add new suggested comments or reword existing ones (by the id
  shown on each card).
- **Comments in English by default.** The instructions for the agent start with that; the
  language setting now switches the panel only, and answers follow the question's language.
- **Claude Code, Codex or OpenCode.** The settings page offers the agents that are installed
  (Herdr's own check) and greys out the rest. OpenCode runs as an agent with every permission
  denied; Codex in its read-only sandbox. Any other command works via `agent_command`.
- **Every GitHub account.** The panel searches every host `gh` is logged into (github.com and
  GitHub Enterprise), each one on or off in the settings. A host whose login fails is marked
  with the command that fixes it, and does not hold up the others.
- **Repositories with checkboxes.** The settings list every repository your review requests
  came from, grouped by owner; untick a repository or a whole owner to hide it. New ones come
  ticked (`ignore_repos`; a whitelist `repos` stays available in config.json).
- **Repo pills** above the list narrow it to one repository.
- **Fewer settings.** The settings page has the agent, model, your instructions for the agent,
  GitHub accounts, repositories, panel language and auto review; everything else is in
  config.json, whose problems show in the status line.
- **Cost limit.** `max_review_cost_usd` (2 by default) caps every Claude run.

### Fixed

- state.json loads again: reviews, done PRs and running reviews were lost on every restart and
  hot reload.
- Single keys no longer start reviews or post: `v`, `a` and `c` are gone (buttons only), and
  expanding the panel, also from a toast, no longer takes the keyboard.
- The reviewer's lockdown can no longer be undone by `claude_extra_args`: no tools, no MCP
  servers, none of your hooks or CLAUDE.md, unless `allow_tools` is set.
- PR content is marked as untrusted input in the prompt, also after a custom prompt.
- The workers run in a herdr-core terminal (`hc run`) and are stopped with `hc kill`.
- Job folders nothing refers to are cleaned up.
- One timer per panel copy instead of two; "updated … ago" no longer stands still.

### Changed

- The per-PR instructions field is gone: your instructions for the agent live in the
  settings, and the question field covers the rest.
- `"-owner/repo"` rules in `repos` move to `ignore_repos`.

## 0.1.0

- First release: review requests in a sidebar, Claude Code reviews in the background, approve or
  post the suggested comments, collapsed counter rail.
