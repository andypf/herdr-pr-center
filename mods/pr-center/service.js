// The PR Center's engine: config and state files, the GitHub poller, review jobs and
// posting reviews. One Hub per source version is shared by every copy of the view; one copy at a
// time leads (polls and watches jobs), the others only draw.
import { exec, hc, knownAgents, readTextFile, writeTextFile, appHome, home, notify, setBadge, watchFolder, window as appWindow } from "herdr";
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
const DETECT_MS = 10 * 60000; // how often installed agents and gh logins are checked again
const SETUP_CHECK_MS = 5000; // how often while a setup tab runs
// Setup problems that keep the list away; the rest (sh, git) are warnings.
const BLOCKING = new Set(["agent", "agent_selected", "gh", "gh_old", "gh_login"]);
const GH_TIMEOUT = { timeout: 30000 }; // a gh call on a dead network must not hang a button
const MAX_BACKOFF = 16; // a rate-limited poll waits up to 16 intervals
const CLOSED_EVERY_MS = 5 * 60000; // how often closed PRs you were part of are looked for
const CLOSED_OVERLAP_MS = 10 * 60000; // each look reaches back this far before the last one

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
      asker: `${appHome()}/mods/${core.MOD}/bin/ask-worker.sh`,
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
    this.fetchingBody = new Set();
    this.diffs = {}; // review dir -> diffIndex of its diff.patch (null while loading)
    this.leader = null;
    this.beat = 0;
    this.badge = undefined;
    this.stateText = null;
    this.configText = null;
    this.configError = null;
    this.configWarnings = [];
    this.saving = Promise.resolve();
    this.agents = null; // { claude: true, codex: false, opencode: true } once checked
    this.hosts = null; // [{ host, login, ok, error }] from gh auth status
    this.tools = null; // { gh: true, sh: true, git: true } once checked
    this.sh = "sh"; // the sh POSIX calls and the workers run in (a full path on Windows)
    this.gh = "gh"; // gh_command, or the full path gh was found at
    this.ghOld = false; // gh rejects `auth status --json`
    this.os = null; // { kind, wsl, pm } once checked
    this.setupUntil = 0; // a setup tab runs: check often until then
    this.hostErrors = {}; // host -> message of its last failed search
    this.basicHosts = new Set(); // hosts that reject the rich search
    this.queue = []; // keys waiting for a review ("Review all"), started as room frees up
    this.detectedAt = 0;
    this.backoff = 1; // poll interval multiplier after GitHub rate limits
    this.toastKey = null; // the PR the last toast was about: clicking it opens that PR
    this.laneCache = null;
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

  // Which agents are installed (Herdr's own check, in the shell agents start in) and which
  // GitHub hosts gh is logged into. Cheap enough to repeat every few minutes and when the
  // settings page opens.
  async detect(force = false) {
    if (!force && Date.now() - this.detectedAt < DETECT_MS) return;
    this.detectedAt = Date.now();
    const [agents, tools] = await Promise.all([this.detectAgents(), this.detectTools()]);
    // After the tools: telling WSL from Windows and finding the package manager need the sh.
    const [os, hosts] = await Promise.all([this.detectOs(), tools.gh ? this.detectHosts() : null]);
    // detectHosts sets ghOld; without gh it does not run, so "too old" goes with it here.
    if (!tools.gh) this.ghOld = false;
    this.agents = agents;
    this.tools = tools;
    this.os = os;
    // A logout or uninstall must show, so the hosts follow every check (gh missing: none).
    this.hosts = hosts;
    this.changed();
  }

  // The programs the panel needs: gh for everything GitHub, sh for the review workers, git for a
  // checkout (Diff + repository). Started directly, so a missing program rejects instead of
  // hiding behind sh. hc is not checked: Herdr itself does not run without it.
  async detectTools() {
    const [gh, git] = await Promise.all([this.findGh(), this.findGit()]);
    // The sh comes after git: on Windows it is found next to git.
    const sh = await this.findShell(git);
    if (sh) this.sh = sh;
    this.gh = gh ?? this.config.gh_command;
    this.git = git ?? "git";
    return { gh: Boolean(gh), git: Boolean(git), sh: Boolean(sh) };
  }

  // The first of `candidates` that answers `args`, or null. Herdr keeps the PATH it started
  // with, so a program installed meanwhile (the setup tab) is found by its full path, without
  // a restart.
  async firstWorking(candidates, args) {
    for (const c of candidates) {
      if ((await exec(c, args, { timeout: 15000 }).catch(() => null))?.code === 0) return c;
    }
    return null;
  }

  // gh as configured, else where installers put it. A gh_command of the person's own is used
  // as it is.
  async findGh() {
    const own = this.config.gh_command;
    if (own !== "gh") return this.firstWorking([own], ["--version"]);
    const h = home();
    const windows = ["C:/Program Files/GitHub CLI/gh.exe", `${h}/AppData/Local/Microsoft/WinGet/Links/gh.exe`, `${h}/scoop/shims/gh.exe`, "C:/ProgramData/chocolatey/bin/gh.exe"];
    const unix = ["/opt/homebrew/bin/gh", "/usr/local/bin/gh", "/opt/local/bin/gh", "/usr/bin/gh", "/home/linuxbrew/.linuxbrew/bin/gh", `${h}/.local/bin/gh`];
    // Windows first on Windows; under WSL the Linux places answer.
    return this.firstWorking(["gh", ...(appWindow()?.platform === "windows" ? [...windows, ...unix] : unix)], ["--version"]);
  }

  // git on PATH, else where installers put it (Git for Windows, Homebrew, MacPorts).
  async findGit() {
    const h = home();
    const windows = ["C:/Program Files/Git/cmd/git.exe", "C:/Program Files (x86)/Git/cmd/git.exe", `${h}/AppData/Local/Programs/Git/cmd/git.exe`, `${h}/scoop/shims/git.exe`];
    const unix = ["/usr/bin/git", "/opt/homebrew/bin/git", "/usr/local/bin/git", "/opt/local/bin/git", "/home/linuxbrew/.linuxbrew/bin/git"];
    return this.firstWorking(["git", ...(appWindow()?.platform === "windows" ? [...windows, ...unix] : unix)], ["--version"]);
  }

  // Exactly where the panel's programs run, and how to install them there:
  //   { kind, wsl, name, arch, pm }
  // kind: "windows" | "macos" | "linux" (WSL counts as Linux: exec runs in the distro then);
  // name: "Windows 11 (26200)", "macOS 15.2", "Ubuntu 24.04.1 LTS"; arch: "AMD64", "arm64", "x86_64";
  // pm: the package manager, or null when none known is there. On Linux the distribution's own
  // (from /etc/os-release) wins over others that happen to be there (Homebrew on Ubuntu: apt).
  async detectOs() {
    const platform = appWindow()?.platform ?? "linux";
    const u = await this.posix([
      'os=$(uname -s); arch=$(uname -m)',
      'if [ "$os" = Darwin ]; then echo "macos|$arch||macOS $(sw_vers -productVersion 2> /dev/null)"',
      'elif [ "$os" = Linux ]; then [ -r /etc/os-release ] && . /etc/os-release; echo "linux|$arch|${ID:-} ${ID_LIKE:-}|${PRETTY_NAME:-Linux}"',
      'else echo "windows|||"; fi',
    ].join("\n"), [], { timeout: 15000 }).catch(() => null);
    // "kind|arch|ids|name": the name last, so a "|" in PRETTY_NAME stays in the name.
    const [k, a0, i0, ...rest] = u?.code === 0 ? u.stdout.trim().split("|") : [];
    let kind = k ?? (platform === "windows" ? "windows" : platform), arch = a0 ?? "", ids = i0 ?? "", name = rest.join("|");
    if (!["windows", "macos", "linux"].includes(kind)) kind = platform;
    const wsl = platform === "windows" && kind === "linux";
    if (kind === "windows") {
      // "Microsoft Windows [Version 10.0.26200.1234]": build 22000 and up is Windows 11.
      const v = await exec("cmd", ["/c", "ver"], { timeout: 15000 }).catch(() => null);
      const build = Number(/\d+\.\d+\.(\d+)/.exec(v?.stdout ?? "")?.[1]);
      name = build ? `Windows ${build >= 22000 ? 11 : 10} (${build})` : "Windows";
      const a = await exec("cmd", ["/c", "echo %PROCESSOR_ARCHITECTURE%"], { timeout: 15000 }).catch(() => null);
      arch = a?.code === 0 ? a.stdout.trim() : "";
    }
    let pm = null;
    if (kind === "windows") {
      pm = (await this.firstWorking(["winget", "scoop", "choco"], ["--version"]));
    } else {
      const own = kind === "linux" ? core.distroPm(ids) : null;
      const wanted = [...new Set([own, ...(kind === "macos" ? ["brew", "port"] : ["apt-get", "dnf", "yum", "pacman", "zypper", "apk", "brew"])].filter(Boolean))];
      const r = await this.posix(`PATH="$PATH:${core.EXTRA_PATH}"; for m in "$@"; do command -v "$m" > /dev/null 2>&1 && { echo "$m"; exit 0; }; done; exit 1`, wanted, { timeout: 15000 }).catch(() => null);
      pm = r?.code === 0 ? r.stdout.trim().replace(/^apt-get$/, "apt") : null;
    }
    return { kind, wsl, name: name || null, arch: arch || null, pm };
  }

  // The sh every POSIX call goes through. macOS and Linux always have one. Native Windows has
  // none on PATH, but Git for Windows brings one: found next to git, or where its installer
  // puts it, and used by its full path, so nobody has to change PATH. (Under WSL, or with Git
  // Bash on PATH, plain "sh" answers first.)
  async findShell(git = "git") {
    if (appWindow()?.platform !== "windows") return "sh";
    const candidates = ["sh"];
    // "C:/Program Files/Git/<mingw64|ucrt64|clang64|…>/libexec/git-core" -> "C:/Program Files/Git/bin/sh.exe"
    const r = git ? await exec(git, ["--exec-path"], { timeout: 15000 }).catch(() => null) : null;
    const root = r?.code === 0 ? /^(.*)[\\/][^\\/]+[\\/]libexec[\\/]git-core[\\/]?$/i.exec(r.stdout.trim())?.[1] : null;
    if (root) candidates.push(`${root}/bin/sh.exe`);
    candidates.push("C:/Program Files/Git/bin/sh.exe", "C:/Program Files (x86)/Git/bin/sh.exe", `${home()}/AppData/Local/Programs/Git/bin/sh.exe`);
    return this.firstWorking(candidates, ["-c", "exit 0"]);
  }

  // Runs a POSIX shell snippet through that sh: "$1"… are `args`.
  posix(script, args = [], options = undefined) {
    return exec(this.sh, ["-c", script, "sh", ...args], options);
  }

  // What keeps the panel from working, in the order to fix it: [] once everything is there.
  // Empty until the first check finished, so nothing flashes at start.
  setupProblems() {
    const out = [];
    if (!this.tools || !this.agents) return out;
    const c = this.config;
    if (!this.tools.gh) out.push("gh");
    else if (this.ghOld) out.push("gh_old");
    else if (!(this.hosts ?? []).some((h) => h.ok)) out.push("gh_login");
    if (!this.tools.sh) out.push("sh");
    if (!this.tools.git && c.review_context === "repo") out.push("git");
    // The agent that reviews is the chosen one: another one being installed does not help.
    if (c.agent === "command") { if (!c.agent_command?.length) out.push("agent"); }
    else if (!Object.values(this.agents).some(Boolean)) out.push("agent");
    else if (this.agents[c.agent] === false) out.push("agent_selected");
    return out;
  }

  // The installed agent to switch to when the chosen one is missing: Claude Code first.
  get installedAgent() {
    return ["claude", "opencode", "codex"].find((id) => this.agents?.[id]) ?? null;
  }

  // The first check has finished: setupProblems() means something from here on.
  get checked() {
    return Boolean(this.tools && this.agents);
  }

  // What keeps the list away (the onboarding shows instead): no agent to review with, no gh,
  // one too old, or no login. sh and git only stop some reviews: warnings above the list.
  blockers() {
    return this.setupProblems().filter((p) => BLOCKING.has(p));
  }

  // Polling needs gh, new enough, and a login; the rest only stops reviews.
  get canPoll() {
    const p = this.setupProblems();
    return !p.includes("gh") && !p.includes("gh_old") && !p.includes("gh_login");
  }

  // What the setup scripts can install that is missing here: "gh" (missing or too old) and
  // "git" (on Windows Git for Windows, which brings the sh too). [] without a known package
  // manager.
  installables() {
    if (!this.os?.pm) return [];
    const p = new Set(this.setupProblems());
    const out = [];
    if (p.has("gh") || p.has("gh_old")) out.push("gh");
    if (p.has("git") || p.has("sh")) out.push("git");
    return out;
  }

  // The argv that installs (or updates) `items` ("gh", "git") and, with gh among them, logs it
  // in, for a Herdr tab on this computer: the PowerShell script on Windows, the sh one elsewhere
  // (WSL: with the script's Linux path). null when no known package manager is there.
  // The path is this computer's (appHome), and so is the tab: openLocalTab only uses a space
  // without a machine or makes one with machine "" (this computer), never a remote one, also
  // when a remote space is shown. this.os is this computer's too (detectOs runs exec without
  // `on`). The one other place is WSL as "This computer": exec and the tab run in the distro,
  // appHome stays on Windows, hence wslpath.
  async setupArgv(items) {
    const os = this.os;
    if (!os?.pm || !items.length) return null;
    const bin = `${appHome()}/mods/${core.MOD}/bin`;
    if (os.kind === "windows") return ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", `${bin}/setup.ps1`, "-Manager", os.pm, "-Install", items.join(",")];
    let script = `${bin}/setup.sh`;
    if (os.wsl) {
      const r = await this.posix('wslpath -u "$1"', [script]).catch(() => null);
      if (r?.code === 0) script = r.stdout.trim();
    }
    return ["sh", script, os.pm, ...items];
  }

  // While a setup tab runs, check every few seconds (for a quarter of an hour) instead of every
  // ten minutes, so the list comes as soon as gh is there and logged in.
  watchSetup() {
    this.setupUntil = Date.now() + 15 * 60000;
    this.changed();
  }

  async detectAgents() {
    const out = {};
    const known = await knownAgents().catch(() => null);
    for (const a of core.PANEL_AGENTS) {
      const command = this.config[a.command];
      const hit = known?.find((k) => k.key === a.id || k.run?.[0] === command);
      if (hit) { out[a.id] = Boolean(hit.installed); continue; }
      const r = await this.posix('PATH="$HOME/.local/bin:$HOME/.claude/local:$HOME/.opencode/bin:/opt/homebrew/bin:/usr/local/bin:$PATH" command -v "$1"', [command]).catch(() => null);
      out[a.id] = r?.code === 0;
    }
    return out;
  }

  async detectHosts() {
    // Exits 1 when any login is broken, but still prints every host. A gh from before
    // `auth status --json` (old distribution packages) rejects the flag: too old, not logged out.
    const r = await exec(this.gh, ["auth", "status", "--json", "hosts"]).catch(() => null);
    this.ghOld = /unknown flag: --json/i.test(r?.stderr ?? "");
    const hosts = core.parseAuthStatus(r?.stdout ?? "");
    return hosts.length ? hosts : null;
  }

  // Removes job folders and payload files nothing refers to any more. Recent ones are left
  // alone: another window may have just started them.
  async cleanupJobs() {
    const names = await fs.readdir(this.paths.jobs).catch(async () => {
      const r = await this.posix('ls -1 "$1"', [this.paths.jobs]).catch(() => null);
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

  // What ranking needs: the person's login on each host, and the config.
  get laneCtx() {
    return { meOf: (host) => this.hosts?.find((x) => x.host === host)?.login ?? null, config: this.config };
  }

  // The lanes and their counts, worked out once per change (and once a minute, since waiting
  // times move PRs too) instead of on every draw.
  lanes() {
    const stamp = `${this.rev}|${Math.floor(Date.now() / 60000)}`;
    if (this.laneCache?.stamp !== stamp) {
      const lanes = core.laneEntries(this.state, this.laneCtx);
      const counts = { now: lanes.now.length, next: lanes.next.length, later: lanes.later.length + lanes.bots.length, done: lanes.done.length,
        reviewing: Object.values(this.state.prs).filter((e) => e.status === STATUS.REVIEWING).length };
      this.laneCache = { stamp, lanes, counts };
    }
    return this.laneCache.lanes;
  }

  counts() { this.lanes(); return this.laneCache.counts; }

  updateBadge() {
    // The Dock counts what needs the person now, not every request.
    const n = this.counts().now;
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
      if (Object.values(this.state.prs).some((e) => e.status === STATUS.REVIEWING || e.asking)) cx.spawn(async () => this.checkJobs());
    }
    if (now - this.detectedAt >= DETECT_MS) cx.spawn(async () => this.detect());
    else if (now < this.setupUntil && now - this.detectedAt >= SETUP_CHECK_MS) {
      cx.spawn(async () => {
        const could = this.canPoll;
        await this.detect(true);
        // Done once nothing the setup tab works on is missing any more.
        const open = this.setupProblems().filter((p) => ["gh", "gh_old", "gh_login", "sh", "git"].includes(p));
        if (!open.length) this.setupUntil = 0;
        // The list, as soon as gh and its login are there (once, not every check).
        if (!could && this.canPoll) this.refresh();
      });
    }
    if (this.queue.length) this.drainQueue();
  }

  // ---- Polling ----

  async poll() {
    if (this.polling) return;
    this.polling = true;
    this.changed();
    try {
      await this.load();
      await this.reloadConfig();
      if (!this.hosts || !this.tools) await this.detect(true);
      // Without gh or a login the setup card says what to do; no cryptic poll error beside it.
      if (!this.canPoll) {
        if (this.state.lastError) this.setState({ ...this.state, lastError: null });
        return;
      }
      const hosts = core.searchHosts(this.config, this.hosts);
      const results = await Promise.all(hosts.map((host) => this.searchHost(host)));
      const failedHosts = hosts.filter((_h, i) => results[i].error);
      this.hostErrors = Object.fromEntries(hosts.map((h, i) => [h, results[i].error]).filter(([, e]) => e));
      if (failedHosts.length === hosts.length) throw new Error(results.map((r, i) => `${hosts[i]}: ${r.error}`).join("; "));
      // The PRs you reviewed or commented on, where new commits came after you (GitHub no longer
      // asks you once you reviewed). A failed follow-up search keeps that host's follow-ups.
      const queries = core.followupQueries(this.config);
      const later = (await Promise.all(hosts.map((host, i) => (results[i].error ? [] : Promise.all(queries.map((q) => this.searchHost(host, q)))))))
        .map((list) => ({ prs: list.flatMap((r) => r.prs ?? []), error: list.find((r) => r.error)?.error ?? null }));
      const followupFailed = hosts.filter((_h, i) => later[i]?.error);
      for (const [i, r] of later.entries()) if (r.error) console.log(`${core.MOD}: follow-up search on ${hosts[i]} failed: ${r.error}`);
      // A rate limit on any host slows every poll down until a clean one.
      const limited = [...results, ...later].some((r) => core.rateLimited(r.error));
      this.backoff = limited ? Math.min(MAX_BACKOFF, this.backoff * 2) : 1;
      const followups = later.flatMap((r, i) => core.followUps(r.prs ?? [], this.laneCtx.meOf(hosts[i])));
      const prs = core.withFollowUps(results.flatMap((r) => r.prs ?? []), followups);
      const seen = results.flatMap((r) => r.seen ?? r.prs ?? []);
      const session = await this.session();
      // Without the baseline, the very first poll would toast every open PR.
      const quiet = this.state.lastPollAt === null && !this.config.only_new_since_start;
      const before = new Set(Object.keys(this.state.prs));
      const { state, events } = core.reconcile(this.state, prs, Date.now(), this.config, session, { hosts, failedHosts, seen, followupFailed });
      for (const key of before) if (!state.prs[key]) this.dropJob(this.state.prs[key]);
      this.setState(state);
      if (!quiet) this.announce(events);
      await this.checkClosed(hosts.filter((h) => !failedHosts.includes(h)));
      if (this.config.auto_review) this.autoReview();
    } catch (e) {
      const message = String(e.message ?? e);
      if (core.rateLimited(message)) this.backoff = Math.min(MAX_BACKOFF, this.backoff * 2);
      this.setState({ ...this.state, lastError: { message, at: Date.now() } });
    } finally {
      this.polling = false;
      // Hidden windows poll at a third of the pace: the Dock badge still follows.
      const slow = appWindow()?.visible === false ? 3 : 1;
      this.nextPollAt = Date.now() + this.config.poll_interval_seconds * 1000 * slow * this.backoff;
      this.changed();
    }
  }

  refresh() { this.nextPollAt = 0; this.changed(); }

  // When the next poll runs while GitHub rate-limits: for the status line.
  get rateLimitedUntil() { return this.backoff > 1 ? this.nextPollAt : null; }

  // One host's review requests. A host that does not know an owner from the repo rules
  // rejects the whole search, so a failed qualified search is tried again plain and filtered
  // here. A host whose schema lacks a field of the rich query (an older GitHub Enterprise) gets
  // the basic one from then on: its PRs rank by less.
  async searchHost(host, base = this.config.search_query) {
    const once = async (plain) => {
      const rich = !this.basicHosts.has(host);
      // Follow-ups need the rich query (whose review was on which commit): a basic host has none.
      if (!rich && base !== this.config.search_query) return { prs: [], seen: [] };
      const r = await exec(this.gh, core.searchArgs(this.config, host, plain, rich, base), { timeout: 60000 });
      if (r.code !== 0) {
        let message = lastLine(r.stderr) || `gh exited with ${r.code}`;
        try { message = JSON.parse(r.stdout).errors?.map((e) => e.message).join("; ") || message; } catch { /* not JSON */ }
        if (rich && core.schemaRejected(message)) { this.basicHosts.add(host); return once(plain); }
        throw new Error(message);
      }
      return core.searchResults(r.stdout, this.config, host);
    };
    try {
      return await once(false);
    } catch (e) {
      const qualified = core.effectiveQuery(this.config, false, base).query !== core.effectiveQuery(this.config, true, base).query;
      if (qualified) {
        try { return await once(true); } catch (e2) { return { error: String(e2.message ?? e2) }; }
      }
      return { error: String(e.message ?? e) };
    }
  }

  // Names the running Herdr app, so "since start" survives the panel reloading but not a restart.
  // The app is the parent of what exec starts; its pid and start time identify it. The result is
  // kept on globalThis, which lives as long as the app's script runtime.
  async session() {
    if (globalThis[SESSION]) return globalThis[SESSION];
    const r = await this.posix('echo "$PPID $(ps -o lstart= -p "$PPID")"').catch(() => null);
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

  // Every few minutes: PRs you wrote, reviewed or commented on that were merged or closed since
  // the last look (the first look reaches back a day, quietly). They are listed for
  // done_retention_hours, and new ones toast.
  async checkClosed(hosts) {
    const now = Date.now();
    if (now < (this.nextClosedAt ?? 0) || !hosts.length) return;
    this.nextClosedAt = now + CLOSED_EVERY_MS;
    const checked = this.state.closedCheckedAt;
    const since = checked ? checked - CLOSED_OVERLAP_MS : now - 24 * 3600000;
    const items = [];
    for (const host of hosts) {
      const r = await exec(this.gh, core.closedArgs(host, since), { timeout: 60000 }).catch((e) => ({ code: 1, stderr: String(e) }));
      try {
        if (r.code !== 0) throw new Error(lastLine(r.stderr) || `gh exited with ${r.code}`);
        items.push(...core.closedResults(r.stdout, this.config, host));
      } catch (e) {
        console.log(`${core.MOD}: closed PRs on ${host} not read: ${e.message ?? e}`);
      }
    }
    const { closed, fresh } = core.mergeClosed(this.state.closed, items, now, this.config.done_retention_hours * 3600000);
    // A PR you finished here that is merged or closed now is listed under Closed, not Done too.
    const prs = Object.fromEntries(Object.entries(this.state.prs).filter(([key, e]) => !(closed[key] && e.status === STATUS.DONE)));
    for (const key of Object.keys(this.state.prs)) if (!prs[key]) this.dropJob(this.state.prs[key]);
    this.setState({ ...this.state, prs, closed, closedCheckedAt: now });
    if (checked) this.announceClosed(fresh);
  }

  // A merged or closed PR of yours always toasts; one you reviewed or commented on unless a bot
  // wrote it. Several at once: one toast.
  announceClosed(fresh) {
    const list = fresh.filter((c) => c.why === "authored" || !c.bot);
    if (!this.config.notifications || !list.length) return;
    const t = this.t, action = { name: `${core.MOD}.closed` };
    const line = (c) => `${c.key}: ${c.title}`;
    if (list.length === 1) notify({ title: t.toast_closed(list[0]), body: line(list[0]), level: list[0].merged ? "success" : "info", action });
    else notify({ title: t.toast_closed_n(list.length), body: list.slice(0, 3).map(line).join("\n"), level: "info", action });
  }

  // Toasts only for what is worth an interruption: a new request asked of you (or your team, and
  // not from a bot), and new commits on a PR you reviewed. A renovate update stays quiet.
  announce(events) {
    if (!this.config.notifications || !events.length) return;
    const t = this.t, ctx = this.laneCtx;
    const lane = (e) => core.priorityOf(e, { ...ctx, me: ctx.meOf(e.pr.host ?? core.hostOf(e.pr.url)) }).lane;
    const fresh = events.filter((e) => e.type === "new").map((e) => this.state.prs[e.key])
      .filter((e) => e && !core.isBot(e.pr, this.config) && ["now", "next"].includes(lane(e)));
    const updated = events.filter((e) => e.type === "updated").map((e) => this.state.prs[e.key])
      .filter((e) => e && lane(e) === "now");
    // A click on the toast opens the (first) PR it names.
    const action = { name: `${core.MOD}.show` };
    const first = fresh[0] ?? updated[0];
    if (first) this.toastKey = first.key;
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
      if (core.isBot(entry.pr, this.config)) continue; // dependency updates: "Review all", by hand
      // Code from a company host goes to the agent only after the person said so once.
      if (!core.reviewAllowed(this.config, entry.pr.host ?? core.hostOf(entry.pr.url))) continue;
      this.startReview(entry.key);
      room--;
    }
  }

  // "Review all": queues the PRs and starts them as room frees up (max_parallel_reviews).
  reviewAll(keys) {
    const fresh = keys.filter((k) => !this.queue.includes(k) && this.state.prs[k]?.status === STATUS.NEW_OR_UPDATED);
    this.queue.push(...fresh);
    this.changed();
  }

  drainQueue() {
    if (!this.queue.length) return;
    let room = this.config.max_parallel_reviews - Object.values(this.state.prs).filter((e) => e.status === STATUS.REVIEWING).length
      - Object.values(this.busy).filter((b) => b === "starting").length;
    let started = 0;
    while (room > 0 && this.queue.length) {
      const key = this.queue.shift();
      const e = this.state.prs[key];
      if (!e || e.status !== STATUS.NEW_OR_UPDATED || this.busy[key]) continue;
      if (!core.reviewAllowed(this.config, e.pr.host ?? core.hostOf(e.pr.url))) continue;
      this.startReview(key);
      room--;
      started++;
    }
    if (started) this.changed();
  }

  // ---- Reviews ----

  // A PR you reviewed before (here or on GitHub), with commits since: writes your earlier review
  // (previous.json, previous-paths.txt) and, when the branch only grew since, the changes since
  // (interdiff.patch) into the job folder. Returns what the review records about it, or null for
  // a first review. A lookup that fails makes a first review, not a failed one.
  async followUpFiles(entry, dir) {
    const pr = entry.pr, host = pr.host ?? core.hostOf(pr.url);
    const me = this.laneCtx.meOf(host);
    if (!me) return null;
    const gh = (args) => exec(this.gh, args, { timeout: 30000 });
    let previous;
    try {
      const r = await gh(core.previousArgs(pr));
      if (r.code !== 0) throw new Error(lastLine(r.stderr) || `gh exited with ${r.code}`);
      previous = core.previousReview(r.stdout, me);
    } catch (e) {
      console.log(`${core.MOD}: ${entry.key}: earlier review not read, reviewing in full: ${e.message ?? e}`);
      return null;
    }
    if (!previous) return null;
    await writeTextFile(`${dir}/previous.json`, JSON.stringify(previous, null, 2), null);
    await writeTextFile(`${dir}/previous-paths.txt`, `${[...new Set(previous.threads.map((th) => th.path).filter(Boolean))].join("\n")}\n`, null);
    // Only a branch that grew from the reviewed commit has a clean "since then" diff.
    const compare = `repos/${pr.repo}/compare/${previous.since}...${pr.headRefOid}`;
    let interdiff = "rewritten";
    const status = await gh(["api", "--hostname", host, compare, "--jq", ".status"]).catch(() => null);
    if (status?.code === 0 && status.stdout.trim() === "ahead") {
      const d = await gh(["api", "--hostname", host, "-H", "Accept: application/vnd.github.diff", compare]).catch(() => null);
      if (d?.code === 0 && d.stdout.trim()) {
        await writeTextFile(`${dir}/interdiff.patch`, d.stdout, null);
        interdiff = "yes";
      }
    }
    return { since: previous.since, sinceAt: previous.sinceAt, threads: previous.threads.length, interdiff };
  }

  async startReview(key) {
    const entry = this.state.prs[key];
    if (!entry || entry.status === STATUS.REVIEWING || this.busy[key]) return;
    if (!core.reviewAllowed(this.config, entry.pr.host ?? core.hostOf(entry.pr.url))) return;
    this.busy[key] = "starting";
    this.changed();
    try {
      await this.load();
      const dir = `${this.paths.jobs}/${core.safeKey(key)}-${Date.now()}`;
      await fs.mkdir(dir, { recursive: true });
      const template = await this.promptTemplate();
      const c = this.config;
      const boundary = core.newBoundary();
      await writeTextFile(`${dir}/boundary`, boundary, null);
      const schema = `${dir}/schema.json`;
      // With review_context "repo" the worker checks the PR's head out into <dir>/src and the
      // agent may read it; a failed checkout falls back to the diff.
      const clone = c.review_context === "repo" ? core.cloneUrl(entry.pr.url) : null;
      const checkout = clone ? `${dir}/${core.CHECKOUT_DIR}` : null;
      // Reviewed before, with commits since: a follow-up of that review (see followUpFiles).
      const followup = await this.followUpFiles(entry, dir);
      const reviewSchema = followup ? core.FOLLOWUP_SCHEMA : core.REVIEW_SCHEMA;
      const argv = core.agentArgv(c, schema, reviewSchema, checkout);
      await writeTextFile(schema, JSON.stringify(reviewSchema, null, 2), null);
      await this.agentFiles(dir, checkout);
      await writeTextFile(`${dir}/instructions.md`, core.buildPrompt(c, template, checkout, boundary, Boolean(followup)), null);
      const worker = [this.paths.worker, dir, entry.pr.url, this.gh, String(Math.round(c.max_diff_kb * 1024)), clone ?? "-", ...argv];
      const terminal = await this.launch(dir, worker);
      const current = this.state.prs[key] ?? entry;
      this.patchEntry(key, {
        status: STATUS.REVIEWING,
        older: false, // working on it brings it up
        error: null,
        job: {
          dir, terminal, startedAt: Date.now(), oid: current.pr.headRefOid, prevStatus: current.status, boundary,
          agent: core.agentLabel(c), model: core.agentModel(c),
          instructions: { standing: Boolean(c.review_instructions.trim()) },
          followup,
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

  // The person agreed that PR code from this host may go to the agent's provider.
  async allowReviewHost(host, allow = true) {
    const h = String(host ?? "").toLowerCase();
    if (!h || h === core.DEFAULT_HOST) return;
    const rest = this.config.review_hosts.filter((x) => x !== h);
    await this.setConfig({ review_hosts: allow ? [...rest, h] : rest });
  }

  // Runs the worker in a herdr-core terminal: it outlives the panel and the window, can be
  // stopped with `hc kill`, and is gone once it exits (--rm). Without a usable core it falls
  // back to a detached process (an `exec` would end with this copy and is capped at 10 minutes).
  async launch(dir, worker) {
    const name = `prc-${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
    const r = await hc(["run", "--bg", "--json", "--no-parent", "--rm", "--name", name, "--cwd", dir, "--", this.sh, ...worker]).catch((e) => ({ code: 1, stderr: String(e) }));
    if (r.code === 0) {
      try { return JSON.parse(r.stdout).address ?? name; } catch { return name; }
    }
    console.log(`${core.MOD}: hc run failed (${lastLine(r.stderr)}), starting the worker detached`);
    const d = await exec(this.sh, ["-c", 'nohup sh "$0" "$@" </dev/null >/dev/null 2>&1 &', ...worker]);
    if (d.code !== 0) throw new Error(lastLine(d.stderr) || "could not start the review worker");
    return null;
  }

  // OpenCode reads its reviewer agent from opencode.json in the run's folder: with a checkout it
  // may read that, without one nothing.
  async agentFiles(dir, checkout = null) {
    if (this.config.agent !== "opencode") return;
    await writeTextFile(`${dir}/opencode.json`, JSON.stringify(core.opencodeConfig(checkout), null, 2), null).catch(() => {});
  }

  async promptTemplate() {
    const file = this.config.review_prompt_file;
    const path = !file ? this.paths.prompt : file.startsWith("/") ? file : file.startsWith("~/") ? home() + file.slice(1) : `${this.base}/${file}`;
    return readMaybe(path);
  }

  // A worker writes its `code` file last: watching the jobs folder picks results up at once
  // instead of on the next timer check (which stays as the fallback). One watch per Hub; it ends
  // when the copy that started it closes, and the next copy's init starts it again.
  async watchJobs() {
    if (this.watching) return;
    this.watching = true;
    try {
      await this.load();
      for (;;) {
        const changed = await watchFolder(this.paths.jobs);
        if (!changed.length) return;
        if (changed.some((p) => p === this.paths.jobs || /(^|\/|\.)code$/.test(p))) this.nextJobCheckAt = 0;
      }
    } catch (e) {
      console.log(`${core.MOD}: watching the jobs folder failed, checking on the timer: ${e}`);
    } finally {
      this.watching = false;
    }
  }

  async checkJobs() {
    for (const entry of Object.values(this.state.prs)) {
      if (entry.asking) {
        try { await this.checkAsk(entry); }
        catch (e) { this.answer(entry.key, { error: String(e.message ?? e) }); }
      }
      if (entry.status !== STATUS.REVIEWING || !entry.job) continue;
      try { await this.checkJob(entry); }
      catch (e) { this.failJob(entry.key, String(e.message ?? e)); }
    }
  }

  // A failed run in words, when the agent said why (a cost or turn limit, its own error).
  failureText(agent, failure) {
    if (!failure) return null;
    if (failure.kind === "budget") return this.t.err_budget(failure.cost, this.config.max_review_cost_usd);
    if (failure.kind === "turns") return this.t.err_turns(agent);
    if (failure.kind === "format") return this.t.err_format(agent, failure.cost);
    return `${agent}: ${failure.message}`;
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
        const alive = pid && (await this.posix('kill -0 "$1"', [pid]).catch(() => ({ code: 1 }))).code === 0;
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
      const out = reason ? "" : await readMaybe(`${dir}/agent.out`);
      const failure = reason ? null : this.failureText(agent, core.agentFailure(out ?? ""));
      const message = failure ?? [reason ? this.t.err_worker[reason] : `${agent} exited with ${status}`, lastLine(err) || lastLine(out)].filter(Boolean).join(": ");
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
    // Whether the agent could read the PR's files (questions about the review may too).
    const checkout = (await readMaybe(`${dir}/checkout`))?.trim() === "yes" ? `${dir}/${core.CHECKOUT_DIR}` : null;
    const current = this.state.prs[entry.key];
    if (!current) return;
    const oid = entry.job.oid;
    const stale = current.pr.headRefOid !== oid;
    // A follow-up: your earlier comments, each with the agent's verdict.
    const followup = entry.job.followup ?? null;
    let previous = null;
    if (followup) {
      try { previous = core.mergePrevious(JSON.parse((await readMaybe(`${dir}/previous.json`)) || "{}"), review.previous_comments); } catch { previous = null; }
    }
    const { previous_comments: _verdicts, ...reviewed } = anchored;
    const result = {
      ...reviewed,
      followup,
      previous,
      oid,
      at: Date.now(),
      dir,
      stale,
      checkout,
      boundary: entry.job.boundary ?? "",
      cost: core.agentCost(text),
      agent: entry.job.agent ?? null,
      // Claude Code reports the models it used; the first is the one that answered.
      model: Object.keys(envelope?.modelUsage ?? {})[0] ?? entry.job.model ?? null,
      instructions: entry.job.instructions ?? null,
      selected: core.initialSelection(anchored, this.config),
    };
    const next = stale ? STATUS.NEW_OR_UPDATED : review.approvable ? STATUS.READY_APPROVABLE : STATUS.READY_CHANGES_NEEDED;
    const old = current.review?.dir;
    // Questions belong to the review they asked about.
    this.patchEntry(entry.key, { status: next, review: result, job: null, error: null, chat: [], asking: null });
    if (old && old !== dir) this.removeDir(old);
    if (this.config.notifications) {
      this.toastKey = entry.key;
      notify({ title: this.t.toast_review_done(review.approvable), body: `${entry.key}: ${current.pr.title}`, level: review.approvable ? "success" : "warning", action: { name: `${core.MOD}.show` } });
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
    const pid = (await readMaybe(`${job.dir}/${job.pidFile ?? "pid"}`))?.trim();
    if (pid) await this.posix('pkill -TERM -P "$1" 2>/dev/null; kill -TERM "$1" 2>/dev/null; true', [pid]).catch(() => {});
  }

  // The person stopped a running review: the agent goes and the PR is as it was before, with no
  // error and no toast.
  async stopReview(key) {
    const entry = this.state.prs[key];
    if (!entry?.job || entry.status !== STATUS.REVIEWING) return;
    const job = entry.job, prev = job.prevStatus;
    const back = (entry.review || entry.done) && prev && prev !== STATUS.REVIEWING ? prev : STATUS.NEW_OR_UPDATED;
    this.patchEntry(key, { status: back, job: null });
    await this.killJob(job);
    this.removeDir(job.dir);
  }

  dropJob(entry) {
    if (!entry) return;
    if (entry.asking) this.killJob(entry.asking);
    if (entry.job?.dir) this.killJob(entry.job).then(() => this.removeDir(entry.job.dir));
    if (entry.review?.dir) this.removeDir(entry.review.dir);
    delete this.bodies[entry.key];
  }

  removeDir(dir) {
    if (!core.insideDir(dir, this.paths.jobs)) return;
    delete this.diffs[dir];
    this.posix('rm -rf "$1"', [dir]).catch(() => {});
  }

  toggleComment(key, id) {
    this.patchEntry(key, (e) => e.review ? { review: { ...e.review, selected: { ...e.review.selected, [id]: !e.review.selected?.[id] } } } : {});
  }

  // The person's own wording of a suggested comment ("overall": the overall comment).
  editComment(key, id, body) {
    const text = String(body ?? "").trim();
    this.patchEntry(key, (e) => {
      if (!e.review) return {};
      if (id === "overall") return { review: { ...e.review, overall_comment: text, overall_edited: true } };
      if (!text) return {};
      return { review: { ...e.review, inline_comments: e.review.inline_comments.map((c) => (c.id === id && c.body !== text ? { ...c, body: text, edited: true } : c)) } };
    });
  }

  // Drops the suggested change of a comment, keeping its text.
  dropSuggestion(key, id) {
    this.patchEntry(key, (e) => e.review ? { review: { ...e.review, inline_comments: e.review.inline_comments.map((c) => (c.id === id ? { ...c, suggestion: null, edited: true } : c)) } } : {});
  }

  // Ticks every suggested comment, or none.
  selectAll(key, on) {
    this.patchEntry(key, (e) => e.review ? { review: { ...e.review, selected: Object.fromEntries(e.review.inline_comments.map((c) => [c.id, on])) } } : {});
  }

  // The review's diff, indexed per file, for the code under each comment. Read once per review.
  diffOf(entry) {
    const dir = entry?.review?.dir;
    if (!dir) return null;
    if (dir in this.diffs) return this.diffs[dir];
    this.diffs[dir] = null;
    readMaybe(`${dir}/diff.patch`).then((text) => {
      if (text) { this.diffs[dir] = core.diffIndex(text); this.changed(); }
    });
    return null;
  }

  selectedComments(entry) {
    const r = entry.review;
    return r ? r.inline_comments.filter((c) => r.selected?.[c.id]) : [];
  }

  // Loads the PR description each time a detail page opens; the last one shows meanwhile.
  async fetchBody(key) {
    const entry = this.state.prs[key];
    if (!entry || this.fetchingBody.has(key)) return;
    this.fetchingBody.add(key);
    if (!(key in this.bodies)) this.bodies[key] = null;
    try {
      const r = await exec(this.gh, ["pr", "view", entry.pr.url, "--json", "body"], GH_TIMEOUT).catch(() => null);
      try { this.bodies[key] = r?.code === 0 ? JSON.parse(r.stdout).body ?? "" : this.bodies[key] ?? ""; } catch { this.bodies[key] ??= ""; }
    } finally {
      this.fetchingBody.delete(key);
    }
    this.changed();
  }

  // ---- Posting ----

  // kind: "approve" | "comment" | "request_changes" | "draft" (a pending review, finished on GitHub)
  async submit(key, kind) {
    const entry = this.state.prs[key];
    if (!entry?.review || this.busy[key] || !(kind in core.REVIEW_EVENTS)) return;
    const t = this.t, gh = this.gh, review = entry.review;
    this.busy[key] = "posting";
    this.changed();
    try {
      const head = await exec(gh, ["pr", "view", entry.pr.url, "--json", "headRefOid"], GH_TIMEOUT);
      if (head.code !== 0) throw new Error(lastLine(head.stderr) || "gh pr view failed");
      if (JSON.parse(head.stdout).headRefOid !== review.oid) {
        this.patchEntry(key, (e) => ({ status: STATUS.NEW_OR_UPDATED, review: { ...e.review, stale: true } }));
        throw new Error(t.err_head_moved);
      }
      const comments = this.selectedComments(entry);
      const body = review.overall_comment;
      if ((kind === "comment" || kind === "draft") && !body && comments.length === 0) throw new Error(t.err_nothing);
      // GitHub requires a body for COMMENT and REQUEST_CHANGES reviews, even when inline comments
      // carry the content.
      const needsBody = kind === "comment" || kind === "request_changes";
      const fallback = needsBody && !body ? strings("en").review_body_fallback : body;
      // Every post, an approval too, is pinned to the reviewed commit.
      const args = { event: core.REVIEW_EVENTS[kind], body: fallback, comments, commitId: review.oid };
      let folded = comments.filter((c) => !c.anchored).length;
      let r = await this.postReview(entry, core.reviewPayload(args, this.config));
      if (r.code !== 0 && core.anchorRejected(r.stderr + r.stdout) && comments.some((c) => c.anchored)) {
        // GitHub refused an anchor: post everything as one review body instead.
        folded = comments.length;
        r = await this.postReview(entry, core.foldedPayload(args, this.config));
      }
      if (r.code !== 0) throw new Error(core.pendingReviewExists(r.stderr + r.stdout) ? t.err_pending_review : this.ghMessage(r));
      const action = { approve: "approved", comment: "commented", request_changes: "changes_requested", draft: "drafted" }[kind];
      this.patchEntry(key, { status: STATUS.DONE, done: { action, at: Date.now(), oid: review.oid, comments: comments.length, folded }, error: null, postError: null });
      this.say(`${t.toast_posted(action)}: ${key}${folded ? ` · ${t.folded_note(folded)}` : ""}`, "success");
      if (this.config.notifications) notify({ title: t.toast_posted(action), body: `${key}: ${entry.pr.title}`, level: "success" });
      // A pending review is finished on GitHub: open it there.
      if (kind === "draft") this.openUrl(`${entry.pr.url}/files`);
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
      const host = entry.pr.host ?? core.hostOf(entry.pr.url);
      return await exec(this.gh, ["api", "--hostname", host, "-X", "POST", `repos/${entry.pr.repo}/pulls/${entry.pr.number}/reviews`, "--input", file], GH_TIMEOUT);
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

  // ---- Questions about a review ----

  // Asks the agent about the finished review, in the background like a review. The answer
  // lands in entry.chat.
  async ask(key, question) {
    const entry = this.state.prs[key];
    const text = String(question ?? "").trim();
    const dir = entry?.review?.dir;
    if (!entry || !text || !dir || entry.asking) return;
    const n = (entry.chat ?? []).length;
    const name = `ask-${n}-${Date.now()}`;
    this.patchEntry(key, (e) => ({ chat: [...(e.chat ?? []), { role: "user", text, at: Date.now() }] }));
    try {
      const c = this.config;
      const [metadata, annotated] = await Promise.all([readMaybe(`${dir}/pr.json`), readMaybe(`${dir}/diff.annotated`)]);
      const max = Math.round(c.max_diff_kb * 1024);
      const diff = annotated && annotated.length > max ? `${annotated.slice(0, max)}\n[truncated]` : annotated;
      const checkout = entry.review.checkout ?? null;
      const boundary = entry.review.boundary || core.newBoundary();
      await writeTextFile(`${dir}/${name}.prompt`, core.chatPrompt(c, { entry: this.state.prs[key], metadata, diff, question: text, checkout, boundary }), null);
      const schema = `${dir}/${name}.schema.json`;
      await writeTextFile(schema, JSON.stringify(core.CHAT_SCHEMA, null, 2), null);
      await this.agentFiles(dir, checkout);
      const terminal = await this.launch(dir, [this.paths.asker, dir, name, ...core.agentArgv(c, schema, core.CHAT_SCHEMA, checkout)]);
      this.patchEntry(key, { asking: { dir: `${dir}`, name, terminal, startedAt: Date.now(), agent: core.agentLabel(c) } });
    } catch (e) {
      this.answer(key, { error: String(e.message ?? e) });
    }
  }

  async checkAsk(entry) {
    const { dir, name, startedAt } = entry.asking;
    const code = await readMaybe(`${dir}/${name}.code`);
    if (code === null || code.trim() === "") {
      const age = Date.now() - startedAt;
      if (age > this.config.review_timeout_minutes * 60000) {
        await this.killJob({ ...entry.asking, dir, pidFile: `${name}.pid` });
        this.answer(entry.key, { error: this.t.err_timeout });
      } else if (age > ORPHAN_GRACE_MS) {
        const pid = (await readMaybe(`${dir}/${name}.pid`))?.trim();
        const alive = pid && (await this.posix('kill -0 "$1"', [pid]).catch(() => ({ code: 1 }))).code === 0;
        if (!alive && !(await readMaybe(`${dir}/${name}.code`))) this.answer(entry.key, { error: "the agent stopped unexpectedly" });
      }
      return;
    }
    const out = await readMaybe(`${dir}/${name}.out`);
    if (Number(code.trim()) !== 0) {
      const failure = this.failureText(entry.asking.agent, core.agentFailure(out ?? ""));
      if (failure) return this.answer(entry.key, { error: failure });
      const err = lastLine(await readMaybe(`${dir}/${name}.err`)) || lastLine(out);
      return this.answer(entry.key, { error: `${entry.asking.agent} exited with ${code.trim()}${err ? `: ${err}` : ""}` });
    }
    let reply;
    try { reply = core.parseChatOutput(out ?? ""); } catch (e) { return this.answer(entry.key, { error: String(e.message ?? e) }); }
    // New and reworded comments go into the review's suggestions, anchored against the diff.
    let changes = null;
    const current = this.state.prs[entry.key];
    if (current?.review && (reply.new_comments.length || reply.updated_comments.length)) {
      const diff = await readMaybe(`${dir}/diff.patch`);
      const merged = core.mergeChatComments(current.review, reply, diff, this.config);
      if (merged.added || merged.updated) {
        this.patchEntry(entry.key, { review: merged.review });
        changes = { added: merged.added, updated: merged.updated };
      }
    }
    this.answer(entry.key, { text: reply.answer || "…", cost: core.agentCost(out ?? ""), changes });
  }

  answer(key, { text = null, error = null, cost = null, changes = null }) {
    const entry = this.state.prs[key];
    if (!entry) return;
    const agent = entry.asking?.agent ?? core.agentLabel(this.config);
    const message = error ? { role: "agent", agent, error: true, text: error, at: Date.now() } : { role: "agent", agent, text, cost, changes, at: Date.now() };
    this.patchEntry(key, (e) => ({ asking: null, chat: [...(e.chat ?? []), message] }));
  }

  openUrl(url) {
    const opener = appWindow()?.platform === "linux" ? "xdg-open" : appWindow()?.platform === "windows" ? "explorer" : "open";
    exec(opener, [url]).catch(() => {});
  }
}
