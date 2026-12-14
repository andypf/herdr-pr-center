# Changelog

## 0.2.0

### New

- **Choose the review agent.** `agent`: Claude Code (default), Codex (`codex exec` with an
  output schema in its read-only sandbox), or any command that reads the prompt on stdin and
  prints the JSON answer (`agent_command`).
- **Discuss a review.** "Discuss with Claude Code" (key `d`) opens the agent in a new Herdr tab,
  in the review's folder, with the review as its first message.
- **Settings in the panel.** Agent, cost limit, repositories to watch, poll interval, parallel
  auto reviews, drafts, nits, severity prefix, notifications and Dock badge; problems in
  config.json show in the status line and on the settings page.
- **Cost limit.** `max_review_cost_usd` (2 by default) caps every Claude review.

### Fixed

- state.json loads again: reviews, done PRs, per-PR instructions and running reviews were lost
  on every restart and hot reload.
- The reviewer's lockdown can no longer be undone by `claude_extra_args`: no tools, no MCP
  servers, none of your hooks or CLAUDE.md, unless `allow_tools` is set.
- PR content is marked as untrusted input in the prompt, also after a custom prompt.
- The worker runs in a herdr-core terminal (`hc run`) and is stopped with `hc kill`.
- Job folders nothing refers to are cleaned up.
- One timer per panel copy instead of two; "updated … ago" no longer stands still.

## 0.1.0

- First release: review requests in a sidebar, Claude Code reviews in the background, approve or
  post the suggested comments, collapsed counter rail.
