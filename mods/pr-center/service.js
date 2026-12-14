// The PR Center's engine: config and state files, the GitHub poller, review jobs and
// posting reviews. One Hub per source version is shared by every copy of the view; one copy at a
// time leads (polls and watches jobs), the others only draw.
import { exec, hc, readTextFile, writeTextFile, appHome, home, notify, setBadge, run, window as appWindow } from "herdr";
import * as fs from "fs/promises";
import * as core from "./core.js";
import { strings } from "./strings.js";

const { STATUS } = core;
const BUILD = `${Date.now()}-${Math.random()}`; // module code runs once per source version
const HUB = Symbol.for("herdr.pr-center.hub");
const SESSION = Symbol.for("herdr.pr-center.session");
const LEASE_MS = 5000;
const JOB_CHECK_MS = 3000;
const ORPHAN_GRACE_MS = 15000;

export function hub() {
  let h = globalThis[HUB];
  if (!h || h.build !== BUILD) h = globalThis[HUB] = new Hub();
  return h;
}

const lastLine = (text) => String(text ?? "").trim().split("\n").filter(Boolean).pop() ?? "";
const readMaybe = (path) => readTextFile(path).catch(() => null);

class Hub {
  constructor() {
    this.build = BUILD;
    this.base = `${appHome()}/data/${core.MOD}`;
    this.paths = {
      state: `${this.base}/state.json`,
      config: `${this.base}/config.json`,
      prompt: `${this.base}/prompt.md`,
      jobs: `${this.base}/jobs`,
      worker: `${appHome()}/mods/${core.MOD}/bin/review-worker.sh`,
    };
    this.config = core.normalizeConfig(null);
    this.state = core.emptyState();
    this.rev = 0;
    this.loaded = null;
    this.polling = false;
    this.nextPollAt = 0;
    this.nextJobCheckAt = 0;
    this.notice = null; // { text, level, at }
    this.busy = {}; // key -> "starting" | "posting"
    this.bodies = {}; // key -> PR description, fetched when a detail page opens
    this.leader = null;
    this.beat = 0;
    this.badge = undefined;
    this.stateText = null;
    this.configText = null;
    this.configError = null;
    this.configWarnings = [];
    this.saving = Promise.resolve();
  }

  get t() { return strings(this.config.ui_language); }

  changed() { this.rev++; this.updateBadge(); }

  say(text, level = "info") { this.notice = { text, level, at: Date.now() }; this.changed(); }

  // ---- Files ----

  load() {
    this.loaded ??= (async () => {
      await fs.mkdir(this.paths.jobs, { recursive: true }).catch(() => {});
      await this.reloadConfig();
      const text = await readMaybe(this.paths.state);
      this.stateText = text;
      try { this.state = core.normalizeState(text ? JSON.parse(text) : null); }
      catch (e) {
        console.log(`${core.MOD}: state.json unreadable, starting empty: ${e}`);
        this.state = core.emptyState();
      }
      this.changed();
      this.cleanupJobs();
    })();
    return this.loaded;
  }

  // Removes job folders and payload files nothing refers to any more. Recent ones are left
  // alone: another window may have just started them.
  async cleanupJobs() {
    const names = await fs.readdir(this.paths.jobs).catch(async () => {
      const r = await exec("ls", ["-1", this.paths.jobs]).catch(() => null);
      return r?.code === 0 ? r.stdout.split("\n").filter(Boolean) : [];
    });
    const used = core.referencedJobDirs(this.state);
    const cutoff = Date.now() - 10 * 60000;
    for (const name of names) {
      const at = Number(/-(\d{12,})(?:\.json)?$/.exec(name)?.[1]);
      const path = `${this.paths.jobs}/${name}`;
      if (!Number.isFinite(at) || at > cutoff || used.has(path)) continue;
      this.removeDir(path);
    }
  }

  async reloadConfig() {
    const text = await readMaybe(this.paths.config);
    if (text === null) {
      // Write every default once, so the person can see what there is to change.
      const defaults = JSON.stringify(core.DEFAULT_CONFIG, null, 2) + "\n";
      await writeTextFile(this.paths.config, defaults, null).catch(() => {});
      this.configText = defaults;
      return;
    }
    if (text === this.configText) return;
    this.configText = text;
    try {
      const raw = JSON.parse(text);
      this.config = core.normalizeConfig(raw);
      this.configError = null;
      this.configWarnings = core.configWarnings(raw);
      // Settings added by a newer version show up in the file, next to the person's own values.
      const missing = Object.keys(core.DEFAULT_CONFIG).filter((k) => !(k in raw));
      if (missing.length && raw && typeof raw === "object" && !Array.isArray(raw)) {
        const merged = JSON.stringify({ ...core.DEFAULT_CONFIG, ...raw }, null, 2) + "\n";
        await writeTextFile(this.paths.config, merged, text).then(() => { this.configText = merged; }).catch(() => {});
      }
    } catch (e) { this.configError = `config.json: ${e.message}`; }
    this.changed();
  }

  // Changes settings from the panel: merges into config.json, keeping everything else the
  // person wrote there. Applies at once.
  async setConfig(patch) {
    await this.load();
    for (let attempt = 0; attempt < 2; attempt++) {
      const text = await readMaybe(this.paths.config);
      let raw = {};
      try { raw = text ? JSON.parse(text) : {}; } catch { raw = {}; }
      const next = JSON.stringify({ ...core.DEFAULT_CONFIG, ...raw, ...patch }, null, 2) + "\n";
      try {
        await writeTextFile(this.paths.config, next, text);
        this.configText = next;
        this.config = core.normalizeConfig(JSON.parse(next));
        this.configError = null;
        this.configWarnings = core.configWarnings(JSON.parse(next));
        this.changed();
        return;
      } catch { /* written meanwhile: read again */ }
    }
    this.say(`${this.paths.config}: could not save`, "error");
  }

  save() {
    const text = JSON.stringify(this.state, null, 1);
    this.saving = this.saving.then(async () => {
      try { await writeTextFile(this.paths.state, text, this.stateText); }
      catch {
        // Someone else wrote it (another window): ours is the newer truth.
        const current = await readMaybe(this.paths.state);
        await writeTextFile(this.paths.state, text, current);
      }
      this.stateText = text;
    }).catch((e) => console.log(`${core.MOD}: could not save state: ${e}`));
    return this.saving;
  }

  setState(next) { this.state = next; this.changed(); this.save(); }

  patchEntry(key, patch) {
    const entry = this.state.prs[key];
    if (!entry) return null;
    const next = { ...entry, ...(typeof patch === "function" ? patch(entry) : patch) };
    this.setState({ ...this.state, prs: { ...this.state.prs, [key]: next } });
    return next;
  }

  updateBadge() {
    const n = core.counts(this.state).actionable;
    const text = this.config.dock_badge && n > 0 ? String(n) : null;
    if (text === this.badge) return;
    this.badge = text;
    setBadge(text);
  }

  // ---- Leadership: one copy polls ----

  claim(copy) {
    const now = Date.now();
    if (this.leader === copy || !this.leader || now - this.beat > LEASE_MS) {
      this.leader = copy;
      this.beat = now;
      return true;
    }
    return false;
  }

  release(copy) { if (this.leader === copy) this.leader = null; }

  // Called every second by every copy; only the leader works.
  tick(copy, cx) {
    if (!this.claim(copy)) return;
    const now = Date.now();
    if (!this.polling && now >= this.nextPollAt) cx.spawn(async () => this.poll());
    if (now >= this.nextJobCheckAt) {
      this.nextJobCheckAt = now + JOB_CHECK_MS;
      if (Object.values(this.state.prs).some((e) => e.status === STATUS.REVIEWING)) cx.spawn(async () => this.checkJobs());
    }
  }

  // ---- Polling ----

  async poll() {
    if (this.polling) return;
    this.polling = true;
    this.changed();
    try {
      await this.load();
      await this.reloadConfig();
      const r = await exec(this.config.gh_command, core.searchArgs(this.config), { timeout: 60000 });
      if (r.code !== 0) throw new Error(lastLine(r.stderr) || `gh exited with ${r.code}`);
      const prs = core.parseSearch(r.stdout, this.config);
      const session = await this.session();
      // Without the baseline, the very first poll would toast every open PR.
      const quiet = this.state.lastPollAt === null && !this.config.only_new_since_start;
      const before = new Set(Object.keys(this.state.prs));
      const { state, events } = core.reconcile(this.state, prs, Date.now(), this.config, session);
      for (const key of before) if (!state.prs[key]) this.dropJob(this.state.prs[key]);
      this.setState(state);
      if (!quiet) this.announce(events);
      if (this.config.auto_review) this.autoReview();
    } catch (e) {
      this.setState({ ...this.state, lastError: { message: String(e.message ?? e), at: Date.now() } });
    } finally {
      this.polling = false;
      // Hidden windows poll at a third of the pace: the Dock badge still follows.
      const slow = appWindow()?.visible === false ? 3 : 1;
      this.nextPollAt = Date.now() + this.config.poll_interval_seconds * 1000 * slow;
      this.changed();
    }
  }

  refresh() { this.nextPollAt = 0; this.changed(); }

  // Names the running Herdr app, so "since start" survives the panel reloading but not a restart.
  // The app is the parent of what exec starts; its pid and start time identify it. The result is
  // kept on globalThis, which lives as long as the app's script runtime.
  async session() {
    if (globalThis[SESSION]) return globalThis[SESSION];
    const r = await exec("sh", ["-c", 'echo "$PPID $(ps -o lstart= -p "$PPID")"']).catch(() => null);
    const id = (r?.code === 0 && r.stdout.trim()) || `runtime-${Date.now()}`;
    globalThis[SESSION] ??= id;
    return globalThis[SESSION];
  }

  // Opens config.json in the system's text editor; changes apply on the next poll.
  async openConfig() {
    await this.load();
    const platform = appWindow()?.platform;
    const [cmd, args] = platform === "linux" ? ["xdg-open", [this.paths.config]] : platform === "windows" ? ["notepad", [this.paths.config]] : ["open", ["-t", this.paths.config]];
    const r = await exec(cmd, args).catch((e) => ({ code: 1, stderr: String(e) }));
    if (r.code !== 0) this.say(`${this.paths.config}: ${lastLine(r.stderr)}`, "error");
  }

  announce(events) {
    if (!this.config.notifications || !events.length) return;
    const t = this.t;
    const fresh = events.filter((e) => e.type === "new").map((e) => this.state.prs[e.key]).filter(Boolean);
    const updated = events.filter((e) => e.type === "updated").map((e) => this.state.prs[e.key]).filter(Boolean);
    const action = { name: `${core.MOD}.expand` };
    if (fresh.length) {
      notify({ title: t.toast_new_title(fresh.length), body: fresh.slice(0, 3).map((e) => `${e.key}: ${e.pr.title}`).join("\n"), level: "info", action });
    }
    if (updated.length) {
      notify({ title: t.toast_updated_title, body: updated.slice(0, 3).map((e) => `${e.key}: ${e.pr.title}`).join("\n"), level: "info", action });
    }
  }

  autoReview() {
    const running = Object.values(this.state.prs).filter((e) => e.status === STATUS.REVIEWING).length;
    let room = this.config.max_parallel_reviews - running;
    for (const entry of core.sortedEntries(this.state)) {
      if (room <= 0) break;
      if (entry.status !== STATUS.NEW_OR_UPDATED || entry.older || this.busy[entry.key]) continue;
      if (entry.error?.oid === entry.pr.headRefOid) continue; // failed on this commit already
      this.startReview(entry.key);
      room--;
    }
  }

  // ---- Reviews ----

  async startReview(key) {
    const entry = this.state.prs[key];
    if (!entry || entry.status === STATUS.REVIEWING || this.busy[key]) return;
    this.busy[key] = "starting";
    this.changed();
    try {
      await this.load();
      const dir = `${this.paths.jobs}/${core.safeKey(key)}-${Date.now()}`;
      await fs.mkdir(dir, { recursive: true });
      const template = await this.promptTemplate();
      const prInstructions = String(entry.instructions ?? "").trim();
      const c = this.config;
      const schema = `${dir}/schema.json`;
      const argv = core.agentArgv(c, schema);
      await writeTextFile(schema, JSON.stringify(core.REVIEW_SCHEMA, null, 2), null);
      await writeTextFile(`${dir}/instructions.md`, core.buildPrompt(c, template, prInstructions), null);
      const worker = [this.paths.worker, dir, entry.pr.url, c.gh_command, String(Math.round(c.max_diff_kb * 1024)), ...argv];
      const terminal = await this.launch(dir, worker);
      const current = this.state.prs[key] ?? entry;
      this.patchEntry(key, {
        status: STATUS.REVIEWING,
        older: false, // working on it brings it up
        error: null,
        job: {
          dir, terminal, startedAt: Date.now(), oid: current.pr.headRefOid, prevStatus: current.status,
          agent: core.agentLabel(c), model: core.agentModel(c),
          instructions: { standing: Boolean(c.review_instructions.trim()), pr: prInstructions },
        },
      });
    } catch (e) {
      this.patchEntry(key, { error: { message: String(e.message ?? e), at: Date.now(), oid: entry.pr.headRefOid } });
      this.say(`${this.t.toast_review_failed}: ${e.message ?? e}`, "error");
    } finally {
      delete this.busy[key];
      this.changed();
    }
  }

  // Runs the worker in a herdr-core terminal: it outlives the panel and the window, can be
  // stopped with `hc kill`, and is gone once it exits (--rm). Without a usable core it falls
  // back to a detached process (an `exec` would end with this copy and is capped at 10 minutes).
  async launch(dir, worker) {
    const name = `prc-${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
    const r = await hc(["run", "--bg", "--json", "--no-parent", "--rm", "--name", name, "--cwd", dir, "--", "sh", ...worker]).catch((e) => ({ code: 1, stderr: String(e) }));
    if (r.code === 0) {
      try { return JSON.parse(r.stdout).address ?? name; } catch { return name; }
    }
    console.log(`${core.MOD}: hc run failed (${lastLine(r.stderr)}), starting the worker detached`);
    const d = await exec("sh", ["-c", 'nohup sh "$0" "$@" </dev/null >/dev/null 2>&1 &', ...worker]);
    if (d.code !== 0) throw new Error(lastLine(d.stderr) || "could not start the review worker");
    return null;
  }

  async promptTemplate() {
    const file = this.config.review_prompt_file;
    const path = !file ? this.paths.prompt : file.startsWith("/") ? file : file.startsWith("~/") ? home() + file.slice(1) : `${this.base}/${file}`;
    return readMaybe(path);
  }

  async checkJobs() {
    for (const entry of Object.values(this.state.prs)) {
      if (entry.status !== STATUS.REVIEWING || !entry.job) continue;
      try { await this.checkJob(entry); }
      catch (e) { this.failJob(entry.key, String(e.message ?? e)); }
    }
  }

  async checkJob(entry) {
    const { dir, startedAt } = entry.job;
    const code = await readMaybe(`${dir}/code`);
    if (code === null || code.trim() === "") {
      const age = Date.now() - startedAt;
      if (age > this.config.review_timeout_minutes * 60000) {
        await this.killJob(entry.job);
        return this.failJob(entry.key, this.t.err_timeout);
      }
      if (age > ORPHAN_GRACE_MS) {
        const pid = (await readMaybe(`${dir}/pid`))?.trim();
        const alive = pid && (await exec("kill", ["-0", pid]).catch(() => ({ code: 1 }))).code === 0;
        // The worker writes `code` before it exits; check once more to close that race.
        if (!alive && !(await readMaybe(`${dir}/code`))) return this.failJob(entry.key, "review worker stopped unexpectedly");
      }
      return;
    }
    const status = Number(code.trim());
    const agent = entry.job.agent ?? "agent";
    if (status !== 0) {
      const reason = core.WORKER_EXIT[status];
      const errFile = { gh_view: "gh-view.err", gh_diff: "gh-diff.err" }[reason] ?? "agent.err";
      const err = await readMaybe(`${dir}/${errFile}`);
      const out = reason ? "" : lastLine(await readMaybe(`${dir}/agent.out`));
      const message = [reason ? this.t.err_worker[reason] : `${agent} exited with ${status}`, lastLine(err) || out].filter(Boolean).join(": ");
      return this.failJob(entry.key, message);
    }
    const text = await readMaybe(`${dir}/agent.out`);
    let review, envelope = null;
    try {
      review = core.parseAgentOutput(text ?? "");
      try { envelope = JSON.parse(text); } catch { /* plain text answer */ }
    } catch (e) {
      return this.failJob(entry.key, `${this.t.err_parse(agent)}: ${e.message}`);
    }
    const diff = await readMaybe(`${dir}/diff.patch`);
    const anchored = core.anchorComments(review, diff);
    const pr = JSON.parse((await readMaybe(`${dir}/pr.json`)) || "{}");
    if (pr.body) this.bodies[entry.key] = pr.body;
    const current = this.state.prs[entry.key];
    if (!current) return;
    const oid = entry.job.oid;
    const stale = current.pr.headRefOid !== oid;
    const result = {
      ...anchored,
      oid,
      at: Date.now(),
      dir,
      stale,
      cost: typeof envelope?.total_cost_usd === "number" ? envelope.total_cost_usd : null,
      agent: entry.job.agent ?? null,
      // Claude Code reports the models it used; the first is the one that answered.
      model: Object.keys(envelope?.modelUsage ?? {})[0] ?? entry.job.model ?? null,
      instructions: entry.job.instructions ?? null,
      selected: core.initialSelection(anchored, this.config),
    };
    const next = stale ? STATUS.NEW_OR_UPDATED : review.approvable ? STATUS.READY_APPROVABLE : STATUS.READY_CHANGES_NEEDED;
    const old = current.review?.dir;
    this.patchEntry(entry.key, { status: next, review: result, job: null, error: null });
    if (old && old !== dir) this.removeDir(old);
    if (this.config.notifications) {
      notify({ title: this.t.toast_review_done(review.approvable), body: `${entry.key}: ${current.pr.title}`, level: review.approvable ? "success" : "warning", action: { name: `${core.MOD}.expand` } });
    }
  }

  failJob(key, message) {
    const entry = this.state.prs[key];
    if (!entry) return;
    // A failed re-review keeps the earlier result; a first review goes back to "new".
    const prev = entry.job?.prevStatus;
    const back = (entry.review || entry.done) && prev && prev !== STATUS.REVIEWING ? prev : STATUS.NEW_OR_UPDATED;
    const dir = entry.job?.dir;
    this.patchEntry(key, { status: back, job: null, error: { message, at: Date.now(), oid: entry.job?.oid ?? entry.pr.headRefOid, dir } });
    if (this.config.notifications) notify({ title: this.t.toast_review_failed, body: `${key}: ${message}`, level: "error" });
  }

  async killJob(job) {
    if (!job) return;
    if (job.terminal) await hc(["kill", job.terminal]).catch(() => {});
    const pid = (await readMaybe(`${job.dir}/pid`))?.trim();
    if (pid) await exec("sh", ["-c", 'pkill -TERM -P "$1" 2>/dev/null; kill -TERM "$1" 2>/dev/null; true', "kill", pid]).catch(() => {});
  }

  dropJob(entry) {
    if (!entry) return;
    if (entry.job?.dir) this.killJob(entry.job).then(() => this.removeDir(entry.job.dir));
    if (entry.review?.dir) this.removeDir(entry.review.dir);
    delete this.bodies[entry.key];
  }

  removeDir(dir) {
    if (!dir || !dir.startsWith(`${this.paths.jobs}/`)) return;
    exec("rm", ["-rf", dir]).catch(() => {});
  }

  // Instructions for the next review of one PR; kept until changed, also across restarts.
  setInstructions(key, text) {
    const value = String(text ?? "");
    if ((this.state.prs[key]?.instructions ?? "") === value) return;
    this.patchEntry(key, { instructions: value });
  }

  toggleComment(key, id) {
    this.patchEntry(key, (e) => e.review ? { review: { ...e.review, selected: { ...e.review.selected, [id]: !e.review.selected?.[id] } } } : {});
  }

  selectedComments(entry) {
    const r = entry.review;
    return r ? r.inline_comments.filter((c) => r.selected?.[c.id]) : [];
  }

  async fetchBody(key) {
    const entry = this.state.prs[key];
    if (!entry || key in this.bodies) return;
    this.bodies[key] = null;
    const r = await exec(this.config.gh_command, ["pr", "view", entry.pr.url, "--json", "body"]).catch(() => null);
    try { this.bodies[key] = r?.code === 0 ? JSON.parse(r.stdout).body ?? "" : ""; } catch { this.bodies[key] = ""; }
    this.changed();
  }

  // ---- Posting ----

  // kind: "approve" | "comment"
  async submit(key, kind) {
    const entry = this.state.prs[key];
    if (!entry?.review || this.busy[key]) return;
    const t = this.t, gh = this.config.gh_command, review = entry.review;
    this.busy[key] = "posting";
    this.changed();
    try {
      const head = await exec(gh, ["pr", "view", entry.pr.url, "--json", "headRefOid"]);
      if (head.code !== 0) throw new Error(lastLine(head.stderr) || "gh pr view failed");
      if (JSON.parse(head.stdout).headRefOid !== review.oid) {
        this.patchEntry(key, (e) => ({ status: STATUS.NEW_OR_UPDATED, review: { ...e.review, stale: true } }));
        throw new Error(t.err_head_moved);
      }
      const comments = this.selectedComments(entry);
      const body = review.overall_comment;
      let folded = 0;
      if (kind === "approve" && comments.length === 0) {
        const r = await exec(gh, ["pr", "review", entry.pr.url, "--approve", ...(body ? ["--body", body] : [])]);
        if (r.code !== 0) throw new Error(lastLine(r.stderr) || "gh pr review failed");
      } else {
        if (kind === "comment" && !body && comments.length === 0) throw new Error(t.err_nothing);
        // GitHub requires a body for COMMENT reviews, even when inline comments carry the content.
        const fallback = kind === "comment" && !body ? strings("en").review_body_fallback : body;
        const args = { event: kind === "approve" ? "APPROVE" : "COMMENT", body: fallback, comments, commitId: review.oid };
        folded = comments.filter((c) => !c.anchored).length;
        let r = await this.postReview(entry, core.reviewPayload(args, this.config));
        if (r.code !== 0 && /pull_request_review_thread|line must be part of the diff|position|Unprocessable Entity/i.test(r.stderr + r.stdout)
          && comments.some((c) => c.anchored)) {
          // GitHub refused an anchor: post everything as one review body instead.
          folded = comments.length;
          r = await this.postReview(entry, core.foldedPayload(args, this.config));
        }
        if (r.code !== 0) throw new Error(this.ghMessage(r));
      }
      const action = kind === "approve" ? "approved" : "commented";
      this.patchEntry(key, { status: STATUS.DONE, done: { action, at: Date.now(), oid: review.oid, comments: comments.length, folded }, error: null, postError: null });
      this.say(`${t.toast_posted(action)}: ${key}${folded ? ` · ${t.folded_note(folded)}` : ""}`, "success");
      if (this.config.notifications) notify({ title: t.toast_posted(action), body: `${key}: ${entry.pr.title}`, level: "success" });
    } catch (e) {
      // Kept on the PR until the next attempt, so a failure can't be missed.
      this.patchEntry(key, { postError: { message: String(e.message ?? e), at: Date.now(), kind } });
      this.say(String(e.message ?? e), "error");
    } finally {
      delete this.busy[key];
      this.changed();
    }
  }

  async postReview(entry, payload) {
    const file = `${this.paths.jobs}/payload-${core.safeKey(entry.key)}-${Date.now()}.json`;
    await writeTextFile(file, JSON.stringify(payload), null);
    try {
      return await exec(this.config.gh_command, ["api", "-X", "POST", `repos/${entry.pr.repo}/pulls/${entry.pr.number}/reviews`, "--input", file]);
    } finally {
      fs.unlink(file).catch(() => {});
    }
  }

  ghMessage(r) {
    try {
      const body = JSON.parse(r.stdout);
      const details = (body.errors ?? []).map((e) => (typeof e === "string" ? e : e.message)).filter(Boolean);
      return [body.message, ...details].filter(Boolean).join(": ");
    } catch {
      return lastLine(r.stderr) || lastLine(r.stdout) || `gh exited with ${r.code}`;
    }
  }

  // Opens an interactive agent in a new Herdr tab, in the review's folder (diff, metadata), with
  // the review as its first message.
  discuss(key) {
    const entry = this.state.prs[key];
    const dir = entry?.review?.dir;
    if (!dir) return;
    run("tab.new", { name: `review ${core.repoName(entry.pr.repo)}#${entry.pr.number}`, folder: dir, argv: core.discussArgv(this.config), task: core.discussPrompt(entry) });
  }

  openUrl(url) {
    const opener = appWindow()?.platform === "linux" ? "xdg-open" : appWindow()?.platform === "windows" ? "explorer" : "open";
    exec(opener, [url]).catch(() => {});
  }
}
