// Example data for the demo (scripts/demo.sh): what the fake gh answers, and the panel's
// state and config. Times are relative to now, so the list reads the same on any day.
//   node scripts/demo/make.mjs <herdr-app home>
import fs from "node:fs";
import * as core from "../../mods/pr-center/core.js";

const D = process.argv[2];
if (!D) { console.error("usage: make.mjs <herdr-app home>"); process.exit(2); }
const now = Date.now(), iso = (h) => new Date(now - h * 3600000).toISOString();
const me = "you";
function sha(n) { let h = 2166136261 ^ n, out = ""; while (out.length < 40) { h = Math.imul(h ^ (h >>> 13), 16777619) >>> 0; out += h.toString(16).padStart(8, "0"); } return out.slice(0, 40); }

// A search node as GitHub's GraphQL search returns it (the rich query, plus what My PRs asks).
const pr = (repo, number, title, author, o = {}) => ({
  number, title, url: `https://github.com/${repo}/pull/${number}`, headRefOid: o.oid ?? sha(number), isDraft: Boolean(o.draft),
  updatedAt: iso(o.updated ?? 1), createdAt: iso(o.age ?? 30), additions: o.add ?? 40, deletions: o.del ?? 8, changedFiles: o.files ?? 3,
  baseRefName: "main", headRefName: o.branch ?? "feature", reviewDecision: o.decision ?? "REVIEW_REQUIRED", mergeable: o.mergeable ?? "MERGEABLE",
  author: { __typename: o.bot ? "Bot" : "User", login: author }, repository: { nameWithOwner: repo },
  labels: { nodes: (o.labels ?? []).map((name) => ({ name })) },
  reviewRequests: { nodes: o.req ?? [] }, latestReviews: { nodes: o.reviews ?? [] },
  commits: { nodes: [{ commit: { committedDate: o.pushed ?? iso(5), statusCheckRollup: { state: o.ci ?? "SUCCESS" } } }] },
  comments: { nodes: o.comments ?? [] },
  timelineItems: { nodes: o.asked ? [{ createdAt: iso(o.asked), requestedReviewer: o.req[0].requestedReviewer }] : [] },
  reviewThreads: { nodes: o.threads ?? [] },
});
const user = (login) => ({ __typename: "User", login }), team = (slug) => ({ __typename: "Team", slug });
const asked = (who, codeOwner = false) => [{ asCodeOwner: codeOwner, requestedReviewer: who }];
const search = (nodes) => JSON.stringify({ data: { search: { nodes } } });

const requested = [
  pr("acme/api", 412, "fix(auth): refresh tokens before they expire", "ann", { req: asked(user(me)), asked: 50, add: 120, del: 34, files: 4 }),
  pr("acme/web", 1608, "feat(ui): show the parent context in the page header", "tilman", { req: asked(team("web-core"), true), asked: 0.7, add: 327, del: 59 }),
  pr("acme/api", 418, "fix(cache): invalidate entries on schema change", "carla", { req: asked(team("platform")), asked: 3, add: 39, del: 9 }),
  pr("acme/web", 2280, "chore(deps): update dependency rack to v3.2.9 [security]", "renovate", { bot: true, labels: ["security"], req: asked(team("web-core")), asked: 240, add: 1, del: 1 }),
  pr("acme/web", 2232, "chore(deps): pin dependencies", "renovate", { bot: true, req: asked(team("web-core")), asked: 1000, add: 228, del: 361 }),
  pr("acme/infra", 91, "chore(deps): update github actions (minor)", "renovate", { bot: true, req: asked(team("platform")), asked: 500, add: 6, del: 6 }),
  pr("acme/infra", 88, "docs: describe the staging rollout", "dmitri", { req: asked(team("platform")), asked: 26,
    reviews: [{ state: "COMMENTED", submittedAt: iso(20), author: user("carla"), commit: { oid: "x" } }] }),
  pr("acme/web", 1615, "wip: keyboard shortcuts for the tree view", "hana", { draft: true, req: asked(team("web-core")), asked: 4 }),
];
const reviewed = [
  pr("acme/web", 1601, "feat(dashboard): show team names and add a password reveal", "bob", { pushed: iso(1), add: 3076, del: 229,
    reviews: [{ state: "COMMENTED", submittedAt: iso(26), author: user(me), commit: { oid: "old1601" } }] }),
];
// Your own PRs: red CI (your turn), approved, waiting for a review.
const mine = [
  pr("acme/web", 1612, "feat(search): match repository names fuzzily", me, { ci: "FAILURE", pushed: iso(6), updated: 2, add: 210, del: 18, req: asked(user("tilman")) }),
  pr("acme/api", 420, "fix(api): return 404 for unknown tokens", me, { decision: "APPROVED", pushed: iso(20), updated: 3, add: 24, del: 6,
    reviews: [{ state: "APPROVED", submittedAt: iso(3), author: user("ann"), commit: { oid: sha(420) } }] }),
  pr("acme/infra", 93, "chore: move the base image to bookworm", me, { pushed: iso(30), updated: 30, add: 9, del: 9, req: asked(team("platform")) }),
];

const closed = { data: {
  authored: { nodes: [{ number: 1595, title: "feat(nav): model list tabs as child pages", url: "https://github.com/acme/web/pull/1595", merged: true, closedAt: iso(5), author: user(me), mergedBy: { login: me }, repository: { nameWithOwner: "acme/web" } }] },
  reviewed: { nodes: [
    { number: 405, title: "chore(core): remove the unused label", url: "https://github.com/acme/api/pull/405", merged: true, closedAt: iso(1), author: user("hana"), mergedBy: { login: "hana" }, repository: { nameWithOwner: "acme/api" } },
    { number: 84, title: "ci: publish packages with changesets", url: "https://github.com/acme/infra/pull/84", merged: true, closedAt: iso(2), author: user("lee"), mergedBy: { login: "lee" }, repository: { nameWithOwner: "acme/infra" } },
  ] },
  commented: { nodes: [] },
} };

fs.mkdirSync(`${D}/fake`, { recursive: true });
fs.mkdirSync(`${D}/data/pr-center`, { recursive: true });
const write = (name, text) => fs.writeFileSync(`${D}/fake/${name}`, text);
write("requested.json", search(requested));
write("reviewed.json", search(reviewed));
write("mine.json", search(mine));
write("empty.json", search([]));
write("closed.json", JSON.stringify(closed));
write("auth.json", JSON.stringify({ hosts: { "github.com": [{ active: true, login: me, state: "success" }] } }));
fs.copyFileSync(new URL("./gh", import.meta.url), `${D}/fake/gh`);
fs.chmodSync(`${D}/fake/gh`, 0o755);

// A finished review of acme/api#412, waiting to be posted: two points the diff shows, one the
// agent could only assume (checked in the repository: confirmed), one a search settled (no
// issue), a nit; and a check for other uses of what the PR renamed (none).
const review = core.normalizeReview({
  approvable: false,
  summary: "Refreshes tokens shortly before they expire instead of after a 401.\n\n- The expiry check ignores clock skew.\n- A failed refresh is silently dropped.",
  overall_comment: "Thanks, this is close. Two things before it can go in: the clock skew in the expiry check, and surfacing a failed refresh.",
  inline_comments: [
    { path: "src/auth/refresh.ts", line: 42, body: "The refresh runs after the token expired: subtract the clock skew before comparing.", severity: "major", basis: "diff",
      suggestion: "if (expiresAt - skewMs <= Date.now()) {" },
    { path: "src/auth/refresh.ts", line: 57, body: "A failed refresh is swallowed here; surface it so the client can log in again.", severity: "major", basis: "diff" },
    { path: "src/auth/store.ts", line: 18, body: "Two tabs can refresh at once; is the existing `withLock` from `store.ts` meant for this?", severity: "minor", basis: "assumption" },
    { path: "src/i18n/en.json", line: 7, body: "Is `auth.refresh_failed` in the German catalog already?", severity: "minor", basis: "assumption" },
    { path: "src/auth/refresh.test.ts", line: 9, body: "Nit: name the test after the behaviour.", severity: "nit", basis: "diff" },
  ],
  checks: [
    { comment: 2, question: "Does store.ts export a lock the refresh can use?", search: "export function withLock", paths: "src/auth/store.ts", if_found: "unclear", if_missing: "refuted" },
    { comment: 3, question: "Is auth.refresh_failed in the German catalog?", search: "auth.refresh_failed", paths: "**/de.json", if_found: "refuted", if_missing: "confirmed" },
    { comment: null, question: "Does other code still call refreshIfExpired?", search: "refreshIfExpired", if_found: "unclear", if_missing: "refuted" },
  ],
});
const settled = {
  k0: { status: "confirmed", by: "agent", hits: { files: 1, matches: 1, sample: ["src/auth/store.ts"] }, note: "store.ts:12 exports withLock(key, fn); refresh.ts does not use it." },
  k1: { status: "refuted", by: "search", hits: { files: 1, matches: 1, sample: ["src/i18n/de.json"] }, note: null },
  k2: { status: "refuted", by: "search", hits: { files: 0, matches: 0, sample: [] }, note: null },
};
const checked = core.applyChecks({ ...review, checks: review.checks.map((k) => ({ ...k, ...settled[k.id] })), selected: core.initialSelection(review) });
const key = "acme/api#412";
const state = {
  version: core.STATE_VERSION, lastPollAt: null, knownRepos: {}, closed: {}, closedCheckedAt: null, costs: [
    { at: now - 600000, kind: "review", cost: 0.18, key }, { at: now - 500000, kind: "check", cost: 0.06, key },
  ],
  prs: {
    [key]: {
      key, status: "READY_CHANGES_NEEDED", firstSeenAt: now - 50 * 3600000, chat: [],
      pr: { key, host: "github.com", repo: "acme/api", number: 412, title: requested[0].title, url: requested[0].url, headRefOid: sha(412), author: "ann",
        baseRefName: "main", headRefName: "fix/refresh-before-expiry", additions: 120, deletions: 34, changedFiles: 4 },
      review: { ...checked, oid: sha(412), at: now - 600000, cost: 0.18, verifyCost: 0.06, agent: "Claude Code", model: "claude-opus-4-8",
        checkout: null, instructions: { standing: true }, guides: { docs: 1, skills: 1 }, threads: 0 },
    },
    "acme/infra#79": {
      key: "acme/infra#79", status: "DONE", firstSeenAt: now - 30 * 3600000, chat: [],
      pr: { key: "acme/infra#79", host: "github.com", repo: "acme/infra", number: 79, title: "feat(deploy): roll back on failed health checks", url: "https://github.com/acme/infra/pull/79", headRefOid: "h79", author: "lee", additions: 88, deletions: 12 },
      done: { action: "approved", at: now - 3 * 3600000, oid: "h79", comments: 0 },
    },
  },
};
fs.writeFileSync(`${D}/data/pr-center/state.json`, JSON.stringify(state));
fs.writeFileSync(`${D}/data/pr-center/config.json`, JSON.stringify({
  gh_command: `${D}/fake/gh`, github_hosts: ["github.com"], notifications: false, dock_badge: false,
  poll_interval_seconds: 15, only_new_since_start: false, ui_language: "en",
}, null, 2));
console.log(`demo data in ${D}`);
