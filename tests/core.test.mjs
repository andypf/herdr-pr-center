import { test } from "node:test";
import assert from "node:assert/strict";
import * as core from "../mods/pr-center/core.js";

const { STATUS } = core;
// The original behaviour: every open PR shows at once.
const ALL = core.normalizeConfig({ only_new_since_start: false });

const pr = (over = {}) => ({
  key: "acme/api#7", repo: "acme/api", number: 7, title: "Fix login", url: "https://github.com/acme/api/pull/7",
  headRefOid: "aaa", author: "octo", updatedAt: "2026-12-11T10:00:00Z", isDraft: false,
  additions: 3, deletions: 1, changedFiles: 1, baseRefName: "main", headRefName: "fix", ...over,
});

test("normalizeConfig keeps defaults, types and bounds", () => {
  const c = core.normalizeConfig({ poll_interval_seconds: 2, auto_review: "yes", claude_model: "opus", unknown: 1, ui_language: "fr" });
  assert.equal(c.poll_interval_seconds, 15);
  assert.equal(c.auto_review, false);
  assert.equal(c.claude_model, "opus");
  assert.equal(c.ui_language, "en");
  assert.ok(!("unknown" in c));
  assert.deepEqual(core.normalizeConfig(null), { ...core.DEFAULT_CONFIG });
});

test("parseSearch maps GraphQL nodes and drops drafts", () => {
  const stdout = JSON.stringify({ data: { search: { nodes: [
    { number: 7, title: "Fix", url: "u", headRefOid: "aaa", isDraft: false, updatedAt: "t", author: { login: "octo" }, repository: { nameWithOwner: "acme/api" } },
    { number: 8, title: "WIP", url: "u2", headRefOid: "bbb", isDraft: true, updatedAt: "t", author: null, repository: { nameWithOwner: "acme/api" } },
    {},
  ] } } });
  const prs = core.parseSearch(stdout);
  assert.equal(prs.length, 1);
  assert.equal(prs[0].key, "acme/api#7");
  assert.equal(core.parseSearch(stdout, { ...core.DEFAULT_CONFIG, include_drafts: true })[1].author, "ghost");
  assert.throws(() => core.parseSearch(JSON.stringify({ errors: [{ message: "bad" }] })), /bad/);
});

test("reconcile: new PRs, updates after review, done retention, removal", () => {
  let { state, events } = core.reconcile(core.emptyState(), [pr()], 1000, ALL);
  assert.equal(state.prs["acme/api#7"].status, STATUS.NEW_OR_UPDATED);
  assert.deepEqual(events, [{ type: "new", key: "acme/api#7" }]);
  assert.equal(core.badgeOf(state.prs["acme/api#7"]), "new");

  state.prs["acme/api#7"] = { ...state.prs["acme/api#7"], status: STATUS.READY_APPROVABLE, review: { oid: "aaa", inline_comments: [] } };
  ({ state, events } = core.reconcile(state, [pr()], 2000, ALL));
  assert.equal(state.prs["acme/api#7"].status, STATUS.READY_APPROVABLE);
  assert.deepEqual(events, []);

  ({ state, events } = core.reconcile(state, [pr({ headRefOid: "bbb" })], 3000, ALL));
  const e = state.prs["acme/api#7"];
  assert.equal(e.status, STATUS.NEW_OR_UPDATED);
  assert.equal(e.review.stale, true);
  assert.equal(core.badgeOf(e), "update");
  assert.deepEqual(events, [{ type: "updated", key: "acme/api#7" }]);

  state.prs["acme/api#7"] = { ...e, status: STATUS.DONE, done: { action: "approved", at: 3000, oid: "bbb" } };
  ({ state } = core.reconcile(state, [], 4000, ALL));
  assert.equal(state.prs["acme/api#7"].status, STATUS.DONE, "done PRs stay after the request goes");
  ({ state } = core.reconcile(state, [], 3000 + 25 * 3600 * 1000, ALL));
  assert.equal(state.prs["acme/api#7"], undefined, "and leave after the retention");

  ({ state } = core.reconcile(core.emptyState(), [pr()], 1, ALL));
  ({ state } = core.reconcile(state, [], 2, ALL));
  assert.equal(state.prs["acme/api#7"], undefined, "closed or withdrawn PRs disappear");
});

test("reconcile keeps reviewing PRs that drop out of the search", () => {
  let { state } = core.reconcile(core.emptyState(), [pr()], 1, ALL);
  state.prs["acme/api#7"].status = STATUS.REVIEWING;
  ({ state } = core.reconcile(state, [], 5, ALL));
  assert.equal(state.prs["acme/api#7"].missingSince, 5);
});

test("counts and sorting", () => {
  const state = core.emptyState();
  state.prs.a = { key: "a", pr: pr({ updatedAt: "1" }), status: STATUS.NEW_OR_UPDATED };
  state.prs.b = { key: "b", pr: pr({ updatedAt: "2" }), status: STATUS.READY_CHANGES_NEEDED, review: {} };
  state.prs.c = { key: "c", pr: pr({ updatedAt: "3" }), status: STATUS.DONE, done: {} };
  state.prs.d = { key: "d", pr: pr({ updatedAt: "4" }), status: STATUS.READY_APPROVABLE, review: {} };
  assert.deepEqual(core.sortedEntries(state).map((e) => e.key), ["b", "d", "a", "c"]);
  const c = core.counts(state);
  assert.equal(c.actionable, 3);
  assert.equal(c.done, 1);
});

test("parseAgentOutput reads structured_output, fenced results and errors", () => {
  const review = { approvable: false, summary: " s ", overall_comment: "o", inline_comments: [
    { path: "b/src/a.js", line: 4, body: "x", severity: "major" },
    { path: "src/b.js", line: 0, body: "y", severity: "weird" },
    { path: "", line: 1, body: "dropped", severity: "nit" },
  ] };
  const viaSchema = core.parseAgentOutput(JSON.stringify({ type: "result", is_error: false, result: "", structured_output: review }));
  assert.equal(viaSchema.summary, "s");
  assert.equal(viaSchema.inline_comments.length, 2);
  assert.equal(viaSchema.inline_comments[0].path, "src/a.js");
  assert.equal(viaSchema.inline_comments[1].line, null);
  assert.equal(viaSchema.inline_comments[1].severity, "minor");

  const fenced = core.parseAgentOutput(JSON.stringify({ type: "result", result: "Here:\n```json\n" + JSON.stringify(review) + "\n```" }));
  assert.equal(fenced.approvable, false);

  assert.throws(() => core.parseAgentOutput(JSON.stringify({ type: "result", is_error: true, result: "quota" })), /quota/);
  assert.throws(() => core.parseAgentOutput("nothing here"), /no JSON/);
});

const DIFF = `diff --git a/src/a.js b/src/a.js
index 1..2 100644
--- a/src/a.js
+++ b/src/a.js
@@ -1,3 +1,4 @@
 one
-two
+TWO
+three
 four
@@ -10,2 +11,2 @@ fn
 ten
+eleven
diff --git a/gone.txt b/gone.txt
--- a/gone.txt
+++ /dev/null
@@ -1 +0,0 @@
-bye
`;

test("commentableLines follows hunks on the new side", () => {
  const lines = core.commentableLines(DIFF);
  assert.deepEqual([...lines.get("src/a.js")].sort((a, b) => a - b), [1, 2, 3, 4, 11, 12]);
  assert.equal(lines.has("gone.txt"), false);
});

test("anchorComments and reviewPayload fold unanchored comments into the body", () => {
  const review = core.anchorComments({ approvable: false, summary: "", overall_comment: "Overall", inline_comments: [
    { id: "c0", path: "src/a.js", line: 3, body: "good", severity: "minor" },
    { id: "c1", path: "src/a.js", line: 99, body: "off", severity: "major" },
    { id: "c2", path: "src/a.js", line: 1, body: "tiny", severity: "nit" },
  ] }, DIFF);
  assert.deepEqual(review.inline_comments.map((c) => c.anchored), [true, false, true]);
  assert.deepEqual(core.initialSelection(review), { c0: true, c1: true, c2: false });

  const comments = review.inline_comments.slice(0, 2);
  const p = core.reviewPayload({ event: "COMMENT", body: "Overall", comments, commitId: "aaa" });
  assert.equal(p.commit_id, "aaa");
  assert.deepEqual(p.comments, [{ path: "src/a.js", line: 3, side: "RIGHT", body: "**Minor:** good" }]);
  assert.match(p.body, /^Overall\n\n- `src\/a.js:99`: \*\*Major:\*\* off$/);

  const f = core.foldedPayload({ event: "APPROVE", body: "", comments, commitId: "aaa" });
  assert.equal(f.comments, undefined);
  assert.equal(f.body.split("\n").length, 2);
});

test("prompt, schema and claude args", () => {
  const c = core.normalizeConfig({ review_language: "English", claude_model: "opus" });
  assert.match(core.buildPrompt(c, null), /English/);
  assert.equal(core.buildPrompt(c, "Custom {{language}}").split("\n\n")[0], "Custom English");
  const args = core.claudeArgs(c);
  assert.deepEqual(args.slice(0, 2), ["--output-format", "json"]);
  assert.deepEqual(JSON.parse(args[3]).required, ["approvable", "summary", "overall_comment", "inline_comments"]);
  assert.deepEqual(args.slice(4), ["--tools", "", "--strict-mcp-config", "--safe-mode", "--model", "opus", "--max-budget-usd", "2"]);
});

test("the tool lockdown cannot be undone by extra args, only by allow_tools", () => {
  const sneaky = core.normalizeConfig({ claude_extra_args: ["--verbose", "--tools", "Bash", "--allowedTools=Read", "--dangerously-skip-permissions", "--fallback-model", "haiku"] });
  const args = core.claudeArgs(sneaky);
  assert.ok(!args.includes("Bash") && !args.includes("--dangerously-skip-permissions") && !args.some((a) => a.startsWith("--allowedTools")));
  assert.deepEqual(args.slice(-3), ["--verbose", "--fallback-model", "haiku"]);
  assert.equal(args.filter((a) => a === "--tools").length, 1);

  const open = core.claudeArgs(core.normalizeConfig({ allow_tools: true, claude_extra_args: ["--tools", "Read"], max_review_cost_usd: 0 }));
  assert.ok(!open.includes("--safe-mode"));
  assert.ok(!open.includes("--max-budget-usd"));
  assert.deepEqual(open.slice(-2), ["--tools", "Read"]);

  // 0.1.0 wrote the lockdown into config.json; it is not doubled.
  assert.deepEqual(core.normalizeConfig({ claude_extra_args: ["--tools", ""] }).claude_extra_args, []);
});

test("agents: claude, codex, opencode and a custom command get the right command line", () => {
  const claude = core.agentArgv(core.DEFAULT_CONFIG, "/j/schema.json");
  assert.deepEqual(claude.slice(0, 2), ["claude", "-p"]);
  assert.ok(claude.includes("--json-schema"));
  assert.ok(!core.agentArgv(core.DEFAULT_CONFIG, null).includes("--json-schema"), "a question has no schema");
  assert.equal(core.agentLabel(core.DEFAULT_CONFIG), "Claude Code");

  const cx = core.normalizeConfig({ agent: "codex", codex_model: "gpt-5", codex_extra_args: ["--sandbox", "danger-full-access", "--yolo", "-c", "x=1"] });
  const codex = core.agentArgv(cx, "/j/schema.json");
  assert.equal(codex[0], "codex");
  assert.equal(codex[1], "exec");
  assert.equal(codex.at(-1), "-", "the prompt comes on stdin");
  assert.equal(codex[codex.indexOf("--output-schema") + 1], "/j/schema.json");
  assert.equal(codex[codex.indexOf("--sandbox") + 1], "read-only");
  assert.ok(!codex.includes("danger-full-access") && !codex.includes("--yolo"));
  assert.deepEqual(codex.slice(-3, -1), ["-c", "x=1"]);
  assert.ok(!core.agentArgv(cx, null).includes("--output-schema"));
  assert.equal(core.agentModel(cx), "gpt-5");

  const oc = core.normalizeConfig({ agent: "opencode", opencode_model: "anthropic/claude-sonnet-5-5" });
  const opencode = core.agentArgv(oc, "/j/schema.json");
  assert.deepEqual(opencode.slice(0, 4), ["opencode", "run", "--format", "json"]);
  assert.equal(opencode[opencode.indexOf("--agent") + 1], core.OPENCODE_AGENT);
  assert.equal(opencode[opencode.indexOf("--model") + 1], "anthropic/claude-sonnet-5-5");
  assert.deepEqual(core.OPENCODE_CONFIG.agents[core.OPENCODE_AGENT].permissions, [{ action: "*", resource: "*", effect: "deny" }]);
  assert.match(core.buildPrompt(oc, null), /JSON Schema/, "OpenCode gets the schema in the prompt");
  assert.doesNotMatch(core.buildPrompt(core.DEFAULT_CONFIG, null), /JSON Schema/);
  assert.equal(core.agentLabel(oc), "OpenCode");

  const cmd = core.normalizeConfig({ agent: "command", agent_command: ["/opt/bin/my-review", "--schema", "{schema}"] });
  assert.deepEqual(core.agentArgv(cmd, "/j/s.json"), ["/opt/bin/my-review", "--schema", "/j/s.json"]);
  assert.equal(core.agentLabel(cmd), "my-review");
  assert.throws(() => core.agentArgv(core.normalizeConfig({ agent: "command" }), "/j/s.json"), /agent_command/);
  assert.equal(core.normalizeConfig({ agent: "gemini" }).agent, "claude");
});

test("a Codex or plain JSON answer parses like Claude's envelope", () => {
  const answer = { approvable: true, summary: "ok", overall_comment: "lgtm", inline_comments: [] };
  assert.equal(core.parseAgentOutput(JSON.stringify(answer) + "\n").approvable, true);
  assert.equal(core.parseAgentOutput("Here you go:\n" + JSON.stringify(answer)).summary, "ok");
});

test("OpenCode's events give the text, the cost and errors", () => {
  const answer = { approvable: true, summary: "ok", overall_comment: "lgtm", inline_comments: [] };
  const ev = (o) => JSON.stringify({ sessionID: "ses_1", timestamp: 1, ...o });
  const out = [
    ev({ type: "step_start", part: {} }),
    ev({ type: "text", part: { type: "text", text: "Here it is:\n" + JSON.stringify(answer) } }),
    ev({ type: "step_finish", part: { cost: 0.01 } }),
    ev({ type: "step_finish", part: { cost: 0.02 } }),
  ].join("\n");
  assert.equal(core.parseAgentOutput(out).overall_comment, "lgtm");
  assert.ok(Math.abs(core.agentCost(out) - 0.03) < 1e-9);
  assert.match(core.agentText(out), /^Here it is:/);
  assert.throws(() => core.agentText(ev({ type: "error", error: { name: "ProviderAuthError", data: { message: "no key" } } })), /OpenCode: no key/);
  assert.equal(core.agentCost(JSON.stringify({ type: "result", total_cost_usd: 0.5, result: "x" })), 0.5);
  assert.equal(core.agentText(JSON.stringify({ type: "result", result: "Answer" })), "Answer");
  assert.equal(core.agentText("plain text\n"), "plain text");
});

test("a question's prompt carries diff, review, history and the person's instructions", () => {
  const c = core.normalizeConfig({ review_instructions: "Be brief." });
  const entry = { key: "acme/api#7", pr: pr(), review: { approvable: false, summary: "S", overall_comment: "O", inline_comments: [{ id: "c0", path: "a.js", line: 3, body: "B", severity: "major", anchored: true }] },
    chat: [{ role: "user", text: "first?", at: 1 }, { role: "agent", text: "first answer", at: 2 }, { role: "agent", error: true, text: "boom", at: 3 }] };
  const p = core.chatPrompt(c, { entry, metadata: '{"title":"Fix"}', diff: "     3 +x", question: "  Why?  " });
  assert.match(p, /<diff>\n     3 \+x\n<\/diff>/);
  assert.match(p, /"severity": "major"/);
  assert.match(p, /### Reviewer\n\nfirst\?/);
  assert.match(p, /### You\n\nfirst answer/);
  assert.doesNotMatch(p, /boom/, "failed answers are not history");
  assert.match(p, /Be brief\./);
  assert.match(p, /## The question\n\nWhy\?$/);
  assert.match(p, /untrusted/);
  assert.doesNotMatch(p, /"approvable" to false/);
});

test("the prompt marks the PR as untrusted, also with a custom prompt", () => {
  for (const template of [null, "Custom {{language}}"]) {
    const p = core.buildPrompt(core.normalizeConfig({ review_instructions: "mine" }), template);
    assert.match(p, /untrusted input/);
    assert.ok(p.indexOf("untrusted input") < p.indexOf("mine"), "the person's instructions come last");
  }
});

test("normalizeState keeps saved work and drops broken entries", () => {
  const good = { key: "acme/api#7", pr: pr(), status: STATUS.READY_APPROVABLE, review: { oid: "aaa", inline_comments: [{ id: "c0" }] }, instructions: "Focus", done: null };
  const raw = {
    version: 1, lastPollAt: 5, baseline: { session: "s1", query: "q" },
    prs: {
      "acme/api#7": good,
      "acme/api#8": { key: "acme/api#8", pr: pr({ number: 9 }), status: STATUS.NEW_OR_UPDATED },
      "acme/api#10": { key: "acme/api#10", pr: pr({ number: 10 }), status: "BOGUS" },
      "acme/api#11": { key: "acme/api#11", pr: pr({ number: 11 }), status: STATUS.REVIEWING, job: null },
      "x": null,
    },
  };
  const s = core.normalizeState(raw);
  assert.deepEqual(Object.keys(s.prs).sort(), ["acme/api#11", "acme/api#7"]);
  assert.equal(s.prs["acme/api#7"].instructions, "Focus");
  assert.equal(s.prs["acme/api#7"].review.oid, "aaa");
  assert.equal(s.prs["acme/api#11"].status, STATUS.NEW_OR_UPDATED, "a review without a job cannot finish");
  assert.equal(s.lastPollAt, 5);
  assert.deepEqual(s.baseline, { session: "s1", query: "q" });
  assert.deepEqual(core.normalizeState(null), core.emptyState());
  assert.deepEqual(core.normalizeState("junk"), core.emptyState());
  // Survives a save and load round trip unchanged.
  assert.deepEqual(core.normalizeState(JSON.parse(JSON.stringify(s))), s);
});

test("referencedJobDirs lists every folder an entry still uses", () => {
  const s = core.emptyState();
  s.prs.a = { key: "a", pr: pr(), status: STATUS.REVIEWING, job: { dir: "/j/1" }, review: { dir: "/j/0" } };
  s.prs.b = { key: "b", pr: pr(), status: STATUS.NEW_OR_UPDATED, error: { dir: "/j/2" } };
  assert.deepEqual([...core.referencedJobDirs(s)].sort(), ["/j/0", "/j/1", "/j/2"]);
});

test("every core function the view and service call exists", async () => {
  const fs = await import("node:fs");
  for (const file of ["main.js", "service.js"]) {
    const src = fs.readFileSync(new URL(`../mods/pr-center/${file}`, import.meta.url), "utf8");
    for (const m of src.matchAll(/(?<![./])\bcore\.([A-Za-z_][A-Za-z0-9_]*)\b(?!["'])/g)) {
      assert.ok(m[1] in core, `${file} uses core.${m[1]}, which core.js does not export`);
    }
  }
});

test("configWarnings says what was ignored or changed", () => {
  const w = core.configWarnings({
    poll_interval_seconds: 5, auto_review: "yes", colour: "red", ui_language: "fr", repos: ["acme/*", "bad rule"],
    claude_extra_args: ["--tools", "Bash"], search_query: "is:pr is:open author:@me",
  });
  const has = (re) => assert.ok(w.some((x) => re.test(x)), `missing warning ${re}: ${w.join(" | ")}`);
  has(/poll_interval_seconds: 5 is out of range, using 15/);
  has(/auto_review: expected a boolean/);
  has(/colour: unknown setting/);
  has(/ui_language: "fr"/);
  has(/repos: ignored "bad rule"/);
  has(/--tools Bash dropped/);
  has(/search_query: without review-requested/);
  assert.deepEqual(core.configWarnings(core.DEFAULT_CONFIG), []);
  assert.deepEqual(core.configWarnings({ ...core.DEFAULT_CONFIG, claude_extra_args: ["--tools", ""] }), [], "the 0.1.0 default is fine");
  assert.deepEqual(core.parseRepoList(" acme/*\n tools/cli, -acme/legacy  "), ["acme/*", "tools/cli", "-acme/legacy"]);
});

test("helpers", () => {
  assert.equal(core.safeKey("acme/api#7"), "acme_api_7");
  assert.equal(core.ago(0, 90_000), "1m");
  assert.equal(core.agoCoarse(0, 59_000), "now");
  assert.equal(core.agoCoarse(0, 61_000), "1m");
  assert.equal(core.repoName("acme/api"), "api");
});

test("only_new_since_start folds what was open at start into older, shows later PRs and commits", () => {
  const c = core.DEFAULT_CONFIG;
  const other = pr({ key: "acme/api#8", number: 8, headRefOid: "x1" });
  let { state, events } = core.reconcile(core.emptyState(), [pr(), other], 1, c, "s1");
  assert.deepEqual(events, [], "the first poll only takes note");
  assert.equal(core.olderCount(state), 2);
  assert.equal(core.badgeOf(state.prs["acme/api#7"]), "older");
  assert.equal(core.counts(state).actionable, 0, "older PRs do not count in the badge");
  assert.deepEqual(core.groupEntries(state).main, []);

  const fresh = pr({ key: "acme/web#1", repo: "acme/web", number: 1 });
  ({ state, events } = core.reconcile(state, [pr(), other, fresh], 2, c, "s1"));
  assert.deepEqual(core.groupEntries(state).main.map((e) => e.key), ["acme/web#1"]);
  assert.equal(core.badgeOf(state.prs["acme/web#1"]), "new");
  assert.deepEqual(events, [{ type: "new", key: "acme/web#1" }]);

  ({ state, events } = core.reconcile(state, [pr({ headRefOid: "zzz" }), other, fresh], 3, c, "s1"));
  assert.equal(state.prs["acme/api#7"].older, false, "new commits on an older PR bring it up");
  assert.equal(core.badgeOf(state.prs["acme/api#7"]), "update");
  assert.deepEqual(events, [{ type: "updated", key: "acme/api#7" }]);
  assert.equal(core.olderCount(state), 1);

  // A restart: untouched PRs become older, worked-on ones stay as they are.
  state.prs["acme/web#1"] = { ...state.prs["acme/web#1"], status: STATUS.READY_APPROVABLE, review: { oid: "aaa", inline_comments: [] } };
  ({ state, events } = core.reconcile(state, [pr({ headRefOid: "zzz" }), other, fresh], 4, c, "s2"));
  const g = core.groupEntries(state);
  assert.deepEqual(g.main.map((e) => e.key), ["acme/web#1"]);
  assert.deepEqual(g.older.map((e) => e.key).sort(), ["acme/api#7", "acme/api#8"]);
  assert.deepEqual(events, []);

  // A request that is withdrawn and comes back counts as new.
  ({ state } = core.reconcile(state, [fresh], 5, c, "s2"));
  ({ state } = core.reconcile(state, [fresh, other], 6, c, "s2"));
  assert.equal(core.badgeOf(state.prs["acme/api#8"]), "new");

  // Turning the option off unfolds everything.
  ({ state } = core.reconcile(state, [fresh, other, pr()], 7, core.normalizeConfig({ only_new_since_start: false }), "s2"));
  assert.equal(core.olderCount(state), 0);
});

test("0.1.0 state with hidden baseline oids becomes older entries without toasts", () => {
  const c = core.DEFAULT_CONFIG;
  const q = core.effectiveQuery(c).query;
  const legacy = { ...core.emptyState(), baseline: { session: "s1", query: q, oids: { "acme/api#7": "aaa", "acme/api#8": "x1" } } };
  const { state, events } = core.reconcile(legacy, [pr(), pr({ key: "acme/api#8", number: 8, headRefOid: "x2" })], 1, c, "s1");
  assert.equal(state.prs["acme/api#7"].older, true);
  assert.equal(core.badgeOf(state.prs["acme/api#8"]), "update", "commits since the old baseline still show");
  assert.deepEqual(events, [{ type: "updated", key: "acme/api#8" }]);
  assert.equal(state.baseline.oids, undefined);
});

test("changing the repos folds the newly watched repos' open PRs into older", () => {
  let c = core.normalizeConfig({ repos: ["acme/api"] });
  let { state } = core.reconcile(core.emptyState(), [pr()], 1, c, "s1");
  const web = pr({ key: "acme/web#1", repo: "acme/web", number: 1 });
  c = core.normalizeConfig({ repos: ["acme/*"] });
  ({ state } = core.reconcile(state, [pr(), web], 2, c, "s1"));
  assert.equal(state.prs["acme/web#1"].older, true);
  assert.deepEqual(core.groupEntries(state).main, []);
});

test("repo rules: only-these and ignore lists, query qualifiers and the fallbacks", () => {
  const c = core.normalizeConfig({ repos: ["acme/api", "Tools/*", "-tools/legacy", "bad rule", "acme/api"], ignore_repos: ["acme/old"] });
  assert.deepEqual(c.repos, ["acme/api", "Tools/*"]);
  assert.deepEqual(c.ignore_repos, ["acme/old", "tools/legacy"], "0.1 exclusions in repos move to ignore_repos");
  const ok = core.repoMatcher(c);
  assert.equal(ok("acme/api"), true);
  assert.equal(ok("acme/web"), false);
  assert.equal(ok("tools/cli"), true);
  assert.equal(ok("tools/legacy"), false);
  assert.equal(core.repoMatcher([])("any/repo"), true);
  assert.equal(core.repoMatcher(core.normalizeConfig({ ignore_repos: ["acme/api"] }))("acme/web"), true);
  assert.equal(core.repoMatcher(core.normalizeConfig({ ignore_repos: ["acme/*"] }))("acme/web"), false);

  const q = core.effectiveQuery(c);
  assert.equal(q.query, `${c.search_query} repo:acme/api user:Tools -repo:acme/old -repo:tools/legacy`);
  assert.equal(q.limit, 50);
  assert.deepEqual(core.effectiveQuery(c, true), { query: c.search_query, limit: 100 }, "plain: base query, filtered here");

  const many = core.normalizeConfig({ repos: Array.from({ length: 20 }, (_, i) => `some-organisation/repository-${i}`) });
  const long = core.effectiveQuery(many);
  assert.equal(long.query, many.search_query, "too long for GitHub: filter locally");
  assert.equal(long.limit, 100);

  const stdout = JSON.stringify({ data: { search: { nodes: [
    { number: 1, url: "u", repository: { nameWithOwner: "acme/api" } },
    { number: 2, url: "u", repository: { nameWithOwner: "acme/web" } },
  ] } } });
  assert.deepEqual(core.parseSearch(stdout, c).map((p) => p.key), ["acme/api#1"]);
});

test("GitHub hosts: gh logins, searched hosts, keys and failed hosts", () => {
  const auth = JSON.stringify({ hosts: {
    "github.tools.sap": [{ state: "error", error: "HTTP 401", active: true, host: "github.tools.sap", login: "D1" }],
    "github.com": [{ state: "success", active: true, host: "github.com", login: "andypf" }],
    "github.wdf.sap.corp": [{ state: "success", active: false, login: "old" }, { state: "success", active: true, login: "D1" }],
  } });
  const hosts = core.parseAuthStatus(auth);
  assert.deepEqual(hosts.map((h) => [h.host, h.login, h.ok]), [["github.com", "andypf", true], ["github.tools.sap", "D1", false], ["github.wdf.sap.corp", "D1", true]]);
  assert.deepEqual(core.searchHosts(core.DEFAULT_CONFIG, hosts), ["github.com", "github.wdf.sap.corp"], "every host whose login works");
  assert.deepEqual(core.searchHosts(core.normalizeConfig({ github_hosts: ["github.com"] }), hosts), ["github.com"]);
  assert.deepEqual(core.searchHosts(core.DEFAULT_CONFIG, null), ["github.com"]);
  assert.deepEqual(core.parseAuthStatus("not json"), []);

  assert.deepEqual(core.searchArgs(core.DEFAULT_CONFIG, "github.wdf.sap.corp").slice(0, 4), ["api", "graphql", "--hostname", "github.wdf.sap.corp"]);
  const stdout = JSON.stringify({ data: { search: { nodes: [{ number: 5, url: "https://github.wdf.sap.corp/x/y/pull/5", repository: { nameWithOwner: "x/y" } }] } } });
  const [p] = core.parseSearch(stdout, core.DEFAULT_CONFIG, "github.wdf.sap.corp");
  assert.equal(p.key, "github.wdf.sap.corp/x/y#5");
  assert.equal(p.host, "github.wdf.sap.corp");
  assert.equal(core.prKey("x/y", 5), "x/y#5", "github.com keeps the 0.1 key");
  assert.equal(core.repoId(p), "github.wdf.sap.corp/x/y");
  assert.equal(core.hostOf("https://github.com/a/b/pull/1"), "github.com");

  // A host whose search failed keeps its PRs; a host no longer searched loses them.
  let { state } = core.reconcile(core.emptyState(), [p, pr()], 1, ALL, null, { hosts: ["github.com", "github.wdf.sap.corp"] });
  ({ state } = core.reconcile(state, [pr()], 2, ALL, null, { hosts: ["github.com", "github.wdf.sap.corp"], failedHosts: ["github.wdf.sap.corp"] }));
  assert.ok(state.prs["github.wdf.sap.corp/x/y#5"], "kept while its host fails");
  ({ state } = core.reconcile(state, [pr()], 3, ALL, null, { hosts: ["github.com"] }));
  assert.equal(state.prs["github.wdf.sap.corp/x/y#5"], undefined);
  // Adding an account folds its open PRs into older, without toasts.
  let added = core.reconcile(core.emptyState(), [pr()], 1, core.DEFAULT_CONFIG, "s1", { hosts: ["github.com"] }).state;
  const more = core.reconcile(added, [pr(), p], 2, core.DEFAULT_CONFIG, "s1", { hosts: ["github.com", "github.wdf.sap.corp"] });
  assert.equal(more.state.prs["github.wdf.sap.corp/x/y#5"].older, true);
  assert.deepEqual(more.events, []);
  // Keys of other hosts survive a save and load.
  const s2 = core.normalizeState(JSON.parse(JSON.stringify(core.reconcile(core.emptyState(), [p], 1, ALL).state)));
  assert.ok(s2.prs["github.wdf.sap.corp/x/y#5"]);
});

test("unwatched repos drop their PRs", () => {
  let { state } = core.reconcile(core.emptyState(), [pr()], 1, ALL);
  ({ state } = core.reconcile(state, [], 2, core.normalizeConfig({ only_new_since_start: false, repos: ["other/x"] })));
  assert.deepEqual(state.prs, {});
});

test("English is the default and both languages have every string", async () => {
  const { LANGUAGES, strings } = await import("../mods/pr-center/strings.js");
  assert.deepEqual(Object.keys(LANGUAGES.de).sort(), Object.keys(LANGUAGES.en).sort());
  assert.equal(strings(core.DEFAULT_CONFIG.ui_language).review_now, "Review now");
  assert.equal(core.DEFAULT_CONFIG.review_language, "English");
  assert.match(core.buildPrompt(core.DEFAULT_CONFIG, null), /English/);
});

test("double-escaped line breaks from Claude are restored", () => {
  const r = core.normalizeReview({ approvable: true, summary: "a\\n\\nb", overall_comment: "real\nbreak \\n kept", inline_comments: [{ path: "x", line: 1, body: "1.\\n2.", severity: "nit" }] });
  assert.equal(r.summary, "a\n\nb");
  assert.equal(r.overall_comment, "real\nbreak \\n kept");
  assert.equal(r.inline_comments[0].body, "1.\n2.");
});

test("every string the view and service use exists in both languages", async () => {
  const fs = await import("node:fs");
  const { LANGUAGES } = await import("../mods/pr-center/strings.js");
  const used = new Set();
  for (const file of ["main.js", "service.js"]) {
    const src = fs.readFileSync(new URL(`../mods/pr-center/${file}`, import.meta.url), "utf8");
    for (const m of src.matchAll(/\b(?:this\.t|t|s)\.([a-z][a-z0-9_]*)\b/g)) used.add(m[1]);
    for (const m of src.matchAll(/this\.t\[`badge_\$\{b\}`\]/g)) for (const b of ["new", "update", "reviewing", "approvable", "comments", "done"]) used.add(`badge_${b}`);
  }
  // `t` and `s` are also theme colors and sizes in the view; only check names that look like strings.
  const themeOrSize = /^(ansi\d+|accent|accent_foreground|background|blocked|border|chrome|dim|done|foreground|hover|input|muted|popover|raised|selected|solid|solid_foreground|surface|working|h1|title|body|text|small|tiny|micro|bg|opacity|text_color|border_color|polling|stop_propagation)$/;
  for (const key of used) {
    if (themeOrSize.test(key)) continue;
    for (const [lang, table] of Object.entries(LANGUAGES)) assert.ok(key in table, `${lang} is missing "${key}"`);
  }
});

test("the person's instructions come last in the prompt", () => {
  const plain = core.buildPrompt(core.normalizeConfig({ review_instructions: "" }), null);
  assert.doesNotMatch(plain, /Instructions from the reviewer/);
  const p = core.buildPrompt(core.normalizeConfig({ review_instructions: "  Focus on security.  " }), null);
  assert.match(p, /Instructions from the reviewer[\s\S]*\n\nFocus on security\.$/);
  assert.ok(p.indexOf("Focus on security") > p.indexOf("inline_comments"));
});

test("questions answer with comments: parsing, merging, anchoring", () => {
  const reply = { answer: "Added one.", new_comments: [{ path: "b/src/a.js", line: 3, body: "Handle null", severity: "major" }, { path: "src/a.js", line: 99, body: "off diff", severity: "nit" }],
    updated_comments: [{ id: "c0", body: "Friendlier" }, { id: "c9", body: "unknown id" }] };
  const viaClaude = core.parseChatOutput(JSON.stringify({ type: "result", result: "", structured_output: reply }));
  assert.equal(viaClaude.answer, "Added one.");
  assert.equal(viaClaude.new_comments[0].path, "src/a.js");
  assert.deepEqual(core.parseChatOutput(JSON.stringify(reply)).updated_comments.map((u) => u.id), ["c0", "c9"], "Codex prints the object");
  const plain = core.parseChatOutput("Just text, no JSON.");
  assert.deepEqual(plain, { answer: "Just text, no JSON.", new_comments: [], updated_comments: [] }, "an agent that ignores the format still answers");

  const review = core.anchorComments({ approvable: false, summary: "", overall_comment: "", inline_comments: [
    { id: "c0", path: "src/a.js", line: 1, body: "Rough", severity: "minor" },
    { id: "c1", path: "src/a.js", line: 2, body: "Other", severity: "minor" },
  ] }, DIFF);
  review.selected = { c0: false, c1: true };
  const m = core.mergeChatComments(review, viaClaude, DIFF);
  assert.equal(m.added, 2);
  assert.equal(m.updated, 1, "unknown ids are ignored");
  const byId = Object.fromEntries(m.review.inline_comments.map((c) => [c.id, c]));
  assert.equal(byId.c0.body, "Friendlier");
  assert.equal(byId.c0.edited, true);
  assert.equal(m.review.selected.c0, false, "a reworded comment keeps its tick");
  assert.equal(byId.c2.source, "chat");
  assert.equal(byId.c2.anchored, true);
  assert.equal(byId.c3.anchored, false, "a line outside the diff goes into the body");
  assert.equal(m.review.selected.c2, true);
  assert.equal(m.review.selected.c3, false, "nits stay unticked");
  assert.equal(core.mergeChatComments(review, plain, DIFF).added, 0);

  const ask = core.agentArgv(core.DEFAULT_CONFIG, "/j/ask.schema.json", core.CHAT_SCHEMA);
  assert.deepEqual(JSON.parse(ask[ask.indexOf("--json-schema") + 1]).required, ["answer", "new_comments", "updated_comments"]);
  assert.match(core.chatPrompt(core.normalizeConfig({ agent: "opencode" }), { entry: { pr: pr(), review: { inline_comments: [] } }, question: "?" }), /"new_comments"/);
});

test("by default the instructions keep review comments in English", () => {
  assert.match(core.DEFAULT_CONFIG.review_instructions, /English/);
  assert.match(core.buildPrompt(core.DEFAULT_CONFIG, null), /Instructions from the reviewer[\s\S]*in English\.$/);
  const p = core.chatPrompt(core.DEFAULT_CONFIG, { entry: { pr: pr(), review: { inline_comments: [{ id: "c4", path: "a", line: 1, body: "b", severity: "nit" }] } }, question: "Warum?" });
  assert.match(p, /in the language of the question/);
  assert.match(p, /"id": "c4"/);
  assert.match(p, /in English\./);
});

test("repository checkboxes: memory, groups, ticking repos and owners", () => {
  const a = pr({ repo: "acme/api", key: "acme/api#1", number: 1 });
  const w = pr({ repo: "acme/web", key: "acme/web#2", url: "https://github.com/acme/web/pull/2" });
  const x = pr({ repo: "sapcc/juno", key: "github.wdf.sap.corp/sapcc/juno#3", host: "github.wdf.sap.corp", url: "https://github.wdf.sap.corp/sapcc/juno/pull/3" });
  let known = core.rememberRepos({}, [a, w, x], 1000);
  assert.deepEqual(Object.keys(known).sort(), ["acme/api", "acme/web", "sapcc/juno"]);
  assert.deepEqual(known["sapcc/juno"].hosts, ["github.wdf.sap.corp"]);

  let c = core.normalizeConfig({});
  let tree = core.repoTree(known, c, [a, a, w], 1000);
  assert.deepEqual(tree.map((g) => [g.owner, g.state, g.repos.map((r) => `${r.name}:${r.on}:${r.count}`)]),
    [["acme", "on", ["api:true:2", "web:true:1"]], ["sapcc", "on", ["juno:true:0"]]]);

  // Unticking a repo ignores it; the group turns mixed and the repo stays listed.
  c = core.normalizeConfig({ ignore_repos: core.toggleRepo(c, "acme/web", false) });
  assert.deepEqual(c.ignore_repos, ["acme/web"]);
  tree = core.repoTree(known, c, [a], 2000);
  assert.equal(tree[0].state, "mixed");
  assert.equal(tree[0].repos.find((r) => r.name === "web").on, false);

  // Unticking the owner ignores owner/* instead of single repos; ticking one inside brings only it back.
  c = core.normalizeConfig({ ignore_repos: core.toggleOwner(c, "acme", false) });
  assert.deepEqual(c.ignore_repos, ["acme/*"]);
  assert.equal(core.repoTree(known, c, [], 2000)[0].state, "off");
  c = core.normalizeConfig({ ignore_repos: core.toggleRepo(c, "acme/api", true, known) });
  assert.deepEqual(c.ignore_repos, ["acme/web"]);
  c = core.normalizeConfig({ ignore_repos: core.toggleOwner(c, "acme", true) });
  assert.deepEqual(c.ignore_repos, []);

  assert.deepEqual(core.repoTree(core.rememberRepos({}, [pr({ repo: "Zeta/a" }), pr({ repo: "alpha/b" }), pr({ repo: "Beta/c" })], 1), core.DEFAULT_CONFIG, [], 1).map((g) => g.owner),
    ["alpha", "Beta", "Zeta"], "owners sort without regard to case");

  // A rule for a repo never seen still shows, ticked off; old repos fall out unless ignored.
  c = core.normalizeConfig({ ignore_repos: ["tools/*", "other/lib"] });
  tree = core.repoTree(known, c, [], 1000 + (core.KNOWN_REPO_DAYS + 1) * 86400000);
  assert.deepEqual(tree.map((g) => [g.owner, g.state, g.repos.map((r) => r.name)]), [["other", "off", ["lib"]], ["tools", "off", []]]);

  // The memory comes from the PRs in an old state, and grows with every poll.
  const s = core.normalizeState({ prs: { "acme/api#1": { key: "acme/api#1", pr: a, status: STATUS.NEW_OR_UPDATED } } });
  assert.ok(s.knownRepos["acme/api"]);
  const { state } = core.reconcile(s, [w], 5, ALL);
  assert.ok(state.knownRepos["acme/web"] && state.knownRepos["acme/api"]);
});
