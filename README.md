# PR Center for Herdr

A sidebar for the [Herdr](https://herdr.dev) desktop app that shows the pull requests waiting
for **your** review, has an AI agent (**Claude Code**, **Codex** or **OpenCode**) review them in
the background, and lets you approve or post its comments with a click, without leaving your
terminals.

<p align="center">
  <img src="preview.png" alt="The list: what needs you first, then up next" width="420">
  &nbsp;
  <img src="docs/detail.png" alt="A PR's page: the agent's review, ready to post" width="420">
</p>

<p align="center"><sub>Example data.</sub></p>

## What it does

- **Sorts by what needs you**, not by date: *Needs you*, *Up next*, *When you have time*, then
  *Done* and *Closed*. Every row says why it is there; hover for the full reason.
- **Reviews in the background.** The agent writes a summary, a recommendation and inline
  comments (with one-click GitHub suggestions). Tick, edit, then *Approve* or *Post*.
- **Ask about a review.** Questions get answers in the panel; the agent can add or reword
  comments. Nothing is posted without your click.
- **Notices when the author answers you.** GitHub stops asking you once you have reviewed; the
  panel brings the PR back when new commits land, and the second review checks your earlier
  comments against the changes, not the whole PR again.
- **Tells you when PRs you were part of are merged or closed.**
- **Every GitHub account** `gh` is logged into, GitHub Enterprise included.
- **Looks like Herdr**: all colors come from your theme, light or dark.

## Requirements

- Herdr desktop app 0.1.21 or newer (macOS or Linux)
- [GitHub CLI](https://cli.github.com), logged in: `gh auth login` (and `gh auth login -h
  <host>` for GitHub Enterprise)
- One review agent: [Claude Code](https://claude.com/claude-code) (default),
  [Codex](https://developers.openai.com/codex) or [OpenCode](https://opencode.ai)

## Install

Paste this into the agent you use in Herdr:

```text
Read ~/.config/herdr-app/AGENTS.md, then add this mod: https://github.com/andypf/herdr-pr-center
```

Or by hand:

```sh
git clone https://github.com/andypf/herdr-pr-center
cp -R herdr-pr-center/mods/pr-center ~/.config/herdr-app/mods/
```

and merge [`keys.json`](keys.json) into `~/.config/herdr-app/keys.json` (Linux: `ctrl-shift-g`).
Herdr docks the panel on the right.

## Use

| | |
|---|---|
| `cmd-shift-g` | Collapse to a slim rail of counters, or expand |
| Click a PR, or `j` `k` `Enter` | Open it; `Esc` goes back |
| `/` | Search title, repo, author, branch and labels |
| Repo pills | Click: show that repo (several at once) · ⌥-click or right-click: hide it |
| *Review now* | Start a review; the footer shows its progress, *Stop review* ends it |
| *Approve* / *Post 3 comments* | Post to GitHub (click twice to confirm) |
| `?` | All keys |

Single keys only move around: a review or a post always needs a button, so typing into the
wrong window cannot cost money or post anything.

## Settings

Open them with ⚙, in the order of what you want done:

- **Review:** agent and model, your instructions, the repository's guides.
- **Automation:** review new PRs automatically, whether checks outside the diff ask you first,
  how many reviews run at once.
- **Costs:** what the last 7 days cost (reviews, checks, questions), the limit per review and per
  check, the model for checks.
- **Notifications:** toasts on or off.
- **Panel:** language, text size. **Pull requests:** accounts, company hosts, repositories.
- **Advanced:** what `config.json` changes beyond this page, with a link to it.

Each setting's ⓘ has the details and its `config.json` key. Every key is in
[`docs/configuration.md`](docs/configuration.md); problems in the file show at the top of the
page.

**Drafts** are one click away in the list: the *Drafts* switch at the end of the status line
("updated …") says how many the search found and shows or hides them. **Your own PRs** wait under *My PRs* (folded, at the end): conflict, red CI, changes asked or
new comments first, then approved, waiting, drafts. Open one to have the agent **pre-review** it
before you ask others (its comments post as a comment review; approving is up to them). **Put a PR off** that needs you or is
next: *🕒 Later* on its row (under the pointer, or the keyboard's) or the clock in the detail page's
header, then *1 day · 2 days · 1 week* (or `z` for a day). It
waits under *When you have time*, out of the counts, until then, or until new commits come;
*Show again* brings it back sooner.

## Cost

Reviews use your agent's API. A small PR costs a few cents. Every review reads the **diff only**
and stops at $2 by default (*Cost limit per review*). Lock files and generated files are left out
of what the agent reads, and a second review only sends what changed since the first. A check in
the repository (below) runs only when you allow it, with Sonnet and at most $0.50.

## False positives

A review goes wrong mostly where it talks about code it has not seen: a translation "missing"
from the catalog that is there already, a caller that does not exist. So a review never claims
such a thing: it reads the diff only, writes the point as a question, and hands it over as a
**check** with a text to search for. Each renamed or removed export, UI text, key or route gets a
check for its other uses too.

1. **For free:** the panel checks the PR's files out and runs the searches. "Delete cluster" in
   `messages.po`? The comment shows **No issue** and is unticked, no model asked. Lines the PR
   adds itself do not count.
2. **Only if you want:** what a search cannot settle ("does `List.tsx` still call it the old
   way?") waits under *Checks outside the diff*: **Check in the repository · at most $0.50** (an
   agent with Sonnet reads only what those checks need) or **I'll check it myself**. With
   *Checks outside the diff: Always* it starts by itself.

Every suggested comment says what it rests on: **✓ Checked**, **Unverified** (not ticked) or
**No issue** (not ticked; tick it again if you disagree).

Every review also follows the **repository's own guides and skills** (`AGENTS.md`, `CLAUDE.md`,
Copilot's instructions, `REVIEW.md`, `CONTRIBUTING.md`, `SKILL.md` folders), taken from the repository's
**default branch**, so a PR cannot rewrite the rules it is reviewed by. A review sees the guides in
full and the skills by name and description; a check in the repository reads a skill in full
where it applies. Nothing in them is run.

Every review also knows the PR's **open review threads** (unresolved, on current code, by
colleagues or Copilot's reviewer) and does not raise their points again. A suggested comment on a
line an open thread is about anyway shows **Discussed by @ann** (a click opens the thread) and is
not ticked.

**How a review runs**, step by step (what is loaded, when a model runs, with which tools, what
it costs): [`docs/how-reviews-work.md`](docs/how-reviews-work.md).

## Privacy and trust

- A check in the repository reads the PR's files. Claude Code and OpenCode can read only that
  checkout and the guides; **Codex cannot be confined to it** (its read-only sandbox still reads
  any file), so prefer Claude Code for checks, and for PRs you do not trust.

- The PR's diff and description (for a second review also your earlier comments) go to your
  agent's model provider. On GitHub Enterprise hosts the first review asks before anything is
  sent.
- The agent gets no tools: Claude Code and OpenCode may at most read the PR's own checkout.
  Codex's read-only sandbox can still read any file, so prefer Claude Code for PRs you don't
  trust.
- PR content is marked as untrusted in the prompt, and nothing reaches GitHub without your
  double click.
- Everything stays in `~/.config/herdr-app/data/pr-center/`.

## Development

```sh
scripts/link.sh --watch        # install into Herdr and hot-reload on every change
node --test tests/*.test.mjs   # unit tests
sh tests/worker-smoke.sh       # workers against a fake gh and agent
```

The review's whole flow is in [`docs/how-reviews-work.md`](docs/how-reviews-work.md).
`mods/pr-center/` holds the view (`main.js`), the poller and jobs (`service.js`), the pure
logic (`core.js`), the UI text (`strings.js`) and the workers (`bin/`). How it all works and
the pitfalls are in [`RECIPE.md`](RECIPE.md), changes in [`CHANGELOG.md`](CHANGELOG.md).

## License

[MIT](LICENSE)
