# Changelog

## Unreleased

### Changed

- **The settings, ordered by what you want done:** *Review*, *Automation*, *Costs*,
  *Notifications*, *Panel*, *Pull requests*, *Advanced*. New on the page: reviews at once, the
  model for checks, toasts on or off, and what the last 7 days cost. Each hint is
  one line; a click on the ⓘ opens the details and the `config.json` key under the setting.
  *Automation* starts with what a review, a search and a check are. *Advanced* lists what
  `config.json` changes beyond the page.

- **A− and A+ are back in the header** (beside the icons; hidden below 360 px of panel width);
  *Settings > Panel* still shows the size.

- **Toasts stay out of the way.** Herdr shows toasts at the bottom right, over the panel's
  buttons. The panel sends none while you work in it (a PR or the settings open, the window
  active) and none for a post you just clicked; the list, the header's count and the Dock still
  show what came in.

- **One way to review: the diff first, the repository only where needed.** *What the agent sees*
  is gone. Every review reads the diff only (one turn, the cost limit applies) and hands every
  point about code outside it over as a **check**: a question, a literal text to search for and
  what a match or none means. Every renamed, removed or re-typed export, UI text, key or route
  gets a check for its other uses too. Then:
  1. **For free**, the panel checks the PR's files out (`bin/checkout.sh`, seconds) and runs the
     searches (`grep -rIcF`). A Lingui label that is in `messages.po` already: the comment is
     **No issue** and unticked, no model asked (aurora-dashboard: checkout in 5 s, 17 MB, each
     search under 2 s).
  2. **Only after you allow it**, an agent checks what a search could not settle: *Check in the
     repository · at most $0.50* or *I'll check it myself*. It runs with its own model
     (`verify_model`, Sonnet) and limit (`verify_cost_usd`), sees only the open checks, their
     comments and the diff of their files (not the whole diff every turn), may read the checkout
     and the guides, and answers each check (refuted, confirmed, unclear) with evidence; what it
     finds beyond becomes a new comment. *Checks outside the diff: Always* (`verify_auto`) starts
     it by itself.
  With Claude Code every run has a cost limit (unless you set one to *None*); Codex, OpenCode and
  a custom command have none, so *Always* asks with them. `review_context` is no longer read.
- **A run stopped at its cost limit says which limit and offers the settings.** A review or
  question names *Cost limit per review*, a check in the repository *Limit per check* (its own
  limit, now in the settings: $0.25, $0.50, $1, $2, none) and keeps the review; each comes with
  *Open settings*. Before, a check at its limit named the review's limit.

### New

- **The setup check asks whether the review agent is logged in**, by its own status command
  (free, no model): `claude auth status`, `codex login status`, `opencode auth list`. Only a clear
  "not logged in" warns, in yellow and without stopping the list: *Log in* opens a tab with the
  agent's login, *It works, hide this* is for an API key from the environment or a provider of
  your own (which the status commands do not see).
- **My PRs:** your own open PRs in a folded section of their own (*PR Center: My PRs* in the
  palette opens it), each with where it stands, the first that applies: *Merge conflict*, *CI
  failed*, *Changes requested*, *New comments* (by someone else after your last commit; bots and
  approvals not counted), *Approved*, *Waiting for review · 3d*, *No reviewer asked*, *Untouched*
  (after `stale_after_days`), *Draft*; open review threads beside it. Your turn first; the
  section's header says how many are your turn, with a dot. They count neither in the header nor
  on the Dock, send no toasts and are never reviewed by themselves.
- **Pre-review your own PR:** a click opens it in the panel like any PR; *Review now* runs the
  same review (diff, free searches, checks after consent, cost limit) before you ask others. Its
  comments can be posted as a comment review; approve and request changes are not offered
  (GitHub refuses them on your own PR). The recommendation reads *ready for others to review* or
  *worth fixing first*. Your PRs' repos get pills too, with the dot where it is your turn; the
  pills narrow *My PRs* like every section, and "+N in hidden repos" beside it says what they
  hide. `mine_query` sets the search, `""` turns it off. One GraphQL search per host, at most
  every 90 s; ignored repos apply at once.
- *PR Center: Search* in the palette; the search (key, icon or palette) opens a folded panel first.
- **Onboarding.** Until everything the list needs is there, the panel shows a checklist instead:
  review agent, GitHub CLI, GitHub login, on Windows `sh`, and `git` (for the checks' searches
  in the repository; without it reviews still run, *Go on without git* hides the card). Each row is checked (spinner), there (✓ with what was found), missing (✗ with how to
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
- **Drafts in the list:** a *Drafts* switch at the end of the status line ("updated …"), with how
  many the search found, shows or hides them.
- **Put a PR off:** *🕒 Later* on the row of a PR that needs you or is next (it shows under the
  pointer), or the clock in the detail page's header, then *1 day · 2 days · 1 week* (or `z` for a
  day). It waits under *When you have time*, out of the counts, until then or until new
  commits come; *Show again* brings it back sooner.
- **What it cost:** every review, check and question is logged (30 days); the settings show the
  last 7 days.

- **The repository's own guides and skills.** Every review (and question) gets the repository's
  guides for agents: `AGENTS.md` and `CLAUDE.md` (anywhere), Copilot's instructions, `REVIEW.md`,
  `CONTRIBUTING.md` and skills (`SKILL.md` with the Markdown in its folder), **from the
  repository's default branch**, never the PR's own files or a base branch anyone may push to,
  either of which could rewrite them to steer the review (a PR that changes a guide gets that
  change reviewed, not followed). A blob-less, sparse fetch brings just these files
  (aurora-dashboard: 3 guides and 5 skills, 136 KB, in 6 s). Short guides go into the prompt in
  full (8 KB each, 16 KB in all), skills with their name and description (16 KB in all, then
  "+N more"; 12.7 KB for aurora); a check in the repository reads a skill's full text and
  references only where it applies, and names the rule it applies. Markdown
  only, nothing is run; your instructions still win. A switch in the settings
  (*Follow the repository's guides and skills*, `repo_guides`, on by default); the review's info
  line says what it followed.

- **No more repeats of open threads.** Every review now knows the PR's open review threads (by
  colleagues, Copilot's reviewer, or you outside a follow-up: unresolved, on current code, the
  last 50, each comment cut to 300 characters; a few KB) and is told not to raise their points
  again, only to agree briefly in the overall comment. They come from the GraphQL query the
  follow-up review made already, so no extra call; resolved threads do not count, so a point
  that is broken again can still be raised. Questions about a review know them too.
- **Already discussed:** a suggested comment within 2 lines of an open thread on the same file is
  marked *Discussed by @ann* (a click opens the thread) and not ticked, also when the agent
  ignored the rule. The review's info line says how many open threads it knew.

- **Check before you claim.** False positives came from claims about code the agent never saw
  (a label "missing" from the Lingui catalog that was in it already). A review may only ask such
  a point, as a check (see *Changed*); a check in the repository has to search before it
  decides (Grep for the string, symbol or key, then read only the lines it needs).
- **Every suggested comment says what it rests on:** *✓ Checked* (verified in the checkout) or
  *Unverified* (rests on code outside the diff). Unverified comments are never ticked by
  default, so a guess does not go out by accident. The field is asked for, not required: an
  agent that leaves it out does not fail the review.
- **Machine-written files leave the checkout.** A file over 10 KB with a line over 2000
  characters (a compiled message catalog such as Lingui's `messages.ts`, a bundle) becomes a
  one-line note, as it already did in the diff: a search in it would have put the whole line into
  the agent's context. Its source (the `.po` catalog, the code) stays searchable; prose keeps
  its long lines.

### Fixed

- **A review is never posted twice.** Before posting, the panel looks for the same review of yours
  on GitHub (same commit, kind and text, the last 10 minutes); if it is there, it is marked as
  posted instead (in #4 one review went out twice, 11 s apart). When GitHub cannot be asked, it
  posts as before.
- **Palette:** *PR Center: Settings* opens the settings page (it used to say "Open settings" and
  open `config.json`); *PR Center: Edit config.json* does that now. From the palette the
  settings page opens (a folded panel unfolds) and an open one stays open.
- **Commands right after folding or unfolding** (*Settings*, *Search*, *My PRs*) see the panel as
  it is going to be: a second command no longer folds it again.
- **Install:** the README's manual install creates `mods/` first (without it, `cp -R` put the
  mod's files straight into `mods/`); `scripts/link.sh` is the first way described, works without
  `rsync`, and `--unlink` removes the shortcut too.
- `review_context` is retired: left in a config.json it is ignored without a warning.
- `docs/configuration.md` lists the `mine` and `later` commands; a test keeps every setting,
  command and palette entry documented.
- **An assumption is never posted as Major.** A comment on code the agent did not see is at most
  *minor* (marked ↓, the tooltip says what the agent claimed), whatever the agent wrote; a check
  that confirms it gives the severity back.
- **Unchecked assumptions are named before posting:** with one ticked, the footer says "1 ticked
  comment is an unchecked assumption", with *Check in the repository* beside it when a check
  (open, or left to you) could settle it.
- **Every agent run counts once in the cost log.** Two checks of the running jobs could overlap
  (the folder watcher and the timer) and count a finished review twice; they run one at a time
  now. A review whose answer could not be read, and a question that failed or could not be read,
  were not counted at all; they are now, when the agent ran.
- **A row no longer grows when the pointer comes:** *🕒 Later* keeps its place while hidden
  (left of +/−), and its choices have its height.
- **Windows: reviews find `sh`.** The workers and every POSIX call (`kill`, `rm`, `ls`, `ps`)
  go through one `sh`: on macOS and Linux plain `sh`, on Windows the first that runs of `sh` on
  PATH (WSL, Git Bash), the one next to `git`, and Git for Windows' usual places, by full path.
  No PATH change needed; before, `kill -0` failed there and running reviews looked dead.
- **A check without a comment no longer says "Confirmed" for good news.** "Any remaining
  references to the removed component?" found nowhere read as a confirmed problem, in the
  warning colour, because the agent had worded what no match means. Such a check now reads as
  what was found: *No other uses*, or (after a check in the repository) *Nothing breaks* /
  *Breaks*; the panel decides what a use means, also for reviews made before.
- **The checks card stays short:** only what still asks something of you shows; checks settled
  without an issue fold into one line ("7 checks settled without an issue ▸").
- **One state on the detail page:** the reason pill beside the PR's name is gone; the header and
  the recommendation box say it, the reason in words below.
- **A dot on the repo pills with PRs that need you**, whether the pills show them or not; the
  pill's tooltip says how many.
- **PRs that need you in repos the pills hide** are named where you look: "Needs you (1)" with
  "+1 in hidden repos" (a click shows all repos), never "nothing needs you" while something does;
  the header count's tooltip says so too.

- **PRs hidden by an organization's single sign-on no longer stop the whole account.** When the
  `gh` login is not authorized for an organization's SAML SSO, GitHub returns those PRs as
  FORBIDDEN and `gh` fails; the panel threw the whole answer away, so not even the other PRs of
  that account updated. Now it uses the rest, keeps the hidden ones as they were, and the status
  line names the organizations (from the PRs listed before that the answer lacks): "github.com: 20
  PRs hidden by single sign-on (SAP-cloud-infrastructure, cloudoperators): click to grant it". The
  click opens the organization's SSO page (several: the authorized apps); the tooltip has both
  steps, SSO sign-in and `gh auth refresh -h github.com` with "Authorize".

- A search that fails or times out leaves its check open instead of reading as "found nowhere"
  (which could refute a real finding).
- A search does not count the lines the PR adds itself (a label the PR puts into the catalog is
  no proof it was there), nor READMEs and changelogs unless the check asks for them; the agent is
  told to aim `paths` at the file it means (`**/de/messages.po`).
- A later verdict no longer undoes a tick you set again; only the checks decided just now change
  their comments.
- Checks see the commit the review saw (fetched by its SHA; the PR's head only when the host
  refuses).
- A double click starts one check in the repository, not two; searching no longer blocks posting
  or a new review; after a restart in the middle, *Search the PR's files* starts it again; an
  answer without a single verdict is an error to retry, not "Unclear" for every check.
- Codex gets strict schemas (every property required, the optional ones nullable), which its
  `--output-schema` needs.
- One status pill per comment (*No issue*, *Discussed by @ann*, *Unverified* or *✓ Checked*, in that
  order), the rest in its tooltip; "No issue" in both the checks card and on the comment, in
  muted colour; the German texts say *abgewählt* for unticked.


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
