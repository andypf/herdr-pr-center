import test from "node:test";
import assert from "node:assert/strict";
import * as core from "../mods/pr-center/core.js";

test("a review already on GitHub is not posted again", () => {
  const now = Date.parse("2026-12-17T12:00:00Z");
  const mine = { user: { login: "AndyPF" }, commit_id: "abc", state: "COMMENTED", body: "Thanks!\r\n\r\n- a.ts: x", submitted_at: "2026-12-17T11:59:49Z" };
  const args = { me: "andypf", oid: "abc", event: "COMMENT", bodies: ["Thanks!\n\n- a.ts: x"], now };
  assert.equal(core.findPosted([mine], args), mine, "same commit, kind and text, 11 s ago (as in PR #4)");
  assert.equal(core.findPosted([mine], { ...args, oid: "def" }), null, "another commit");
  assert.equal(core.findPosted([mine], { ...args, event: "APPROVE" }), null, "another kind");
  assert.equal(core.findPosted([mine], { ...args, bodies: ["Other text"] }), null, "another text");
  assert.equal(core.findPosted([{ ...mine, user: { login: "bob" } }], args), null, "someone else's");
  assert.equal(core.findPosted([{ ...mine, submitted_at: "2026-12-17T11:40:00Z" }], args), null, "older than 10 minutes: a deliberate repost");
  assert.equal(core.findPosted([mine], { ...args, bodies: ["x", "Thanks!\n\n- a.ts: x"] }), mine, "the folded body counts too");
  const pending = { user: { login: "andypf" }, commit_id: "abc", state: "PENDING", body: "Draft", submitted_at: null };
  assert.equal(core.findPosted([pending], { ...args, event: null, bodies: ["Draft"] }), pending, "a pending review has no time");
  assert.equal(core.findPosted(null, args), null);
  assert.equal(core.findPosted([mine], { ...args, me: null }), null, "without knowing who you are: post");
});
