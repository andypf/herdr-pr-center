// Builds the panel's view under Node for every page and state, then runs every click, key and
// hover handler it registered: what `herdr-app check` cannot (it renders the first state only).
// The stand-ins are in tests/render/stub.mjs.
import "./render/hooks.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { recorded, stubState } from "./render/stub.mjs";

stubState.home = mkdtempSync(join(tmpdir(), "prc-render-"));
globalThis.localStorage = {
  m: new Map(),
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; },
  setItem(k, v) { this.m.set(k, String(v)); },
  removeItem(k) { this.m.delete(k); },
};

const core = await import("../mods/pr-center/core.js");
const { default: PrCenter } = await import("../mods/pr-center/main.js");

const cx = {
  focus_handle: () => ({ focus() {}, blur() {}, is_focused: () => true }),
  // Background work (a poll, a review start) runs against the stubs; its failures are the
  // stubs' "command failed" answers, not the view's, so only a synchronous throw counts.
  spawn(f) { try { const p = f(cx); p?.catch?.(() => {}); } catch (e) { recorded.problems.push(`spawn: ${e.stack ?? e}`); } },
  timer: { every() {}, after() {} },
  notify() {},
  stop_propagation() {},
  prevent_default() {},
  write_to_clipboard() {},
};
const event = { keystroke: "j", modifiers: {}, button: "left", position: { x: 0, y: 0 }, click_count: 1 };

const hours = (n) => new Date(Date.now() - n * 3600000).toISOString();
const pr = (n, o = {}) => ({
  key: `acme/api#${n}`, host: "github.com", repo: "acme/api", number: n, title: `Change ${n}`, url: `https://github.com/acme/api/pull/${n}`,
  headRefOid: `oid${n}`, author: "ann", authorType: "user", updatedAt: hours(2), createdAt: hours(30), isDraft: false,
  additions: 12, deletions: 3, changedFiles: 2, baseRefName: "main", headRefName: `f${n}`, labels: [], reviewDecision: null,
  requests: [{ type: "user", name: "me", codeOwner: false, at: hours(26) }], reviews: [], ci: "SUCCESS", headCommittedAt: hours(3), comments: [],
  ...o,
});
const entry = (p, o = {}) => ({ key: p.key, pr: p, status: core.STATUS.NEW_OR_UPDATED, review: null, job: null, done: null, error: null, chat: [], firstSeenAt: Date.now() - 3600000, ...o });

const review = (o = {}) => {
  const r = core.normalizeReview({
    approvable: false, summary: "Looks fine apart from two points.", overall_comment: "Thanks!",
    inline_comments: [
      { path: "src/a.ts", line: 4, body: "Off by one.", severity: "major", basis: "diff", suggestion: "for (let i = 0; i < n; i++)" },
      { path: "src/b.ts", line: 9, body: "Is the key in the catalog?", severity: "major", basis: "assumption" },
      { path: "src/c.ts", line: 2, body: "Naming nit.", severity: "nit", basis: "diff" },
    ],
    checks: [
      { comment: 1, question: "Is the key in the catalog?", search: "delete_cluster", paths: "**/messages.po", if_found: "refuted", if_missing: "confirmed" },
      { comment: null, question: "Other uses of oldName?", search: "oldName", if_found: "unclear", if_missing: "refuted" },
    ],
  });
  return {
    ...r, oid: "oid1", dir: join(stubState.home, "jobs", "a"), checkout: join(stubState.home, "jobs", "a", "src"), boundary: "abc",
    cost: 0.12, model: "claude-opus", agent: "Claude Code", guides: { docs: 1, skills: 2 }, threads: 1,
    selected: { c0: true, c1: true, c2: false }, ...o,
  };
};

function state() {
  const asked = pr(1);
  const ready = pr(2, { title: "Ready to approve" });
  const failing = pr(3, { ci: "FAILURE" });
  const bot = pr(4, { author: "renovate", authorType: "bot", title: "Update dependency x" });
  const done = pr(5);
  const followup = pr(6, { followup: { oid: "old6", at: hours(40), state: "CHANGES_REQUESTED" } });
  const own = pr(7, { author: "me", own: true, requests: [], requested: 0, reviewers: 1, pushedAt: hours(5), mergeable: "CONFLICTING", openThreads: 2, othersAt: hours(1) });
  const snoozed = pr(8);
  const other = pr(9, { repo: "acme/web", key: "acme/web#9", url: "https://github.com/acme/web/pull/9" });
  const prs = [
    entry(asked),
    entry(ready, { status: core.STATUS.READY_CHANGES_NEEDED, review: review() }),
    entry(failing, { status: core.STATUS.READY_APPROVABLE, review: review({ approvable: true, inline_comments: [], checks: [], selected: {} }) }),
    entry(bot),
    entry(done, { status: core.STATUS.DONE, done: { action: "approved", at: Date.now() - 60000, oid: "oid5", comments: 1, folded: 0 } }),
    entry(followup, {
      status: core.STATUS.READY_CHANGES_NEEDED,
      review: review({
        followup: { since: "old6", sinceAt: hours(40), threads: 2, interdiff: "yes" },
        previous: [
          { id: "p0", path: "src/a.ts", line: 4, body: "Missing check", status: "addressed", note: "Added.", replies: [], url: "u", resolved: false, outdated: false },
          { id: "p1", path: "src/b.ts", line: 9, body: "Rename", status: "disputed", note: "Author disagrees.", replies: [{ author: "ann", body: "No." }], url: "u", resolved: false, outdated: true },
        ],
      }),
      chat: [{ role: "user", text: "Why?", at: Date.now() - 50000 }, { role: "agent", text: "Because **of** this.", at: Date.now() - 40000, cost: 0.02 }],
    }),
    entry(own, { status: core.STATUS.READY_APPROVABLE, review: review({ approvable: true }) }),
    entry(snoozed, { snooze: { until: Date.now() + 86400000, oid: "oid8", days: 1 } }),
    entry(other, { status: core.STATUS.REVIEWING, job: { dir: join(stubState.home, "jobs", "b"), startedAt: Date.now() - 30000, agent: "Claude Code" } }),
  ];
  return core.normalizeState({
    version: core.STATE_VERSION, lastPollAt: Date.now() - 20000,
    prs: Object.fromEntries(prs.map((e) => [e.key, e])),
    mine: { [own.key]: own },
    closed: { "acme/api#10": { key: "acme/api#10", host: "github.com", repo: "acme/api", number: 10, title: "Merged one", url: "u", author: "me", bot: false, merged: true, by: "bob", at: hours(1), why: "authored" } },
    costs: [{ at: Date.now() - 1000, kind: "review", cost: 0.12, key: "acme/api#2" }, { at: Date.now() - 900, kind: "check", cost: null }],
  });
}

const view = new PrCenter();
view.init({}, cx);
const h = view.hub;
h.hosts = [{ host: "github.com", ok: true, login: "me" }];
h.tools = { gh: true, sh: true, git: true };
h.agents = { claude: true, codex: false, opencode: true };
h.os = { kind: "macos", name: "macOS 15", pm: "brew", arch: "arm64" };
view.onboard = "off";

const scenes = [];
const scene = (name, setup) => scenes.push({ name, setup });
const fresh = () => { h.state = state(); h.changed(); view.page = "list"; view.query = ""; view.openKey = null; view.width = 560; };

scene("list, sections folded", () => { fresh(); });
scene("list, every section open", () => { fresh(); for (const s of ["later", "done", "closed", "mine"]) localStorage.setItem(`prc.open.${s}`, "1"); });
scene("list, loading", () => { fresh(); h.state = core.normalizeState({}); h.changed(); });
scene("list, a search with no match", () => { fresh(); view.searchOpen = true; view.query = "nothing-matches"; });
scene("list, repo pills picked", () => { fresh(); localStorage.setItem("prc.repoPick", JSON.stringify({ inc: ["github.com/acme/web"], exc: [] })); });
scene("list, Later open on a row", () => { fresh(); localStorage.removeItem("prc.repoPick"); view.snoozeMenu = "acme/api#1"; view.hoverRow = "acme/api#1"; });
scene("list, keys help", () => { fresh(); view.showKeys = true; });
scene("rail (folded panel)", () => { fresh(); view.width = 40; });
for (const key of Object.keys(state().prs)) {
  scene(`detail ${key}`, () => { fresh(); view.openDetail(key, cx); });
}
scene("detail, Later bar", () => { fresh(); view.openDetail("acme/api#1", cx); view.snoozeMenu = "acme/api#1"; });
scene("detail, checks unfolded, asking", () => {
  fresh(); view.openDetail("acme/api#2", cx); view.openChecks.add("acme/api#2");
  h.state.prs["acme/api#2"] = { ...h.state.prs["acme/api#2"], asking: { dir: "d", name: "ask-0", startedAt: Date.now(), agent: "Claude Code" } }; h.changed();
});
scene("settings", () => { fresh(); view.openSettings(cx); for (const k of core.SETTINGS_KEYS) view.openInfo.add(k); });
scene("onboarding, checking", () => { fresh(); view.onboard = "on"; h.tools = null; });
scene("onboarding, gh missing", () => { fresh(); view.onboard = "on"; h.tools = { gh: false, sh: true, git: false }; });
scene("onboarding, ready", () => { fresh(); view.onboard = "ready"; h.tools = { gh: true, sh: true, git: true }; });
scene("list, git missing card", () => { fresh(); view.onboard = "off"; h.tools = { gh: true, sh: true, git: false }; });
scene("onboarding, agent not logged in", () => { fresh(); view.onboard = "on"; h.agentLogin = { agent: h.config.agent, ok: false }; });
scene("list, agent not logged in card", () => { fresh(); view.onboard = "off"; h.agentLogin = { agent: h.config.agent, ok: false }; });

test("every page and state renders, and every handler runs without throwing", () => {
  let handlers = 0;
  const empty = [];
  // What the service logs about the stubs' failed commands is noise here.
  const log = console.log;
  console.log = () => {};
  for (const { name, setup } of scenes) {
    recorded.handlers.length = 0;
    const before = recorded.problems.length;
    setup();
    try { view.render(cx); } catch (e) { recorded.problems.push(`${name}: render threw: ${e.stack ?? e}`); continue; }
    for (const p of recorded.problems.slice(before)) recorded.problems[recorded.problems.indexOf(p)] = `${name}: ${p}`;
    // Each handler once, in the order they were registered (some navigate: that is fine).
    if (!recorded.handlers.length) empty.push(name);
    for (const { name: on, where, f } of [...recorded.handlers]) {
      handlers++;
      const arg = on === "on_hover" ? true : on === "on_size_change" ? { width: 560, height: 800 } : event;
      try { f(arg, cx); } catch (e) { recorded.problems.push(`${name}: ${on} on ${where} threw: ${e.stack ?? e}`); }
    }
    h.tools = { gh: true, sh: true, git: true };
    h.agentLogin = null;
    view.onboard = "off";
  }
  console.log = log;
  assert.deepEqual(recorded.problems, [], "no undefined children, empty when() branches or throwing handlers");
  assert.deepEqual(empty, [], "every scene has something to click");
  assert.ok(handlers > 500, `handlers ran: ${handlers}`);
});

test.after(() => rmSync(stubState.home, { recursive: true, force: true }));
