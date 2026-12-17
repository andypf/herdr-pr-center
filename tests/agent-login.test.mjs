import test from "node:test";
import assert from "node:assert/strict";
import * as core from "../mods/pr-center/core.js";

test("agent login: only a clear 'not logged in' counts, anything else is unknown", () => {
  const r = (code, stdout, stderr = "") => ({ code, stdout, stderr });
  // Claude Code 2.1: `claude auth status --json` (as it prints, also with exit 1 when logged out).
  assert.equal(core.agentLoggedIn("claude", r(0, '{"loggedIn": true, "authMethod": "oauth_token"}')), true);
  assert.equal(core.agentLoggedIn("claude", r(1, '{"loggedIn": false}')), false);
  assert.equal(core.agentLoggedIn("claude", r(1, "", "unknown command auth")), null, "an older Claude Code without the command");
  // Codex: "Not logged in" with exit 1; logged in, exit 0.
  assert.equal(core.agentLoggedIn("codex", r(1, "Not logged in\n")), false);
  assert.equal(core.agentLoggedIn("codex", r(0, "Logged in using ChatGPT\n")), true);
  assert.equal(core.agentLoggedIn("codex", r(2, "", "error: unrecognized subcommand")), null);
  // OpenCode 2.4: the stored credentials.
  assert.equal(core.agentLoggedIn("opencode", r(0, '[{"id":"sap-ai-core","connections":[{"type":"credential"}]}]')), true);
  assert.equal(core.agentLoggedIn("opencode", r(0, "[]")), false);
  assert.equal(core.agentLoggedIn("opencode", r(0, "plain text")), null);
  assert.equal(core.agentLoggedIn("command", r(0, "")), null);
  assert.equal(core.agentLoggedIn("claude", null), null, "timed out");
  for (const a of ["claude", "codex", "opencode"]) assert.ok(core.AGENT_LOGIN[a].status.length && core.AGENT_LOGIN[a].login.length);
});
