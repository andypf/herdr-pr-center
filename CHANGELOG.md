# Changelog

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
