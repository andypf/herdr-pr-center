# PR Center for Herdr

A sidebar for the [Herdr](https://herdr.dev) desktop app that shows the pull requests waiting
for **your** review, has an AI agent (**Claude Code**, **Codex** or **OpenCode**) review them in
the background, and lets you approve or post its comments with a click, without leaving your
terminals.

```
┌ PR Center ② ───────────────────── ⌕ ? ⚙ » ┐
│ ⟳ updated 1m ago · 2 accounts · all repos │
│ (All 22) (elektra 16) (juno 6)            │
│ Needs you (2)                             │
│ ● fix(auth): refresh tokens before…   2d  │
│   [Post 3 comments] @ann juno#2198 ✓ +4 −1│
│ ● feat: show Neutron names            1h  │
│   [Updated since your review] @bob #1601  │
│ Up next (3)                               │
│ ⌄ When you have time (12) Review 5 updates│
│ › Done (1)                                │
│ › Closed (3)                              │
└───────────────────────────────────────────┘
```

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

Open them with ⚙. Agent and model, what the agent sees (*Diff only*, or *Diff + repository*
for a read-only checkout of the PR), a cost limit, your standing instructions, GitHub accounts,
repositories, language and text size. Everything else is in
`~/.config/herdr-app/data/pr-center/config.json`, every key in
[`docs/configuration.md`](docs/configuration.md); problems there show at the top of the
settings page.

## Cost

Reviews use your agent's API. A small PR costs a few cents. With *Diff only* each Claude Code
run stops at $2 by default (*Cost limit per review*); with *Diff + repository* there is no
limit. Lock files and generated files are left out of what the agent reads, and a second review
only sends what changed since the first.

## Privacy and trust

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

`mods/pr-center/` holds the view (`main.js`), the poller and jobs (`service.js`), the pure
logic (`core.js`), the UI text (`strings.js`) and the workers (`bin/`). How it all works and
the pitfalls are in [`RECIPE.md`](RECIPE.md), changes in [`CHANGELOG.md`](CHANGELOG.md).

## License

[MIT](LICENSE)
