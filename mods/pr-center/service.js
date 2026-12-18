// The PR Center's engine: config and state files, the GitHub poller, review jobs and
// posting reviews. One Hub per source version is shared by every copy of the view; one copy at a
// time leads (polls and watches jobs), the others only draw.
import { exec, hc, knownAgents, readTextFile, writeTextFile, appHome, home, notify, setBadge, run, watchFolder, window as appWindow } from "herdr";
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
const LOGIN_FIX_MS = 5 * 60000; // after "Refresh login": quick polls this long
const CLOSED_EVERY_MS = 5 * 60000; // how often closed PRs you were part of are looked for
const MINE_EVERY_MS = 90000; // how often your own open PRs are looked at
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
      checkout: `${appHome()}/mods/${core.MOD}/bin/checkout.sh`,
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
    this.views = new Map(); // copy -> { page, collapsed, at }: see working
    this.checking = new Set(); // keys whose checks are being searched (runChecks)
    this.draftCount = 0; // drafts the last search found, shown or not
    this.loginFixAt = 0; // when "Refresh login" was started
    this.defaultBranches = new Map(); // repoId -> default branch (defaultBranch)
    this.verifyStarting = new Set(); // keys whose check in the repository is starting (startVerify)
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
    this.agentLogin = await this.detectAgentLogin(agents);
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
    if (!this.tools.git) out.push("git");
    // The agent that reviews is the chosen one: another one being installed does not help.
    if (c.agent === "command") { if (!c.agent_command?.length) out.push("agent"); }
    else if (!Object.values(this.agents).some(Boolean)) out.push("agent");
    else if (this.agents[c.agent] === false) out.push("agent_selected");
    // Its status says it is not logged in: reviews would fail (a warning, see detectAgentLogin).
    else if (this.agentLogin?.agent === c.agent && this.agentLogin.ok === false) out.push("agent_login");
    return out;
  }

  // Whether the chosen agent is logged in, by its own status command (free, at most 15 s):
  // { agent, ok } with ok true, false or null (unknown). Not asked when it is not installed.
  async detectAgentLogin(agents) {
    const agent = this.config.agent, how = core.AGENT_LOGIN[agent];
    if (!how || !agents?.[agent]) return null;
    const command = this.config[core.PANEL_AGENTS.find((a) => a.id === agent)?.command] ?? agent;
    const r = await this.posix('PATH="$HOME/.local/bin:$HOME/.claude/local:$HOME/.opencode/bin:/opt/homebrew/bin:/usr/local/bin:$PATH" "$@"',
      [command, ...how.status], { timeout: 15000 }).catch(() => null);
    return { agent, ok: core.agentLoggedIn(agent, r) };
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
    return [this.sh, script, os.pm, ...items];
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

  release(copy) { if (this.leader === copy) this.leader = null; this.views.delete(copy); }

  // ---- Toasts ----

  // What each shown copy shows (main.js reports it on every draw).
  viewing(copy, view) { this.views.set(copy, { ...view, at: Date.now() }); }

  // Someone works in the panel: the window is active and a copy shows a PR or the settings,
  // expanded. A toast sits over the panel's bottom right, where its buttons are; the panel shows
  // what the toast would say anyway (the list, the header's count, the Dock).
  get working() {
    if (appWindow()?.active === false) return false;
    const now = Date.now();
    return [...this.views.values()].some((v) => !v.collapsed && v.page !== "list" && now - v.at < 5 * 60000);
  }

  // Every toast of the panel: none while notifications are off or someone works in the panel.
  toast(n) {
    if (!this.config.notifications || this.working) return null;
    return notify(n);
  }

  // Called every second by every copy; only the leader works.
  tick(copy, cx) {
    if (!this.claim(copy)) return;
    const now = Date.now();
    if (!this.polling && now >= this.nextPollAt) cx.spawn(async () => this.poll());
    if (now >= this.nextJobCheckAt) {
      this.nextJobCheckAt = now + JOB_CHECK_MS;
      if (Object.values(this.state.prs).some((e) => e.status === STATUS.REVIEWING || e.asking || e.verifying)) cx.spawn(async () => this.checkJobs());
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
      const errorHosts = hosts.filter((_h, i) => results[i].error);
      // A host whose answer had holes (SAML) updates what it returned and keeps the rest as it was.
      const failedHosts = hosts.filter((_h, i) => results[i].error || results[i].partial);
      // Which organizations hide them, from the PRs listed before that this answer lacks; a click
      // on the line opens where to grant single sign-on.
      const orgsOf = (i) => (results[i].partial?.saml ? core.hiddenOrgs(this.state, hosts[i], (results[i].seen ?? []).map((p) => p.key)) : []);
      const orgs = hosts.map((_h, i) => orgsOf(i));
      this.hostErrors = Object.fromEntries(hosts.map((h, i) => [h, results[i].error ?? (results[i].partial ? this.t.host_partial(results[i].partial.hidden, results[i].partial.saml, orgs[i]) : null)]).filter(([, e]) => e));
      this.hostHints = Object.fromEntries(hosts.map((h, i) => [h, results[i].partial ? (results[i].partial.saml ? this.t.host_saml_fix(h, orgs[i]) : results[i].partial.message) : null]).filter(([, e]) => e));
      this.hostFixUrls = Object.fromEntries(hosts.map((h, i) => [h, results[i].partial?.saml ? core.ssoUrl(h, orgs[i]) : null]).filter(([, u]) => u));
      if (errorHosts.length === hosts.length) throw new Error(results.map((r, i) => `${hosts[i]}: ${r.error}`).join("; "));
      // The PRs you reviewed or commented on, where new commits came after you (GitHub no longer
      // asks you once you reviewed). A failed follow-up search keeps that host's follow-ups.
      const queries = core.followupQueries(this.config);
      const later = (await Promise.all(hosts.map((host, i) => (results[i].error ? [] : Promise.all(queries.map((q) => this.searchHost(host, q)))))))
        .map((list) => ({ prs: list.flatMap((r) => r.prs ?? []), error: list.find((r) => r.error)?.error ?? null, partial: list.some((r) => r.partial) }));
      const followupFailed = hosts.filter((_h, i) => later[i]?.error || later[i]?.partial);
      for (const [i, r] of later.entries()) if (r.error) console.log(`${core.MOD}: follow-up search on ${hosts[i]} failed: ${r.error}`);
      // A rate limit on any host slows every poll down until a clean one.
      const limited = [...results, ...later].some((r) => core.rateLimited(r.error));
      this.backoff = limited ? Math.min(MAX_BACKOFF, this.backoff * 2) : 1;
      const followups = later.flatMap((r, i) => core.followUps(r.prs ?? [], this.laneCtx.meOf(hosts[i])));
      // Your own open PRs (My PRs), looked at less often: they join as entries of their own lane,
      // so they open like any PR and can be reviewed, out of every count. Only their own search
      // knows them, so between two (at most MINE_EVERY_MS, at once on Refresh) they show as last
      // seen: the section, its dot and the pills' dots may be that much behind GitHub.
      await this.checkMine(hosts.filter((h) => !errorHosts.includes(h)));
      const asked = core.withFollowUps(results.flatMap((r) => r.prs ?? []), followups);
      const keys = new Set(asked.map((pr) => pr.key));
      // The repo rules apply at once, not only from the next search of your PRs.
      const wanted = core.repoMatcher(this.config);
      // Always marked own: an entry kept from an older version (or a host whose search failed)
      // never joins the PRs asked of you.
      const prs = [...asked, ...Object.values(this.state.mine ?? {}).filter((m) => hosts.includes(m.host) && !keys.has(m.key) && wanted(m.repo)).map((m) => ({ ...m, own: true }))];
      const seen = results.flatMap((r) => r.seen ?? r.prs ?? []);
      // Drafts the search found, shown or not: the list's Drafts switch says how many.
      this.draftCount = seen.filter((pr) => pr.isDraft).length;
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
      // Right after "Refresh login" the next polls come quickly, so the PRs are back moments after
      // the person granted access.
      const fixing = Date.now() - this.loginFixAt < LOGIN_FIX_MS;
      this.nextPollAt = Date.now() + (fixing ? 15000 : this.config.poll_interval_seconds * 1000 * slow * this.backoff);
      this.changed();
    }
  }

  refresh() { this.nextPollAt = 0; this.nextMineAt = 0; this.changed(); }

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
        // Some PRs hidden by an organization's SAML single sign-on: use the others, keep those.
        const part = core.partialSearch(r.stdout);
        if (part) return { ...core.searchResults(JSON.stringify({ data: part.data }), this.config, host), partial: part };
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

  // Your own open PRs, for "My PRs": replaced per host; a host that fails keeps what it had. No
  // toasts (their lane is out of announce's): the section's count and dot say it.
  async checkMine(hosts) {
    const now = Date.now();
    if (!this.config.mine_query.trim()) {
      if (Object.keys(this.state.mine ?? {}).length) this.setState({ ...this.state, mine: {} });
      return;
    }
    if (now < (this.nextMineAt ?? 0) || !hosts.length) return;
    this.nextMineAt = now + MINE_EVERY_MS;
    this.mineNoThreads ??= new Set();
    const got = new Map();
    for (const host of hosts) {
      const once = async () => {
        const threads = !this.mineNoThreads.has(host);
        const r = await exec(this.gh, core.mineArgs(this.config, host, threads), { timeout: 60000 }).catch((e) => ({ code: 1, stderr: String(e) }));
        let message = r.code === 0 ? null : lastLine(r.stderr) || `gh exited with ${r.code}`;
        if (r.code !== 0) { try { message = JSON.parse(r.stdout).errors?.map((e) => e.message).join("; ") || message; } catch { /* not JSON */ } }
        if (message && threads && core.schemaRejected(message)) { this.mineNoThreads.add(host); return once(); }
        if (message) throw new Error(message);
        return core.mineResults(r.stdout, this.config, host, this.laneCtx.meOf(host));
      };
      try { got.set(host, await once()); } catch (e) { console.log(`${core.MOD}: your PRs on ${host} not read: ${e.message ?? e}`); }
    }
    const mine = Object.fromEntries(Object.entries(this.state.mine ?? {}).filter(([, m]) => !got.has(m.host)));
    for (const items of got.values()) for (const m of items) mine[m.key] = m;
    this.setState({ ...this.state, mine });
  }

  // A merged or closed PR of yours always toasts; one you reviewed or commented on unless a bot
  // wrote it. Several at once: one toast.
  announceClosed(fresh) {
    const list = fresh.filter((c) => c.why === "authored" || !c.bot);
    if (!this.config.notifications || !list.length) return;
    const t = this.t, action = { name: `${core.MOD}.closed` };
    const line = (c) => `${c.key}: ${c.title}`;
    if (list.length === 1) this.toast({ title: t.toast_closed(list[0]), body: line(list[0]), level: list[0].merged ? "success" : "info", action });
    else this.toast({ title: t.toast_closed_n(list.length), body: list.slice(0, 3).map(line).join("\n"), level: "info", action });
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
      this.toast({ title: t.toast_new_title(fresh.length), body: fresh.slice(0, 3).map((e) => `${e.key}: ${e.pr.title}`).join("\n"), level: "info", action });
    }
    if (updated.length) {
      this.toast({ title: t.toast_updated_title, body: updated.slice(0, 3).map((e) => `${e.key}: ${e.pr.title}`).join("\n"), level: "info", action });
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
      if (entry.pr.own) continue; // your own PR: a pre-review on your click only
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
  // `answer`: what reviewThreadsOf fetched (null when that failed).
  async followUpFiles(entry, dir, answer) {
    const pr = entry.pr, host = pr.host ?? core.hostOf(pr.url);
    const me = this.laneCtx.meOf(host);
    if (!me || !answer) return null;
    const gh = (args) => exec(this.gh, args, GH_TIMEOUT);
    let previous;
    try {
      previous = core.previousReview(answer, me);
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

  // Notes a run's cost (null: the agent reported none) for the settings' "last 7 days".
  spend(kind, cost, key = null) {
    this.setState({ ...this.state, costs: core.addCost(this.state.costs, { kind, cost, key }) });
  }

  // The repository's guides a review had (guides.found: "<guides> <skills>"); null without.
  async guidesIn(dir) {
    const [docs, skills] = String((await readMaybe(`${dir}/guides.found`)) ?? "").trim().split(/\s+/).map(Number);
    return docs > 0 || skills > 0 ? { docs: docs || 0, skills: skills || 0 } : null;
  }

  // The open threads a review knew (threads.json in its folder); [] without.
  async threadsIn(dir) {
    try { const list = JSON.parse((await readMaybe(`${dir}/threads.json`)) || "[]"); return Array.isArray(list) ? list : []; }
    catch { return []; }
  }

  // "Refresh login": `gh auth refresh -h <host>` in a new terminal tab, where its one-time code and
  // the browser step can be seen (it cannot run in the background). The tab stays until Enter;
  // meanwhile the panel polls every 15 s for a few minutes.
  refreshLogin(host) {
    const t = this.t;
    const script = '"$0" auth refresh -h "$1"; s=$?; echo; if [ "$s" -eq 0 ]; then echo "$2"; else echo "$3 $s"; fi; printf "%s " "$4"; read -r _';
    run("tab.new", { name: t.login_tab, folder: home(), focus: true,
      argv: [this.sh, "-c", script, this.gh, host, t.login_done, t.login_failed, t.login_close] });
    this.loginFixAt = Date.now();
    this.nextPollAt = Math.min(this.nextPollAt, Date.now() + 15000);
    this.changed();
  }

  // A repository's default branch, asked once per session (it hardly ever changes).
  async defaultBranch(pr) {
    const id = core.repoId(pr);
    if (this.defaultBranches.has(id)) return this.defaultBranches.get(id);
    const r = await exec(this.gh, ["api", "--hostname", pr.host ?? core.hostOf(pr.url), `repos/${pr.repo}`, "--jq", ".default_branch"], GH_TIMEOUT).catch(() => null);
    const branch = r?.code === 0 && /^[\w./-]+$/.test(r.stdout.trim()) ? r.stdout.trim() : null;
    if (branch) this.defaultBranches.set(id, branch);
    return branch;
  }

  // The PR's review threads in one GraphQL call (PREVIOUS_GRAPHQL): your earlier review for a
  // follow-up, and everyone's open threads, so the agent does not say again what they raise.
  // Null when the call fails: the review goes on without them.
  async reviewThreadsOf(entry) {
    const r = await exec(this.gh, core.previousArgs(entry.pr), GH_TIMEOUT).catch((e) => ({ code: 1, stderr: String(e) }));
    if (r.code === 0) return r.stdout;
    console.log(`${core.MOD}: ${entry.key}: review threads not read: ${lastLine(r.stderr) || `gh exited with ${r.code}`}`);
    return null;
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
      // A review runs on the diff alone: what it needs from the rest of the repository it asks
      // for as checks (runChecks, startVerify), after it is done.
      const clone = null;
      const checkout = null;
      // Reviewed before, with commits since: a follow-up of that review (see followUpFiles). The
      // open threads (in a follow-up without yours, which come as the earlier review) go along.
      const answer = await this.reviewThreadsOf(entry);
      const followup = await this.followUpFiles(entry, dir, answer);
      const me = this.laneCtx.meOf(entry.pr.host ?? core.hostOf(entry.pr.url));
      const threads = answer ? core.openThreads(answer, { exclude: followup ? me : null }) : [];
      if (threads.length) await writeTextFile(`${dir}/threads.json`, JSON.stringify(threads, null, 1), null);
      // The repository's guides for agents, from its default branch (the worker fetches them):
      // the branch a PR targets may be anyone's, the default one is the maintainers'. Unknown
      // (the lookup failed): no guides rather than a guess.
      const repoUrl = core.cloneUrl(entry.pr.url);
      const branch = c.repo_guides && repoUrl ? await this.defaultBranch(entry.pr) : null;
      const guides = Boolean(branch);
      if (guides) await writeTextFile(`${dir}/guides.want`, `${repoUrl} ${branch}\n`, null);
      const reviewSchema = followup ? core.FOLLOWUP_SCHEMA : core.REVIEW_SCHEMA;
      const argv = core.agentArgv(c, schema, reviewSchema, checkout);
      await writeTextFile(schema, JSON.stringify(core.schemaFor(c, reviewSchema), null, 2), null);
      await this.agentFiles(dir, checkout);
      await writeTextFile(`${dir}/instructions.md`, core.buildPrompt(c, template, checkout, boundary, Boolean(followup), threads.length > 0, guides), null);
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
          threads: threads.length,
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

  // One check of the running jobs at a time: a second (the folder watcher and the timer can both
  // ask while one awaits) would read the same finished job and count its cost twice. A call while
  // one runs makes it go round once more instead.
  async checkJobs() {
    if (this.checkingJobs) { this.jobsAgain = true; return; }
    this.checkingJobs = true;
    try {
      do { this.jobsAgain = false; await this.checkJobsOnce(); } while (this.jobsAgain);
    } finally {
      this.checkingJobs = false;
    }
  }

  async checkJobsOnce() {
    for (const entry of Object.values(this.state.prs)) {
      if (entry.asking) {
        try { await this.checkAsk(entry); }
        catch (e) { this.answer(entry.key, { error: String(e.message ?? e) }); }
      }
      if (entry.verifying) {
        try { await this.checkVerify(entry); }
        catch (e) { this.verified(entry.key, { error: String(e.message ?? e) }); }
      }
      if (entry.status !== STATUS.REVIEWING || !entry.job) continue;
      try { await this.checkJob(entry); }
      catch (e) { this.failJob(entry.key, String(e.message ?? e)); }
    }
  }

  // A failed run in words, when the agent said why (a cost or turn limit, its own error).
  // `check`: a check in the repository, which has its own limit (verify_cost_usd).
  failureText(agent, failure, check = false) {
    if (!failure) return null;
    if (failure.kind === "budget" && check) return this.t.err_budget_check(failure.cost, this.config.verify_cost_usd);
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
      const why = reason ? null : core.agentFailure(out ?? "");
      const failure = this.failureText(agent, why);
      const message = failure ?? [reason ? this.t.err_worker[reason] : `${agent} exited with ${status}`, lastLine(err) || lastLine(out)].filter(Boolean).join(": ");
      // A run the agent stopped (its cost limit, its turns) cost what it says.
      if (why) this.spend("review", why.cost ?? null, entry.key);
      return this.failJob(entry.key, message, why?.kind ?? null);
    }
    const text = await readMaybe(`${dir}/agent.out`);
    let review, envelope = null;
    // The agent ran: what it cost counts, whether or not its answer can be read.
    const reviewCost = core.agentCost(text);
    this.spend("review", reviewCost, entry.key);
    try {
      review = core.parseAgentOutput(text ?? "");
      try { envelope = JSON.parse(text); } catch { /* plain text answer */ }
    } catch (e) {
      return this.failJob(entry.key, `${this.t.err_parse(agent)}: ${e.message}`);
    }
    const diff = await readMaybe(`${dir}/diff.patch`);
    // A suggested comment on a point an open thread already raises is marked and not ticked.
    const threads = await this.threadsIn(dir);
    const anchored = core.markDiscussed(core.anchorComments(review, diff), threads);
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
      cost: reviewCost,
      agent: entry.job.agent ?? null,
      // Claude Code reports the models it used; the first is the one that answered.
      model: Object.keys(envelope?.modelUsage ?? {})[0] ?? entry.job.model ?? null,
      instructions: entry.job.instructions ?? null,
      threads: threads.length,
      guides: await this.guidesIn(dir),
      selected: core.initialSelection(anchored, this.config),
    };
    const next = stale ? STATUS.NEW_OR_UPDATED : review.approvable ? STATUS.READY_APPROVABLE : STATUS.READY_CHANGES_NEEDED;
    const old = current.review?.dir;
    // Questions belong to the review they asked about.
    if (current.verifying) this.killJob({ ...current.verifying, pidFile: `${current.verifying.name}.pid` });
    this.patchEntry(entry.key, { status: next, review: result, job: null, error: null, chat: [], asking: null, verifying: null });
    if (old && old !== dir) this.removeDir(old);
    // Checks outside the diff: the searches run at once, for free.
    if (result.checks?.length) this.runChecks(entry.key).catch((e) => console.log(`${core.MOD}: ${entry.key}: checks failed: ${e}`));
    if (this.config.notifications) {
      this.toastKey = entry.key;
      this.toast({ title: this.t.toast_review_done(review.approvable), body: `${entry.key}: ${current.pr.title}`, level: review.approvable ? "success" : "warning", action: { name: `${core.MOD}.show` } });
    }
  }

  // `kind`: why the agent stopped, when it said ("budget": the panel offers the settings).
  failJob(key, message, kind = null) {
    const entry = this.state.prs[key];
    if (!entry) return;
    // A failed re-review keeps the earlier result; a first review goes back to "new".
    const prev = entry.job?.prevStatus;
    const back = (entry.review || entry.done) && prev && prev !== STATUS.REVIEWING ? prev : STATUS.NEW_OR_UPDATED;
    const dir = entry.job?.dir;
    this.patchEntry(key, { status: back, job: null, error: { message, kind, at: Date.now(), oid: entry.job?.oid ?? entry.pr.headRefOid, dir } });
    if (this.config.notifications) this.toast({ title: this.t.toast_review_failed, body: `${key}: ${message}`, level: "error" });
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
    if (entry.verifying) this.killJob({ ...entry.verifying, pidFile: `${entry.verifying.name}.pid` });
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
    // GitHub refuses approving or requesting changes on your own PR: comments only.
    if (entry.pr.own && (kind === "approve" || kind === "request_changes")) return;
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
      const action = { approve: "approved", comment: "commented", request_changes: "changes_requested", draft: "drafted" }[kind];
      // Already on GitHub (a post that timed out here, a second click elsewhere): not again.
      if (await this.postedAlready(entry, args)) {
        this.patchEntry(key, { status: STATUS.DONE, done: { action, at: Date.now(), oid: review.oid, comments: comments.length, folded }, error: null, postError: null });
        this.say(`${t.posted_already}: ${key}`, "info");
        return;
      }
      let r = await this.postReview(entry, core.reviewPayload(args, this.config));
      if (r.code !== 0 && core.anchorRejected(r.stderr + r.stdout) && comments.some((c) => c.anchored)) {
        // GitHub refused an anchor: post everything as one review body instead.
        folded = comments.length;
        r = await this.postReview(entry, core.foldedPayload(args, this.config));
      }
      if (r.code !== 0) throw new Error(core.pendingReviewExists(r.stderr + r.stdout) ? t.err_pending_review : this.ghMessage(r));
      this.patchEntry(key, { status: STATUS.DONE, done: { action, at: Date.now(), oid: review.oid, comments: comments.length, folded }, error: null, postError: null });
      this.say(`${t.toast_posted(action)}: ${key}${folded ? ` · ${t.folded_note(folded)}` : ""}`, "success");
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

  // The same review of yours on the PR already (core.findPosted), or null: also when GitHub
  // cannot be asked, so this never stops a post.
  async postedAlready(entry, args) {
    const host = entry.pr.host ?? core.hostOf(entry.pr.url);
    const me = this.laneCtx.meOf(host);
    if (!me) return null;
    // One review per line (--jq prints each compact), over every page.
    const r = await exec(this.gh, ["api", "--hostname", host, "--paginate", `repos/${entry.pr.repo}/pulls/${entry.pr.number}/reviews?per_page=100`,
      "--jq", ".[] | {user: {login: .user.login}, commit_id, state, body, submitted_at}"], GH_TIMEOUT).catch(() => null);
    if (r?.code !== 0) return null;
    let reviews;
    try { reviews = r.stdout.split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l)); } catch { return null; }
    const bodies = [core.reviewPayload(args, this.config).body, core.foldedPayload(args, this.config).body];
    return core.findPosted(reviews, { me, oid: args.commitId, event: args.event, bodies });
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
      const threads = await this.threadsIn(dir);
      const guides = (await readMaybe(`${dir}/guides.prompt`)) ?? "";
      await writeTextFile(`${dir}/${name}.prompt`, core.chatPrompt(c, { entry: this.state.prs[key], metadata, diff, question: text, checkout, boundary, threads, guides }), null);
      const schema = `${dir}/${name}.schema.json`;
      await writeTextFile(schema, JSON.stringify(core.schemaFor(c, core.CHAT_SCHEMA), null, 2), null);
      await this.agentFiles(dir, checkout);
      const terminal = await this.launch(dir, [this.paths.asker, dir, name, ...core.agentArgv(c, schema, core.CHAT_SCHEMA, checkout)]);
      this.patchEntry(key, { asking: { dir: `${dir}`, name, terminal, startedAt: Date.now(), agent: core.agentLabel(c) } });
    } catch (e) {
      this.answer(key, { error: String(e.message ?? e) });
    }
  }

  // ---- Checks outside the diff ----

  // A review's checks: the PR's files are checked out once (bin/checkout.sh: no tokens, only
  // time and disk), each open check's text is searched in them, and what a search settles changes
  // the comments at once. What it leaves open waits for the person (startVerify, skipVerify), or
  // goes to an agent at once with verify_auto.
  async runChecks(key) {
    const entry = this.state.prs[key];
    const r = entry?.review;
    if (!r?.checks?.length || !r.dir || this.checking.has(key)) return;
    const dir = r.dir;
    // Its own state, not `busy`: posting or another review stays possible meanwhile.
    this.checking.add(key);
    this.changed();
    try {
      const clone = core.cloneUrl(entry.pr.url);
      // The commit the review saw (falling back to the PR's head, which checkout.sh records).
      if (clone && (await readMaybe(`${dir}/checkout`))?.trim() !== "yes") {
        await exec(this.sh, [this.paths.checkout, dir, entry.pr.url, this.gh, clone, r.oid ?? ""], { timeout: 300000 }).catch(() => null);
      }
      const src = `${dir}/${core.CHECKOUT_DIR}`;
      const fail = (why) => this.patchEntry(key, (e) => (e.review?.dir === dir ? { review: { ...e.review, checksError: why, checksErrorKind: null } } : {}));
      if ((await readMaybe(`${dir}/checkout`))?.trim() !== "yes") return fail(lastLine(await readMaybe(`${dir}/checkout.err`)) || this.t.err_checkout);
      const diff = await readMaybe(`${dir}/diff.patch`);
      const checks = [];
      const decided = [];
      for (const k of r.checks) {
        if (k.status !== "open") { checks.push(k); continue; }
        // Text files only (-I), a fixed string (-F), match counts per file (-c); the text is an
        // argument, never part of the command. grep exits 1 for no match, 2 for an error: an
        // error (or a timeout) leaves the check open instead of reading as "found nowhere".
        const g = await exec(this.sh, ["-c", 'cd "$1" || exit 3; out=$(grep -rIcF -- "$2" . 2>/dev/null); s=$?; [ "$s" -le 1 ] || exit 2; printf "%s\\n" "$out" | grep -v ":0$" | head -n 500',
          "sh", src, k.search], { timeout: 60000 }).catch(() => null);
        if (!g || g.code !== 0) { checks.push(k); continue; }
        const d = core.decideCheck(k, core.grepHits(g.stdout, "."), core.addedMatches(diff, k.search));
        if (d.status !== "open") decided.push(d.id);
        checks.push(d);
      }
      const failed = checks.filter((k, i) => k.status === "open" && r.checks[i].status === "open" && !k.hits).length;
      let open = 0;
      this.patchEntry(key, (e) => {
        if (e.review?.dir !== dir) return {};
        const review = core.applyChecks({ ...e.review, checks, checkout: src, checksError: failed ? this.t.err_search(failed) : null, checksErrorKind: null }, this.config, decided);
        open = core.openChecks(review).length;
        return { review };
      });
      // "Always" starts a check by itself only where its cost limit holds (Claude Code).
      if (open && this.config.verify_auto && core.verifyLimited(this.config)) await this.startVerify(key);
    } finally {
      this.checking.delete(key);
      this.changed();
    }
  }

  // What a search could not settle, an agent checks in the repository: only the open checks, the
  // comments they are about and the diff of their files, with its own model and cost limit
  // (verify_model, verify_cost_usd). Started by the person ("Check in the repository"), or at once
  // with verify_auto.
  // "Check in the repository" for checks left to the person: they are open again, and the usual
  // run takes them (with its consent, limit and cost).
  async verifyAgain(key, ids) {
    const want = new Set(ids);
    this.patchEntry(key, (e) => e.review ? { review: { ...e.review, checks: (e.review.checks ?? []).map((k) => (want.has(k.id) && k.status === "manual" ? { ...k, status: "open", by: null } : k)) } } : {});
    await this.startVerify(key);
  }

  async startVerify(key) {
    const entry = this.state.prs[key];
    const r = entry?.review;
    const open = core.openChecks(r);
    // Taken at once, before any await: a second click must not start a second paid run.
    if (!open.length || !r.checkout || entry.verifying || entry.asking || this.verifyStarting.has(key)) return;
    this.verifyStarting.add(key);
    this.changed();
    const dir = r.dir, c = this.config;
    const name = `verify-${Date.now()}`;
    try {
      const [annotated, guides] = await Promise.all([readMaybe(`${dir}/diff.annotated`), readMaybe(`${dir}/guides.prompt`)]);
      await writeTextFile(`${dir}/${name}.prompt`, core.verifyPrompt(c, { entry, checks: open, diff: annotated ?? "", checkout: r.checkout, boundary: r.boundary ?? "", guides: guides ?? "" }), null);
      const schema = `${dir}/${name}.schema.json`;
      await writeTextFile(schema, JSON.stringify(core.schemaFor(c, core.VERIFY_SCHEMA), null, 2), null);
      await this.agentFiles(dir, r.checkout);
      const argv = core.agentArgv(c, schema, core.VERIFY_SCHEMA, r.checkout, { model: c.verify_model || null, budget: c.verify_cost_usd });
      const terminal = await this.launch(dir, [this.paths.asker, dir, name, ...argv]);
      this.patchEntry(key, { verifying: { dir, name, terminal, startedAt: Date.now(), agent: core.agentLabel(c), checks: open.map((k) => k.id) } });
    } catch (e) {
      this.patchEntry(key, (en) => (en.review ? { review: { ...en.review, checksError: String(e.message ?? e), checksErrorKind: null } } : {}));
    } finally {
      this.verifyStarting.delete(key);
      this.changed();
    }
  }

  // Puts a PR off for `days` (see core.snoozed): until then, or until new commits, it waits
  // under "later" and counts nowhere.
  snooze(key, days) {
    this.patchEntry(key, (e) => ({ snooze: { until: Date.now() + days * 86400000, oid: e.pr.headRefOid, days } }));
  }

  unsnooze(key) { this.patchEntry(key, { snooze: null }); }

  // The list's Drafts switch: shows or hides drafts (include_drafts) and polls at once.
  async toggleDrafts() {
    await this.setConfig({ include_drafts: !this.config.include_drafts });
    this.refresh();
  }

  // "I'll check it myself": the open checks stay unanswered, their comments unverified (and
  // unticked), and the panel stops offering the check.
  skipVerify(key) {
    this.patchEntry(key, (e) => e.review ? { review: { ...e.review, checks: (e.review.checks ?? []).map((k) => (k.status === "open" ? { ...k, status: "manual", by: "you" } : k)) } } : {});
  }

  async checkVerify(entry) {
    const { dir, name, startedAt } = entry.verifying;
    const code = await readMaybe(`${dir}/${name}.code`);
    if (code === null || code.trim() === "") {
      const age = Date.now() - startedAt;
      if (age > this.config.review_timeout_minutes * 60000) {
        await this.killJob({ ...entry.verifying, dir, pidFile: `${name}.pid` });
        this.verified(entry.key, { error: this.t.err_timeout });
      } else if (age > ORPHAN_GRACE_MS) {
        const pid = (await readMaybe(`${dir}/${name}.pid`))?.trim();
        const alive = pid && (await exec("kill", ["-0", pid]).catch(() => ({ code: 1 }))).code === 0;
        if (!alive && !(await readMaybe(`${dir}/${name}.code`))) this.verified(entry.key, { error: "the agent stopped unexpectedly" });
      }
      return;
    }
    const out = await readMaybe(`${dir}/${name}.out`);
    const cost = core.agentCost(out ?? "");
    if (Number(code.trim()) !== 0) {
      const why = core.agentFailure(out ?? "");
      const failure = this.failureText(entry.verifying.agent, why, true);
      const err = lastLine(await readMaybe(`${dir}/${name}.err`)) || lastLine(out);
      return this.verified(entry.key, { error: failure ?? `${entry.verifying.agent} exited with ${code.trim()}${err ? `: ${err}` : ""}`, kind: why?.kind ?? null, cost: cost ?? why?.cost ?? null });
    }
    let reply;
    try { reply = core.parseVerifyOutput(out ?? ""); } catch (e) { return this.verified(entry.key, { error: String(e.message ?? e), cost }); }
    // An answer without a single verdict is no answer: the checks stay open, to try again.
    if (!reply.results.length && !reply.new_comments.length) return this.verified(entry.key, { error: this.t.err_parse(entry.verifying.agent), cost });
    const current = this.state.prs[entry.key];
    // Answered for a review that was replaced meanwhile: nothing of it applies.
    if (!current?.review || current.review.dir !== dir) { this.patchEntry(entry.key, { verifying: null }); return; }
    const diff = await readMaybe(`${dir}/diff.patch`);
    const { review, added } = core.applyVerify(current.review, reply, diff, this.config, await this.threadsIn(dir));
    this.patchEntry(entry.key, { review });
    this.verified(entry.key, { cost, added });
  }

  // A check in the repository ended: its cost joins the review's, a failure stays on the review
  // (its checks stay open, so it can be tried again).
  verified(key, { error = null, kind = null, cost = null, added = 0, ran = true } = {}) {
    if (ran) this.spend("check", cost, key);
    this.patchEntry(key, (e) => {
      if (!e.review) return { verifying: null };
      const spent = (e.review.verifyCost ?? 0) + (typeof cost === "number" ? cost : 0);
      // A run that ended without a cost (the agent reports none) is not free: say so.
      const unknown = Boolean(e.review.verifyCostUnknown) || (typeof cost !== "number" && !error);
      return { verifying: null, review: { ...e.review, verifyCost: spent || null, verifyCostUnknown: unknown, checksError: error, checksErrorKind: error ? kind : null, verifyAdded: (e.review.verifyAdded ?? 0) + added } };
    });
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
    // Once per run that got as far as the agent (it wrote something): answered, stopped or not
    // readable, it may have cost.
    const asked = core.agentCost(out ?? "");
    if (Number(code.trim()) !== 0) {
      const why = core.agentFailure(out ?? "");
      if (why || out?.trim()) this.spend("question", asked ?? why?.cost ?? null, entry.key);
      const failure = this.failureText(entry.asking.agent, why);
      if (failure) return this.answer(entry.key, { error: failure, kind: why.kind });
      const err = lastLine(await readMaybe(`${dir}/${name}.err`)) || lastLine(out);
      return this.answer(entry.key, { error: `${entry.asking.agent} exited with ${code.trim()}${err ? `: ${err}` : ""}` });
    }
    this.spend("question", asked, entry.key);
    let reply;
    try { reply = core.parseChatOutput(out ?? ""); } catch (e) { return this.answer(entry.key, { error: String(e.message ?? e) }); }
    // New and reworded comments go into the review's suggestions, anchored against the diff.
    let changes = null;
    const current = this.state.prs[entry.key];
    if (current?.review && (reply.new_comments.length || reply.updated_comments.length)) {
      const diff = await readMaybe(`${dir}/diff.patch`);
      const merged = core.mergeChatComments(current.review, reply, diff, this.config, await this.threadsIn(dir));
      if (merged.added || merged.updated) {
        this.patchEntry(entry.key, { review: merged.review });
        changes = { added: merged.added, updated: merged.updated };
      }
    }
    this.answer(entry.key, { text: reply.answer || "…", cost: asked, changes });
  }

  answer(key, { text = null, error = null, kind = null, cost = null, changes = null }) {
    const entry = this.state.prs[key];
    if (!entry) return;
    const agent = entry.asking?.agent ?? core.agentLabel(this.config);
    const message = error ? { role: "agent", agent, error: true, kind, text: error, at: Date.now() } : { role: "agent", agent, text, cost, changes, at: Date.now() };
    this.patchEntry(key, (e) => ({ asking: null, chat: [...(e.chat ?? []), message] }));
  }

  openUrl(url) {
    const opener = appWindow()?.platform === "linux" ? "xdg-open" : appWindow()?.platform === "windows" ? "explorer" : "open";
    exec(opener, [url]).catch(() => {});
  }
}
