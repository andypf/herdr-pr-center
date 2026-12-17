// PR Center: review requests in a right-hand sidebar. Wide, it lists PRs and opens a
// detail page per PR; narrow (collapsed), it is a rail of counters, so the poller keeps running
// and the counts stay in view. `pr-center.toggle` switches between the two.
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, TextView, Scrollbar, ScrollHandle, Textarea, TextareaState, Input, InputState } from "gpui-base";
import { theme, settings, layout, run, nextCommand, checking, props, spaces, window as appWindow } from "herdr";
import * as core from "./core.js";
import { hub } from "./service.js";

const { STATUS, MOD } = core;
const ARM_MS = 4000;
const NOTICE_MS = 12000;
const RAIL_BELOW = 140; // narrower than this, draw the rail
const AUTOSAVE_MS = 800; // the instructions save this long after the last key
const SAVED_MS = 2500; // how long "Saved" shows
const READY_MS = 1500; // how long the onboarding says "All set" before the list comes
const BODY_MAX = 20000; // characters of a PR description shown

// Theme colors can carry their own alpha (#rrggbbaa); replace it rather than append.
const alpha = (color, a) => (/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(color) ? color.slice(0, 7) + a : color);
const CLEAR = "#00000000";
// The header's back button: never a sliver ("‹ PRs"), never wider than this ("‹ repo#n").
const BACK = Object.freeze({ min: 84, max: 200 });
const NAV_H = 28; // px: the back and GitHub buttons, a little taller than the 26 px icons
const GITHUB_LABEL_FROM = 420; // px of panel width: narrower, the GitHub pill is just its icon
const stop = (_e, cx) => cx.stop_propagation();
const icon = (name) => `mods/${MOD}/icons/${name}.svg`;
// Header buttons use the metrics of Herdr's own title bar (herdr-glass-chrome, sheet-tabs).
const CHROME = Object.freeze({ height: 42, button: 26, icon: 15 });
// Without Intl (the mod runtime may lack it): case-insensitive by lowercased names.
const byName = (a, b) => { const x = a.toLowerCase(), y = b.toLowerCase(); return x < y ? -1 : x > y ? 1 : 0; };
// Text truncates at the end; keep the file name and line visible by shortening the front.
const shortPath = (path) => {
  const parts = path.split("/");
  return parts.length > 2 ? `…/${parts.slice(-2).join("/")}` : path;
};
// Text for an HTML TextView: shown exactly as written, line breaks kept.
const escapeHtml = (text) => String(text ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\n/g, "<br>");
// A <details> summary is shown as plain text.
// A running time as m:ss.
const clock = (ms) => { const sec = Math.floor(Math.max(0, ms) / 1000); return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`; };
const plain = (md) => String(md).replace(/\*\*|__|`/g, "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1");

// Finds this mod's block in the shown layout, so toggling can resize it.
function ownNodeId(node) {
  if (!node || typeof node !== "object") return null;
  if (node.type === "block" && node.content?.mod === MOD) return node.id ?? null;
  for (const child of [...(node.children ?? []), ...(node.floating ?? [])]) {
    const id = ownNodeId(child);
    if (id) return id;
  }
  return null;
}

// Herdr's UI font size (Settings > Look, or the layout's), 13 px by default.
const uiFont = () => Number(settings().ui_font_size) || 13;

// Text sizes follow Herdr's UI font size plus the panel's own A−/A+ offset (font_size_offset).
function sizes(offset = 0) {
  const base = uiFont() + offset;
  return { h1: base + 3, title: base + 1, body: base, text: base - 0.5, small: base - 1.5, tiny: base - 2.5, micro: base - 3.5 };
}

// Every color the panel uses, by role, from Herdr's theme: the layout's look, Settings > Look and
// its color overrides, light or dark. The status colors are the ones Herdr's agent list uses
// (blocked: waits on you, working: runs, done); the fallbacks are for themes that lack a name.
function palette(raw) {
  const pick = (...colors) => colors.find(Boolean);
  const t = { ...raw };
  t.attention = pick(raw.blocked, raw.ansi3, raw.accent);
  t.running = pick(raw.working, raw.ansi3, raw.accent);
  t.finished = pick(raw.done, raw.accent);
  t.error = pick(raw.ansi1, raw.blocked);
  // Setup hints that do not block (sh, git): yellow, never the red-orange of "blocked".
  t.warn = pick(raw.ansi3, raw.working, raw.accent);
  t.success = pick(raw.ansi2, raw.done);
  t.info = pick(raw.ansi4, raw.accent);
  t.focus = pick(raw.ring, raw.accent);
  t.mark = pick(raw.selection, alpha(raw.accent, "33"));
  t.card = pick(raw.raised, raw.surface);
  t.float = pick(raw.popover, raw.raised, raw.surface);
  t.strong_border = pick(raw.input, raw.border);
  // Glass layouts make `background` fully transparent: as a text color it would vanish.
  const bg = alpha(raw.background, "ff"), fg = alpha(raw.foreground, "ff");
  t.accent_fg = pick(raw.accent_foreground, bg);
  // Text on a filled color: the theme's own darkest or lightest text, whichever reads better.
  const lb = core.luminance(bg) ?? 0, lf = core.luminance(fg) ?? 1;
  const [dark, light] = lb <= lf ? [bg, fg] : [fg, bg];
  t.on = (fill) => core.readableOn(fill, dark, light);
  return t;
}

export default class PrCenter extends View {
  init(_props, cx) {
    this.s = sizes();
    this.copy = `${Date.now()}-${Math.random()}`;
    this.hub = hub();
    this.handle = cx.focus_handle();
    this.scroll = ScrollHandle.new();
    this.detailScroll = ScrollHandle.new();
    this.page = "list"; // "list" | "detail" | "settings"
    this.openKey = null;
    this.cursor = 0;
    this.rowIndex = [];
    this.commentCursor = 0;
    this.commentIndex = [];
    this.armed = null; // { id, until }
    this.typing = false; // a text field has the keyboard: keys are text, not shortcuts
    this.focused = false; // the panel itself has the keyboard (as of the last draw)
    this.chatArea = null; // { key, state }: the question field of the open PR
    this.editing = null; // { key, id, state }: a suggested comment ("overall": the overall comment) being edited
    this.consentFor = null; // the PR whose review waits for the person's consent to its host
    this.focusedState = null; // the text state that has the keyboard
    this.showKeys = false;
    this.searchOpen = false;
    this.query = "";
    this.openBlocks = new Map();
    this.openInfo = new Set(); // settings whose ⓘ details are open
    this.snoozeMenu = null; // the PR whose "Later" choices are open (a row, or the detail page's bar)
    this.openChecks = new Set(); // PRs whose settled checks are unfolded
    this.hoverRow = null; // the row under the pointer, which shows "Later" // <details> id -> open, where the person folded one
    this.richCache = new Map();
    this.instrDirtyAt = null;
    this.instrSavedAt = 0;
    this.width = null;
    this.seenRev = -1;
    this.lang = this.hub.config.ui_language;
    // The onboarding shows at a start only when something was missing last time (or never
    // checked); otherwise the list comes at once and the check runs behind it.
    this.onboard = localStorage.getItem("prc.ready") === "1" ? "off" : "on";
    this.readySince = 0;
    this.makeStandingField();
    this.makeSearchField();
    if (checking()) return;
    cx.spawn(async (cx) => {
      await this.hub.load();
      this.fillSettingsFields();
      cx.notify();
    });
    cx.spawn(async () => this.hub.watchJobs());
    // One timer per copy: the leader polls, and every copy redraws only when what it shows
    // changed (data, an armed button running out, the status line's age or notice).
    cx.timer.every(1000, (cx) => {
      this.hub.tick(this.copy, cx);
      const armedOut = this.armed && Date.now() > this.armed.until;
      if (armedOut) this.armed = null;
      let redraw = armedOut;
      if (this.updateOnboarding()) redraw = true;
      if (this.lang !== this.hub.config.ui_language) { this.relabel(); redraw = true; }
      if (this.instrDirtyAt && Date.now() - this.instrDirtyAt > AUTOSAVE_MS) { this.saveStanding(); redraw = true; }
      if (this.instrSavedAt && Date.now() - this.instrSavedAt > SAVED_MS) { this.instrSavedAt = 0; redraw = true; }
      // A PR that left the list (closed, reviewed elsewhere) takes its open page along.
      if (this.page === "detail" && !this.hub.state.prs[this.openKey]) { this.back(cx); redraw = true; }
      // A review running on the open page: its time ticks in the footer.
      if (this.page === "detail" && this.hub.state.prs[this.openKey]?.status === STATUS.REVIEWING) redraw = true;
      if (redraw || this.hub.rev !== this.seenRev || this.statusStamp() !== this.seenStamp || this.handle.is_focused() !== this.focused) cx.notify();
    });
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        this.command(command, cx);
        cx.notify();
      }
    });
  }

  async close() { this.hub.release(this.copy); }

  get t() { return this.hub.t; }
  get collapsed() { return this.width !== null && this.width < RAIL_BELOW; }

  command(command, cx) {
    if (command === "toggle") this.toggle();
    // Expanding (also from a toast) never takes the keyboard: the person may be typing elsewhere.
    else if (command === "expand") { if (this.collapsed) this.toggle(); }
    else if (command === "collapse") { if (!this.collapsed) this.toggle(); }
    // A toast's click: expand and open the PR it named.
    else if (command === "show") {
      if (this.collapsed) this.toggle();
      const key = this.hub.toastKey;
      if (key && this.hub.state.prs[key]) this.openDetail(key, cx);
    } else if (command === "closed") {
      // A toast about closed PRs: expand and show them, without taking the keyboard.
      if (this.collapsed) this.toggle();
      if (this.page !== "list") this.back(cx);
      localStorage.setItem("prc.open.closed", "1");
    } else if (command === "mine") {
      // Your own PRs: expand the panel and the section.
      if (this.collapsed) this.toggle();
      if (this.page !== "list") this.back(cx);
      localStorage.setItem("prc.open.mine", "1");
    } else if (command === "refresh") this.hub.refresh();
    else if (command === "config") cx.spawn(async () => this.hub.openConfig());
    else if (command === "focus") this.handle.focus();
    else if (command === "search") this.openSearch(cx);
    else if (command === "next" || command === "prev") {
      if (this.page === "list") this.moveCursor(command === "next" ? 1 : -1, this.entries().length);
    } else if (command === "open") {
      const entry = this.entries()[this.cursor];
      if (entry) this.openDetail(entry.key, cx);
    } else if (command === "back") this.back(cx);
    else if (command === "review") {
      const key = this.page === "detail" ? this.openKey : this.entries()[this.cursor]?.key;
      if (key) this.review(key, cx);
    } else if (command === "stop") {
      // Like the button: the first call arms, a second within four seconds stops.
      const key = this.page === "detail" ? this.openKey : this.entries()[this.cursor]?.key;
      if (key && this.hub.state.prs[key]?.status === STATUS.REVIEWING) this.stopReview(key, cx);
    } else if (command === "approve" || command === "comment" || command === "request_changes") {
      // Like the buttons: the first call arms, a second within four seconds posts.
      const entry = this.page === "detail" ? this.hub.state.prs[this.openKey] : null;
      if (entry?.review && !(entry.pr.own && command !== "comment")) this.submit(entry.key, command, cx);
    } else if (command === "settings") {
      // From the palette (or a key): the settings page, shown; it does not close an open one.
      if (this.collapsed) this.toggle();
      if (this.page !== "settings") this.openSettings(cx);
    }
    else if (command === "older" || command === "later") this.toggleSection("later", cx);
    else if (command === "font_larger") this.fontBy(1);
    else if (command === "font_smaller") this.fontBy(-1);
  }

  toggle() {
    const id = ownNodeId(layout());
    if (!id) return;
    const c = this.hub.config;
    if (this.collapsed) {
      // A width the person dragged wins, until expanded_width in config.json changes.
      let saved = null;
      try { saved = JSON.parse(localStorage.getItem("prc.width") ?? "null"); } catch { saved = null; }
      const px = saved?.config === c.expanded_width && saved.px > 0 ? saved.px : c.expanded_width;
      run("layout.resize", { id, px });
      // The width the layout is going to: a command right after (expand, then open the
      // settings) sees the panel as it will be, not as it was. on_size_change corrects it.
      this.width = px;
    } else {
      if (this.width) localStorage.setItem("prc.width", JSON.stringify({ px: Math.round(this.width), config: c.expanded_width }));
      run("layout.resize", { id, px: c.collapsed_width });
      this.width = c.collapsed_width;
    }
  }

  // The rows the list shows, in display order: what keys and commands move over. Dependency
  // updates close the "later" lane, flat, as rows of their own kind.
  entries() {
    const g = this.groups();
    return [...g.now, ...g.next,
      ...(this.isOpen("later") || this.query ? [...g.later, ...g.bots] : []),
      ...(this.isOpen("done") || this.query ? g.done : []),
      ...(this.isOpen("mine") || this.query ? g.mine : [])];
  }

  // The lanes, narrowed by the repo pills (kept in localStorage) and the search.
  groups() {
    const g = this.hub.lanes();
    const keep = this.keeps();
    if (!keep) return g;
    return { now: g.now.filter((e) => keep(e.pr)), next: g.next.filter((e) => keep(e.pr)), later: g.later.filter((e) => keep(e.pr)),
      bots: g.bots.filter((e) => keep(e.pr)), done: g.done.filter((e) => keep(e.pr)), mine: g.mine.filter((e) => keep(e.pr)) };
  }

  // The PRs asked of you (not your own): what the repo list and the drafts count know.
  reviewEntries() { return Object.values(this.hub.state.prs).filter((e) => !e.pr.own); }

  // Whether a PR (or a closed one) passes the repo pills and the search's words; null: all do.
  keeps() {
    const { inc, exc } = this.repoPick;
    const words = this.query.toLowerCase().split(/\s+/).filter(Boolean);
    if (!inc.length && !exc.length && !words.length) return null;
    const hay = (pr) => [pr.title, `${pr.repo}#${pr.number}`, pr.author, pr.headRefName, ...(pr.labels ?? [])].join(" ").toLowerCase();
    return (pr) => {
      const id = core.repoId(pr);
      return (!inc.length || inc.includes(id)) && !exc.includes(id) && words.every((w) => hay(pr).includes(w));
    };
  }

  // Which sections are unfolded: "later", "done" and "closed" start folded; kept across restarts.
  isOpen(section) {
    const v = localStorage.getItem(`prc.open.${section}`);
    return v === null ? !["later", "done", "closed", "mine"].includes(section) : v === "1";
  }

  toggleSection(section, cx) {
    localStorage.setItem(`prc.open.${section}`, this.isOpen(section) ? "0" : "1");
    cx?.notify();
  }

  // The repo pills: the repos shown (none: all) and those hidden, kept in localStorage. Repos
  // that left the list count as not picked. 0.3 kept one pick in prc.repoFilter.
  get repoPick() {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem("prc.repoPick") ?? "null"); } catch { saved = null; }
    if (!saved) { const old = localStorage.getItem("prc.repoFilter"); saved = { inc: old ? [old] : [], exc: [] }; }
    const present = new Set(Object.values(this.hub.state.prs).map((e) => core.repoId(e.pr)));
    const clean = (list) => (Array.isArray(list) ? list : []).filter((id) => present.has(id));
    return { inc: clean(saved.inc), exc: clean(saved.exc) };
  }

  // A click shows that repo too (or no longer); `hide` (⌥-click, right-click) hides it (or shows
  // it again); no id ("All") clears both.
  pickRepo(id, cx, hide = false) {
    const { inc, exc } = this.repoPick;
    const next = !id ? { inc: [], exc: [] }
      : hide ? { inc: inc.filter((x) => x !== id), exc: exc.includes(id) ? exc.filter((x) => x !== id) : [...exc, id] }
      : { inc: inc.includes(id) ? inc.filter((x) => x !== id) : [...inc, id], exc: exc.filter((x) => x !== id) };
    localStorage.setItem("prc.repoPick", JSON.stringify(next));
    localStorage.removeItem("prc.repoFilter");
    this.cursor = 0;
    cx?.notify();
  }

  openDetail(key, cx) {
    this.page = "detail";
    if (this.chatArea?.key !== key) {
      this.chatArea?.state.release();
      this.chatArea = { key, state: this.textArea(this.t.chat_placeholder, "") };
    }
    if (this.editing && this.editing.key !== key) this.cancelEdit();
    this.openKey = key;
    this.commentCursor = 0;
    this.armed = null;
    this.consentFor = null;
    this.finished = null;
    cx.spawn(async (cx) => { await this.hub.fetchBody(key); cx.notify(); });
    cx.notify();
  }

  back(cx) {
    this.page = "list"; this.openKey = null; this.armed = null; this.consentFor = null; this.finished = null;
    this.cancelEdit();
    cx.notify();
  }

  // Two clicks for anything that posts to GitHub.
  confirm(id, cx, action, ms = ARM_MS) {
    if (this.armed?.id === id && Date.now() < this.armed.until) {
      this.armed = null;
      action();
    } else {
      this.armed = { id, until: Date.now() + ms };
    }
    cx.notify();
  }

  // A PR on a host other than github.com is often a company's code: the first review there
  // asks in the footer (who gets the code, allow or cancel), then the host is allowed for good
  // (Settings can take it back).
  review(key, cx) {
    const entry = this.hub.state.prs[key];
    if (!entry) return;
    const host = entry.pr.host ?? core.hostOf(entry.pr.url);
    if (!core.reviewAllowed(this.hub.config, host)) {
      if (this.page !== "detail" || this.openKey !== key) this.openDetail(key, cx);
      this.consentFor = key;
      cx.notify();
      return;
    }
    cx.spawn(async (cx) => { await this.hub.startReview(key); cx.notify(); });
  }

  allowAndReview(key, cx) {
    const entry = this.hub.state.prs[key];
    this.consentFor = null;
    if (!entry) return;
    cx.spawn(async (cx) => {
      await this.hub.allowReviewHost(entry.pr.host ?? core.hostOf(entry.pr.url));
      await this.hub.startReview(key);
      cx.notify();
    });
    cx.notify();
  }

  // Who receives the PR's code: the provider, else the agent's name.
  provider() { return core.agentProvider(this.hub.config) ?? core.agentLabel(this.hub.config); }

  // ---- Text fields ----
  // Text states can't be made while rendering: they are made in init, in event handlers, and
  // in the timer (when the panel's language changes, for the placeholders).

  makeStandingField(value = "") {
    this.standingArea = this.textArea(this.t.instr_placeholder, value, () => this.saveStanding());
    this.standingArea.on("change", () => { this.instrDirtyAt = Date.now(); });
  }

  saveStanding() {
    this.instrDirtyAt = null;
    const v = this.standingArea.value();
    if (v === this.hub.config.review_instructions) return;
    this.instrSavedAt = Date.now();
    this.hub.setConfig({ review_instructions: v });
  }

  makeSearchField(value = "") {
    const state = InputState.new({ placeholder: this.t.search_placeholder, value });
    state.on("focus", (_e, cx) => { this.typing = true; this.focusedState = state; cx.notify(); });
    state.on("blur", (_e, cx) => { this.typing = false; this.focusedState = null; if (!this.query) this.searchOpen = false; cx.notify(); });
    state.on("change", (_e, cx) => { this.query = state.value().trim(); this.cursor = 0; cx.notify(); });
    state.on("submit", (_e, cx) => { this.handle.focus(); cx.notify(); });
    this.searchState = state;
  }

  // From the key, the header's icon or the palette: a folded panel opens first, or the search
  // would open where nobody sees it.
  openSearch(cx) {
    if (this.collapsed) this.toggle();
    if (this.page !== "list") this.back(cx);
    this.searchOpen = true;
    this.searchState.focus();
    cx.notify();
  }

  clearSearch(cx) {
    this.query = "";
    this.searchState.set_value("");
    this.searchOpen = false;
    this.handle.focus();
    cx?.notify();
  }

  // The placeholders follow the panel's language: the fields are made again with their text.
  relabel() {
    if (this.focusedState) return; // never while typing; the next tick tries again
    this.lang = this.hub.config.ui_language;
    try { this.remakeFields(); } catch (e) { console.log(`${MOD}: could not relabel the text fields: ${e}`); }
  }

  remakeFields() {
    const standing = this.standingArea.value();
    this.standingArea.release();
    this.makeStandingField(standing);
    const query = this.searchState.value();
    this.searchState.release();
    this.makeSearchField(query);
    if (this.chatArea) {
      const text = this.chatArea.state.value();
      this.chatArea.state.release();
      this.chatArea = { key: this.chatArea.key, state: this.textArea(this.t.chat_placeholder, text) };
    }
  }

  // The settings fields show config.json as it is now (it may have been edited by hand).
  fillSettingsFields() {
    if (this.typing) return;
    this.standingArea.set_value(this.hub.config.review_instructions);
  }

  // A multi-line field; `save` runs when it loses the keyboard.
  textArea(placeholder, value, save = null, rows = 3) {
    const state = TextareaState.new({ placeholder, value: value ?? "", rows });
    state.set_auto_grow(rows, 14);
    state.set_soft_wrap(true);
    state.on("focus", (_e, cx) => { this.typing = true; this.focusedState = state; cx.notify(); });
    state.on("blur", (_e, cx) => { this.typing = false; this.focusedState = null; save?.(state.value()); cx.notify(); });
    return state;
  }

  field(t, id, state) {
    const focused = this.typing && this.focusedState === state;
    return div().id(id).w_full().px(10).py(8).rounded(8).bg(t.card)
      .border_1().border_color(focused ? t.focus : t.strong_border)
      .cursor_text().on_mouse_down("left", (_e, cx) => { state.focus(); cx.stop_propagation(); })
      .child(Textarea.new(state).w_full().text_size(this.s.text).text_color(t.foreground));
  }

  // Sends the question field's text to the agent; the field empties at once.
  ask(cx) {
    const area = this.chatArea;
    if (!area) return;
    const text = area.state.value();
    if (!text.trim() || this.hub.state.prs[area.key]?.asking) return;
    area.state.set_value("");
    cx.spawn(async (cx) => { await this.hub.ask(area.key, text); cx.notify(); });
  }

  // Edits a suggested comment ("overall": the overall comment) in place.
  startEdit(key, id, text, cx) {
    this.cancelEdit();
    const state = this.textArea("", text, null, 2);
    this.editing = { key, id, state };
    state.focus();
    cx.notify();
  }

  saveEdit(cx) {
    const e = this.editing;
    if (!e) return;
    this.hub.editComment(e.key, e.id, e.state.value());
    this.cancelEdit();
    this.handle.focus();
    cx?.notify();
  }

  cancelEdit() {
    if (!this.editing) return;
    this.editing.state.release();
    this.editing = null;
    this.typing = false;
    this.focusedState = null;
  }

  // Stopping a running review, in two clicks like posting: what it cost so far is spent.
  stopReview(key, cx) {
    this.confirm(`stop:${key}`, cx, () => {
      this.seenRun = null; // a stop is no "review ended"
      cx.spawn(async (cx) => { await this.hub.stopReview(key); cx.notify(); });
    });
  }

  submit(key, kind, cx) {
    this.confirm(`${kind}:${key}`, cx, () => cx.spawn(async (cx) => { await this.hub.submit(key, kind); cx.notify(); }));
  }

  // ---- Keyboard ----

  onKey(e, cx) {
    const k = e.keystroke;
    if (this.typing) {
      // Esc leaves the field (the search also empties, an edit is dropped); ⌘/Ctrl+Enter sends a
      // question or saves an edit; every other key is text.
      const enter = k === "cmd-enter" || k === "ctrl-enter";
      const state = this.focusedState;
      if (k === "escape") {
        if (state === this.searchState) this.clearSearch(cx);
        else if (this.editing && state === this.editing.state) { this.cancelEdit(); this.handle.focus(); }
        else this.handle.focus();
        cx.stop_propagation();
      } else if (enter && this.chatArea && state === this.chatArea.state) { this.ask(cx); cx.stop_propagation(); }
      else if (enter && this.editing && state === this.editing.state) { this.saveEdit(cx); cx.stop_propagation(); }
      return;
    }
    // Copy what is selected in a review text (the view's own copy needs its keyboard focus).
    if ((k === "cmd-c" || k === "ctrl-c") && this.selection?.text) { cx.write_to_clipboard(this.selection.text); cx.stop_propagation(); return; }
    if (k === "-" || k === "cmd--") { this.fontBy(-1); cx.stop_propagation(); return; }
    if (k === "=" || k === "+" || k === "shift-=" || k === "cmd-=") { this.fontBy(1); cx.stop_propagation(); return; }
    if (k === "escape" && this.showKeys) { this.showKeys = false; cx.stop_propagation(); cx.notify(); return; }
    if (this.page === "settings") {
      if (k === "escape" || k === "backspace") { this.openSettings(cx); cx.stop_propagation(); }
      return;
    }
    if (this.page === "list") {
      const list = this.entries();
      if (k === "j" || k === "down") this.moveCursor(1, list.length);
      else if (k === "k" || k === "up") this.moveCursor(-1, list.length);
      else if ((k === "enter" || k === "l" || k === "right") && list[this.cursor]) this.openDetail(list[this.cursor].key, cx);
      else if (k === "/" || k === "cmd-f") this.openSearch(cx);
      else if (k === "escape" && this.query) this.clearSearch(cx);
      else if (k === "r") this.hub.refresh();
      else if (k === "e") this.toggleSection("later", cx);
      else if (k === "z" && list[this.cursor]) this.snoozeKey(list[this.cursor], cx);
      else if (k === "d") this.toggleSection("done", cx);
      else if (k === "o" && list[this.cursor]) this.hub.openUrl(list[this.cursor].pr.url);
      else return;
    } else {
      const entry = this.hub.state.prs[this.openKey];
      const comments = entry?.review?.inline_comments ?? [];
      if (k === "escape" && this.consentFor) this.consentFor = null;
      else if (k === "escape" || k === "backspace" || k === "h" || k === "left") this.back(cx);
      else if (!entry) return;
      else if (k === "j" || k === "down") this.moveComment(1, comments.length);
      else if (k === "k" || k === "up") this.moveComment(-1, comments.length);
      else if ((k === "space" || k === "x") && comments[this.commentCursor]) this.hub.toggleComment(entry.key, comments[this.commentCursor].id);
      else if (k === "o") this.hub.openUrl(entry.pr.url);
      else if (k === "z") this.snoozeKey(entry, cx);
      else if (k === "r") this.hub.refresh();
      else return;
    }
    cx.stop_propagation();
    cx.notify();
  }

  moveCursor(by, length) {
    if (!length) return;
    this.cursor = Math.max(0, Math.min(length - 1, this.cursor + by));
    this.scroll.scroll_to_item(this.rowIndex[this.cursor] ?? this.cursor);
  }

  // Comments are direct children of the detail page's scroll area, so the one picked by key
  // scrolls into view.
  moveComment(by, length) {
    if (!length) return;
    this.commentCursor = Math.max(0, Math.min(length - 1, this.commentCursor + by));
    const row = this.commentIndex[this.commentCursor];
    if (row !== undefined) this.detailScroll.scroll_to_item(row);
  }

  // ---- Pieces ----

  // o.kind: "primary" (Herdr's solid), "accent", "success" (approve) or "secondary"; o.grow:
  // share a row instead of the full width; o.armedLabel: what an armed button asks.
  button(t, id, label, onClick, o = {}) {
    const kind = o.kind ?? "secondary";
    const armed = this.armed?.id === o.armId && Boolean(o.armId);
    const fill = { primary: t.solid, accent: t.accent, success: t.success }[kind] ?? null;
    const bg = o.disabled ? t.card : armed ? t.attention : fill ?? CLEAR;
    const fg = o.disabled ? t.dim : armed ? t.on(t.attention) : kind === "primary" ? t.solid_foreground ?? t.on(fill)
      : kind === "accent" ? t.accent_fg : fill ? t.on(fill) : t.foreground;
    return h_flex().id(id).when(Boolean(o.grow), (el) => el.flex_1().min_w(0)).when(!o.grow, (el) => el.w_full())
      .min_h(30).px(o.grow ? 8 : 12).py(6).gap(6).items_center().justify_center().rounded(7)
      .bg(bg).text_color(fg).text_size(this.s.body).font_medium()
      .when(kind === "secondary" && !armed, (el) => el.border_1().border_color(t.strong_border))
      .when(!o.disabled, (el) => el.cursor_pointer().hover((s) => (kind === "secondary" && !armed ? s.bg(t.hover) : s.opacity(0.88)))
        .on_click((_e, cx) => onClick(cx)))
      .when(Boolean(o.tooltip), (el) => el.tooltip(o.tooltip))
      .accessibility_label(armed ? o.armedLabel ?? this.t.confirm(label) : label)
      .on_mouse_down("left", stop)
      .child(div().text_center().when(Boolean(o.grow), (el) => el.truncate()).child(armed ? o.armedLabel ?? this.t.confirm(label) : label));
  }

  // What runs, where its button was: a spinner, the text (with the time so far), in `color`.
  progress(t, id, text, color) {
    return h_flex().id(id).w_full().min_h(30).px(12).py(6).gap(8).items_center().justify_center().rounded(7)
      .bg(alpha(color, "1a")).border_1().border_color(alpha(color, "55")).text_color(color)
      .text_size(this.s.body).font_medium().accessibility_label(text)
      .child(svg(icon("spinner")).size(this.s.body).flex_none().spin(900))
      .child(div().min_w(0).truncate().child(text));
  }

  // The review's state beside the PR in the header, which never scrolls: running, ready, failed
  // or posted.
  headerStatus(t, entry) {
    const s = this.t, busy = this.hub.busy[entry.key], r = entry.review;
    const n = r ? r.inline_comments.filter((c) => r.selected?.[c.id]).length : 0;
    const [text, color, spin] = entry.status === STATUS.REVIEWING || busy === "starting" ? [s.hs_reviewing, t.running, true]
      : busy === "posting" ? [s.hs_posting, t.info, true]
      : entry.done ? [`✓ ${s.reason({ reason: "done" }, entry)}`, t.finished, false]
      : entry.status === STATUS.READY_APPROVABLE && r ? [entry.pr.own ? s.hs_own_ready : s.hs_approvable, t.success, false]
      : entry.status === STATUS.READY_CHANGES_NEEDED && r ? [s.hs_comments(n), t.attention, false]
      : entry.error ? [s.hs_failed, t.error, false]
      : [];
    if (!text) return null;
    return h_flex().id("prc-head-status").flex_none().gap(5).items_center().px(8).py(1).rounded(999)
      .bg(alpha(color, "1f")).border_1().border_color(alpha(color, "55")).text_color(color)
      .text_size(this.s.small).font_medium().accessibility_label(text)
      .when(spin, (el) => el.child(svg(icon("spinner")).size(this.s.small).flex_none().spin(900)))
      .child(text);
  }

  // Header buttons use the metrics of Herdr's own title bar (herdr-glass-chrome, sheet-tabs):
  // 26 px targets, 15 px icons, radius 6, muted turning foreground on hover. They stay that
  // size when A−/A+ scales the panel's text, like Herdr's chrome does.
  // A− and A+ in the header: the panel's text size (font_size_offset), at the size of Herdr's
  // chrome; the letters follow Herdr's UI font, not the offset they change.
  fontButton(t, id, by) {
    const at = this.hub.config.font_size_offset;
    const limit = by < 0 ? at <= core.FONT_OFFSET.min : at >= core.FONT_OFFSET.max;
    const label = by < 0 ? this.t.tip_font_smaller : this.t.tip_font_larger;
    const ui = uiFont();
    return div().id(id).h(CHROME.button).min_w(CHROME.button).px(4).flex_none().flex().items_center().justify_center().rounded(6)
      .text_color(limit ? t.dim : t.muted).font_semibold()
      .when(!limit, (e) => e.cursor_pointer().hover((st) => st.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => { this.fontBy(by); cx.notify(); }))
      .tooltip(label).accessibility_label(label)
      .on_mouse_down("left", stop)
      .child(h_flex().items_end()
        .child(div().text_size(by < 0 ? ui - 2 : ui + 2).child("A"))
        .child(div().text_size(ui - 3).child(by < 0 ? "−" : "+")));
  }

  iconButton(t, id, glyph, label, onClick, o = {}) {
    return div().id(id).size(CHROME.button).flex_none().flex().items_center().justify_center().rounded(6).cursor_pointer()
      .text_color(o.active ? t.foreground : t.muted).when(Boolean(o.active), (e) => e.bg(t.selected))
      .hover((s) => s.bg(t.hover).text_color(t.foreground)).on_mouse_down("left", stop).on_click((_e, cx) => onClick(cx))
      .tooltip(label).accessibility_label(label)
      .child(svg(icon(glyph)).size(CHROME.icon));
  }

  fontBy(by) {
    const next = this.hub.config.font_size_offset + by;
    if (next < core.FONT_OFFSET.min || next > core.FONT_OFFSET.max) return;
    this.hub.setConfig({ font_size_offset: next });
  }

  // Back and GitHub: navigation, so they carry the accent (a tinted fill and border, the icon
  // and label in it) and stand apart from the grey cards of the content below; the filled main
  // button stays the one action that stands out. 84 to 200 px wide, the label truncating.
  // Without a label (a narrow panel) just the icon.
  navPill(t, id, label, glyph, tip, onClick, o = {}) {
    const ic = svg(icon(glyph)).size(CHROME.icon).flex_none().text_color(t.accent);
    const text = label ? div().min_w(0).truncate().child(label) : null;
    return h_flex().id(id).flex_none().when(Boolean(label), (el) => el.min_w(BACK.min).max_w(BACK.max).justify_center().pl(o.iconAfter ? 12 : 8).pr(o.iconAfter ? 10 : 12))
      .when(!label, (el) => el.w(NAV_H).justify_center())
      .gap(5).items_center().h(NAV_H).rounded(7).cursor_pointer()
      .bg(alpha(t.accent, "2e")).border_1().border_color(alpha(t.accent, "8c"))
      .text_color(t.accent).text_size(uiFont() + 0.5).font_semibold()
      .hover((s) => s.bg(alpha(t.accent, "47")).border_color(t.accent)).on_mouse_down("left", stop)
      .tooltip(tip).accessibility_label(tip)
      .on_click((_e, cx) => onClick(cx))
      .when(!o.iconAfter, (el) => el.child(ic)).when(Boolean(text), (el) => el.child(text)).when(Boolean(o.iconAfter), (el) => el.child(ic));
  }

  // The list shows the title and how many PRs need you; the detail and settings pages lead with
  // ‹ back to the list (like Esc), the detail page with the PR and a link to it on GitHub.
  header(t, c) {
    const h = this.hub;
    const title = uiFont() + 0.5;
    const entry = this.page === "detail" ? h.state.prs[this.openKey] : null;
    // Back is named after where it leads (‹ PRs), as navigation bars do; the page's own title
    // stands beside it, not inside the button.
    const fromPr = this.page === "settings" && this.prevPage === "detail" ? h.state.prs[this.openKey] : null;
    const backTo = fromPr ? `${core.repoName(fromPr.pr.repo)}#${fromPr.pr.number}` : this.t.back_list;
    const back = (text, status = null) => h_flex().flex_1().min_w(0).gap(8).items_center()
      .child(this.navPill(t, "prc-back-head", backTo, "chevron-left", this.t.back,
        (cx) => (this.page === "settings" ? this.openSettings(cx) : this.back(cx))))
      .child(div().min_w(0).font_semibold().text_size(title).text_color(t.foreground).truncate().child(text))
      .when(Boolean(status), (el) => el.child(status));
    const left = this.page === "settings" ? back(this.t.settings_title)
      : entry ? back(`${core.repoName(entry.pr.repo)}#${entry.pr.number}`, this.headerStatus(t, entry))
      : h_flex().flex_1().min_w(0).items_center()
        .child(div().font_semibold().text_size(title).text_color(t.foreground).truncate().child(this.t.title))
        .when(c.now > 0, (el) => el.child(div().ml(6).flex_none().px(6).rounded(8).bg(t.attention).text_color(t.on(t.attention)).text_size(this.s.tiny).font_semibold()
          .tooltip(this.nowBadgeTip(c.now)).accessibility_label(this.nowBadgeTip(c.now)).child(String(c.now))));
    return h_flex().h(CHROME.height).flex_none().pl(this.page === "list" ? 14 : 6).pr(8).gap(3).items_center().border_b(1).border_color(t.border).bg(t.chrome)
      .child(left)
      // Text size at hand; a narrow panel keeps the room for the title.
      .when(this.width === null || this.width >= 360, (el) => el
        .child(this.fontButton(t, "prc-font-down", -1))
        .child(this.fontButton(t, "prc-font-up", 1))
        .child(div().w(1).h(16).mx(4).bg(t.border)))
      .when(this.page === "list", (el) => el.child(this.iconButton(t, "prc-search", "search", this.t.tip_search, (cx) => (this.searchOpen ? this.clearSearch(cx) : this.openSearch(cx)), { active: this.searchOpen })))
      // A PR that needs you or is next (or one put off): the clock opens "Later" under the header.
      .when(Boolean(entry) && this.canSnooze(this.priorityFor(entry)), (el) => el.child(this.iconButton(t, "prc-snooze", "clock",
        core.snoozed(entry) ? this.t.snoozed_until(this.t.day(entry.snooze.until)) : this.t.snooze_btn,
        (cx) => { this.snoozeMenu = this.snoozeMenu === entry.key ? null : entry.key; cx.notify(); },
        { active: this.snoozeMenu === entry.key || core.snoozed(entry) })))
      .when(this.page !== "settings", (el) => el.child(this.iconButton(t, "prc-keys", "help", this.t.tip_keys, (cx) => { this.showKeys = !this.showKeys; cx.notify(); }, { active: this.showKeys })))
      .child(this.iconButton(t, "prc-settings", "settings", this.t.tip_settings, (cx) => this.openSettings(cx), { active: this.page === "settings" }))
      .child(this.iconButton(t, "prc-collapse", "collapse", this.t.tip_collapse, () => this.toggle()));
  }

  // The keys of the page, below the header while ? is on.
  keyHelp(t) {
    const items = this.page === "detail" ? this.t.keys_items_detail : this.t.keys_items_list;
    const mono = settings().font_family ?? "JetBrains Mono";
    return v_flex().id("prc-keyhelp").flex_none().mx(8).mt(8).p(10).gap(5).rounded(8).bg(t.float).border_1().border_color(t.border)
      .child(h_flex().w_full().items_center()
        .child(div().flex_1().text_size(this.s.small).font_semibold().text_color(t.muted).child(this.t.keys_title.toUpperCase()))
        .child(div().id("prc-keyhelp-x").cursor_pointer().rounded(4).p(2).text_color(t.dim).hover((s) => s.text_color(t.foreground).bg(t.hover))
          .on_mouse_down("left", stop).on_click((_e, cx) => { this.showKeys = false; cx.notify(); }).accessibility_label(this.t.cancel)
          .child(svg(icon("close")).size(this.s.body))))
      .children(items.map(([keys, what]) => h_flex().w_full().gap(10).items_center()
        .child(h_flex().flex_none().w(84).gap(3).children(keys.split(" ").map((k) => div().px(5).rounded(4).bg(alpha(t.foreground, "12"))
          .border_1().border_color(t.border).font_family(mono).text_size(this.s.tiny).text_color(t.foreground).child(k))))
        .child(div().flex_1().min_w(0).text_size(this.s.small).text_color(t.muted).child(what))))
      .child(div().pt(2).text_size(this.s.tiny).text_color(t.dim).child(this.t.keys_note));
  }

  // Each setup problem: what is wrong, how to fix it on this machine (its package manager's
  // command) and the buttons that do it, where the panel can ([[label, onClick], …]).
  setupFixes() {
    const h = this.hub, s = this.t, os = h.os, kind = os?.kind ?? appWindow()?.platform ?? "linux";
    const cmd = (what) => core.installCommand(what, os);
    const label = (id) => core.PANEL_AGENTS.find((a) => a.id === id)?.label ?? id;
    const other = h.installedAgent;
    const can = Boolean(os?.pm);
    const install = (items) => (cx) => this.runSetup(items, cx);
    const login = () => { this.openLocalTab("gh login", [h.gh, "auth", "login"]); h.watchSetup(); };
    const save = (patch) => (cx) => cx.spawn(async (cx) => { await h.setConfig(patch); cx.notify(); });
    const gitLabel = kind === "windows" ? s.setup_git_install_windows : s.setup_git_install;
    // The chosen agent's own login, in a tab of this computer.
    const loginArgv = () => {
      const a = core.PANEL_AGENTS.find((x) => x.id === h.config.agent);
      return [h.config[a?.command] ?? h.config.agent, ...(core.AGENT_LOGIN[h.config.agent]?.login ?? [])];
    };
    const loginCommand = () => loginArgv().join(" ");
    return {
      gh: [s.setup_gh, s.setup_gh_hint(cmd("gh"), kind), can ? [[s.setup_gh_install, install(["gh"])]] : []],
      gh_old: [s.setup_gh_old, s.setup_gh_old_hint(cmd("gh_update")), can ? [[s.setup_gh_update, install(["gh"])]] : []],
      gh_login: [s.setup_gh_login, s.setup_gh_login_hint, [[s.setup_gh_login_run, login]]],
      sh: [s.setup_sh, s.setup_sh_hint(cmd("git")), can ? [[gitLabel, install(["git"])]] : []],
      git: [s.setup_git, s.setup_git_hint(cmd("git"), kind),
        [...(can ? [[gitLabel, install(["git"])]] : []), [s.setup_git_skip, (cx) => { localStorage.setItem("prc.gitSkipped", "1"); cx.notify(); }]]],
      agent: [s.setup_agent, s.setup_agent_hint, []],
      agent_login: [s.setup_agent_login(label(h.config.agent)), s.setup_agent_login_hint(label(h.config.agent), loginCommand()),
        [[s.setup_agent_login_run, () => { this.openLocalTab(`${label(h.config.agent)} login`, loginArgv()); h.watchSetup(); }],
          [s.setup_agent_login_skip, (cx) => { localStorage.setItem("prc.loginSkipped", h.config.agent); cx.notify(); }]]],
      agent_selected: [s.setup_agent_selected(label(h.config.agent)), s.setup_agent_selected_hint(other && label(other)),
        other ? [[s.setup_use_agent(label(other)), save({ agent: other })]] : []],
    };
  }

  // Installs `items` ("gh", "git") in a tab on this computer: everything, a sudo password or a
  // Windows prompt too, in sight. With gh among them the tab logs it in afterwards.
  runSetup(items, cx) {
    const h = this.hub;
    cx.spawn(async (cx) => {
      const argv = await h.setupArgv(items);
      if (!argv) return;
      this.openLocalTab(items.length > 1 ? "PR Center setup" : `${items[0]} setup`, argv);
      h.watchSetup();
      cx.notify();
    });
  }

  // "Install everything missing (gh, git)", when more than one thing can be installed.
  installAllButton(t) {
    const items = this.hub.installables();
    if (items.length < 2) return null;
    const names = items.map((i) => (i === "git" && this.hub.os?.kind === "windows" ? "Git for Windows" : i)).join(", ");
    return this.button(t, "prc-setup-all", this.t.setup_install_all(names), (cx) => this.runSetup(items, cx), { kind: "primary" });
  }

  recheck(cx) {
    this.rechecking = true; cx.notify();
    cx.spawn(async (cx) => {
      try { await this.hub.detect(true); } finally { this.rechecking = false; }
      this.hub.refresh(); cx.notify();
    });
  }

  // Settings' "Check setup": the onboarding again, over a fresh check; it steps aside by itself
  // when all is there.
  checkSetup(cx) {
    this.onboard = "on"; this.page = "list"; this.armed = null; this.showKeys = false;
    this.recheck(cx);
  }

  // "Check again", or what runs instead: the setup tab being watched, a check.
  recheckButton(t) {
    const watching = Date.now() < this.hub.setupUntil;
    return watching || this.rechecking ? this.progress(t, "prc-setup-busy", watching ? this.t.setup_watching : this.t.setup_checking, t.info)
      : this.button(t, "prc-setup-recheck", this.t.setup_recheck, (cx) => this.recheck(cx), { kind: "primary" });
  }

  // Whether the onboarding shows instead of the list: "on" while a blocker is missing (or, at a
  // start after one was, until the first check says otherwise), "ready" for a moment once all
  // is there, "off" otherwise. Called every second; true when it changed.
  updateOnboarding() {
    const h = this.hub, before = this.onboard;
    if (h.checked && !this.rechecking) {
      const blocked = h.blockers().length > 0;
      localStorage.setItem("prc.ready", blocked ? "0" : "1");
      if (blocked) this.onboard = "on";
      else if (this.onboard === "on") { this.onboard = "ready"; this.readySince = Date.now(); }
      else if (this.onboard === "ready" && Date.now() - this.readySince >= READY_MS) this.onboard = "off";
    }
    return this.onboard !== before;
  }

  // The onboarding: every requirement as one row, checked (spinner), there (✓), missing and
  // only yours to fix (✗ red: the review agent), missing and fixed with a click (✗: gh, its
  // login), waiting on another row (○), or optional (⚠: sh, git).
  onboarding(t) {
    const h = this.hub, s = this.t, c = h.config, os = h.os;
    const p = new Set(h.setupProblems());
    const fixes = this.setupFixes();
    const checked = h.checked && !this.rechecking, ready = this.onboard === "ready";
    const label = (id) => core.PANEL_AGENTS.find((a) => a.id === id)?.label ?? id;
    const row = (id, title, state, text, problem = null) => ({ id, title, state, text, problem });
    const rows = [];
    // 1. The review agent: nothing reviews without one, and only the person can install it.
    if (!checked) rows.push(row("agent", s.ob_agent, "checking", s.ob_checking));
    else if (p.has("agent")) rows.push(row("agent", s.ob_agent, "red", null, "agent"));
    else if (p.has("agent_selected")) rows.push(row("agent", s.ob_agent, "red", null, "agent_selected"));
    else if (p.has("agent_login") && !this.loginSkipped()) rows.push(row("agent", s.ob_agent, "warn", label(c.agent), "agent_login"));
    else rows.push(row("agent", s.ob_agent, "ok", c.agent === "command" ? s.ob_own_command : label(c.agent)));
    // 2. gh, new enough. 3. Its login.
    const logins = (h.hosts ?? []).filter((x) => x.ok).map((x) => `${x.login} @ ${x.host}`).join(", ");
    if (!checked) rows.push(row("gh", s.ob_gh, "checking", s.ob_checking), row("login", s.ob_login, "checking", s.ob_checking));
    else if (p.has("gh")) rows.push(row("gh", s.ob_gh, "todo", null, "gh"), row("login", s.ob_login, "wait", s.ob_wait_gh));
    else {
      rows.push(p.has("gh_old") ? row("gh", s.ob_gh, "todo", null, "gh_old") : row("gh", s.ob_gh, "ok", h.gh === "gh" ? s.ob_installed : h.gh));
      if (p.has("gh_old")) rows.push(row("login", s.ob_login, "wait", s.ob_wait_gh));
      else rows.push(p.has("gh_login") ? row("login", s.ob_login, "todo", null, "gh_login") : row("login", s.ob_login, "ok", logins));
    }
    // 4. sh, on Windows only (macOS and Linux always have one). 5. git, for the checks' searches.
    const kind = os?.kind ?? appWindow()?.platform;
    if (kind === "windows") rows.push(!checked ? row("sh", s.ob_sh, "checking", s.ob_checking) : p.has("sh") ? row("sh", s.ob_sh, "warn", null, "sh") : row("sh", s.ob_sh, "ok", h.sh));
    rows.push(!checked ? row("git", s.ob_git, "checking", s.ob_checking) : p.has("git") ? row("git", s.ob_git, "warn", null, "git") : row("git", s.ob_git, "ok", s.ob_installed));

    const red = rows.some((r) => r.state === "red");
    const [title, titleColor] = ready ? [`✓ ${s.ob_title_ready}`, t.success] : !checked ? [s.ob_title_checking, t.foreground]
      : red ? [`⚠ ${s.ob_title_red}`, t.error] : [s.ob_title, t.foreground];
    const mark = (r) => {
      const box = div().flex_none().w(18).text_size(this.s.body).font_semibold();
      if (r.state === "checking") return box.text_color(t.dim).child(svg(icon("spinner")).size(this.s.body).spin(900));
      const [glyph, color] = { ok: ["✓", t.success], red: ["✗", t.error], todo: ["✗", t.foreground], wait: ["○", t.dim], warn: ["⚠", t.warn] }[r.state];
      return box.text_color(color).child(glyph);
    };
    // A row's buttons: the first one stands out, the others are quieter, side by side.
    const buttons = (prefix, actions) => h_flex().w_full().gap(8).children(actions.map(([text, onClick], i) =>
      this.button(t, `${prefix}-${i}`, text, onClick, { grow: true })));
    const rowView = (r) => {
      const [, how, actions] = r.problem ? fixes[r.problem] : [null, null, []];
      const st = r.problem ? s.ob_status[r.problem] : null;
      const text = st ? (typeof st === "function" ? st(label(c.agent)) : st) : r.text;
      return h_flex().id(`prc-ob-${r.id}`).w_full().gap(6).items_start()
        .child(mark(r))
        .child(v_flex().flex_1().min_w(0).gap(3)
          .child(h_flex().gap(8).items_center()
            .child(div().flex_none().text_size(this.s.body).font_medium().text_color(r.state === "red" ? t.error : t.foreground).child(r.title))
            .when(Boolean(text), (el) => el.child(div().min_w(0).truncate().text_size(this.s.small)
              .text_color(r.state === "red" ? t.error : r.problem ? t.foreground : t.muted).child(text))))
          .when(Boolean(how), (el) => el.child(div().text_size(this.s.small).text_color(t.muted).child(how)))
          .when(r.state === "warn", (el) => el.child(div().text_size(this.s.tiny).text_color(t.dim).child(s.ob_optional)))
          .when(actions.length > 0, (el) => el.child(buttons(`prc-ob-fix-${r.id}`, actions))));
    };
    const all = checked && !ready ? this.installAllButton(t) : null;
    return v_flex().id("prc-onboarding").flex_1().min_h(0).overflow_y_scrollbar().p(12).gap(12)
      .child(v_flex().gap(4)
        .child(div().text_size(this.s.h1).font_semibold().text_color(titleColor).child(title))
        .child(div().text_size(this.s.small).text_color(t.muted).child(ready ? s.ob_ready : s.ob_intro(core.osLabel(os)))))
      .when(Boolean(all), (el) => el.child(all))
      .child(v_flex().p(10).gap(12).rounded(8).bg(t.card).border_1()
        .border_color(red ? alpha(t.error, "66") : t.border)
        .children(rows.map(rowView)))
      .when(checked && !ready, (el) => el.child(this.recheckButton(t)));
  }

  // "It works, hide this" on the login warning: for the agent it was said for, until the status
  // says logged in (then it is cleared, so a later logout warns again).
  loginSkipped() {
    const login = this.hub.agentLogin;
    if (login?.ok === true) localStorage.removeItem("prc.loginSkipped");
    return localStorage.getItem("prc.loginSkipped") === this.hub.config.agent;
  }

  // Above the list, once the onboarding is done: what only stops some reviews (sh, git, the
  // agent's login).
  warnCard(t) {
    // Without git reviews still run, only the checks' free searches don't: once waved off, the
    // card leaves it out until git is there.
    if (this.hub.tools?.git) localStorage.removeItem("prc.gitSkipped");
    const skipGit = localStorage.getItem("prc.gitSkipped") === "1";
    const warns = this.hub.setupProblems().filter((p) => p === "sh" || (p === "git" && !skipGit) || (p === "agent_login" && !this.loginSkipped()));
    if (!warns.length) return null;
    const fixes = this.setupFixes();
    return v_flex().id("prc-setup-warn").flex_none().mx(8).mt(8).p(10).gap(8).rounded(8)
      .bg(alpha(t.warn, "12")).border_1().border_color(alpha(t.warn, "55"))
      .child(div().text_size(this.s.small).font_semibold().text_color(t.warn).child(`⚠ ${this.t.ob_warn_title}`))
      .children(warns.map((id) => {
        const [what, how, actions] = fixes[id];
        return v_flex().gap(4)
          .child(div().text_size(this.s.body).font_medium().text_color(t.foreground).child(what))
          .child(div().text_size(this.s.small).text_color(t.muted).child(how))
          .when(actions.length > 0, (el) => el.child(h_flex().w_full().gap(8).children(actions.map(([text, onClick], i) =>
            this.button(t, `prc-warn-${id}-${i}`, text, onClick, { grow: true })))));
      }))
      .child(this.recheckButton(t));
  }

  // A tab on this computer, even when the shown space is on another machine: installs and logins
  // are for the gh the panel runs, here.
  openLocalTab(name, argv) {
    const local = spaces().find((sp) => !sp.machine);
    if (local) run("tab.new", { space: local.id, name, argv });
    else run("space.new", { machine: "", name, argv });
  }

  openSettings(cx) {
    if (this.page === "settings") { this.page = this.prevPage ?? "list"; }
    else {
      this.prevPage = this.page; this.page = "settings"; this.fillSettingsFields();
      cx.spawn(async (cx) => { await this.hub.detect(true); cx.notify(); });
    }
    this.armed = null;
    this.showKeys = false;
    cx.notify();
  }

  // What the status line shows that changes with time alone: the poll's age (in minutes, so it
  // changes once a minute) and whether a notice is still up.
  statusStamp() {
    const h = this.hub;
    return `${core.agoCoarse(h.state.lastPollAt)}|${Boolean(h.notice && Date.now() - h.notice.at < NOTICE_MS)}|${core.agoCoarse(h.rateLimitedUntil ? 2 * Date.now() - h.rateLimitedUntil : null)}`;
  }

  // One line: when the list was updated and what it searches (a click opens the settings), then
  // only what needs attention: rate limits, failing hosts, errors, config problems, notices.
  statusLine(t) {
    const h = this.hub, s = h.state;
    const err = s.lastError;
    const notice = h.notice && Date.now() - h.notice.at < NOTICE_MS ? h.notice : null;
    const line = h.polling ? this.t.polling : s.lastPollAt ? this.t.last_poll(core.agoCoarse(s.lastPollAt)) : this.t.never_polled;
    const c = h.config;
    const hosts = core.searchHosts(c, h.hosts);
    const summary = [
      hosts.length > 1 ? this.t.filter_hosts(hosts.length) : hosts[0],
      c.repos.length ? this.t.filter_repos(c.repos.length) : this.t.filter_all_repos,
      c.ignore_repos.length ? this.t.filter_ignored(c.ignore_repos.length) : null,
    ].filter(Boolean).join(" · ");
    const toSettings = (_e, cx) => { if (this.page !== "settings") this.openSettings(cx); };
    const hostErrors = Object.entries(h.hostErrors ?? {});
    const limited = h.rateLimitedUntil;
    const warns = !h.configError && (h.configWarnings?.length ?? 0) > 0;
    // The summary belongs to the list; the detail and settings pages keep only what needs attention.
    const list = this.page === "list";
    const drafts = list ? this.draftSwitch(t) : null;
    if (!list && !limited && !hostErrors.length && !err && !h.configError && !warns && !notice) return null;
    // "updated …" refreshes (a spinner while it runs); what is searched opens the settings.
    const updated = h_flex().id("prc-updated").flex_none().gap(4).items_center().rounded(4).cursor_pointer()
      .text_color(t.dim).hover((st) => st.text_color(t.foreground))
      .tooltip(this.t.tip_refresh).accessibility_label(this.t.tip_refresh)
      .on_mouse_down("left", stop).on_click(() => h.refresh())
      .child(h.polling ? svg(icon("spinner")).size(this.s.small).spin(900) : svg(icon("refresh")).size(this.s.small))
      .child(line);
    return v_flex().flex_none().px(12).py(5).gap(3).border_b(1).border_color(t.border).text_size(this.s.small)
      .when(list, (el) => el.child(h_flex().w_full().gap(4).items_center()
        .child(updated)
        .child(div().flex_none().text_color(t.dim).child("·"))
        .child(div().id("prc-filter").flex_1().min_w(0).text_color(t.dim).truncate().cursor_pointer().hover((st) => st.text_color(t.foreground))
          .tooltip(this.t.tip_settings).on_mouse_down("left", stop).on_click(toSettings).child(summary))
        .when(Boolean(drafts), (e) => e.child(drafts))))
      .when(Boolean(limited), (el) => el.child(div().text_color(t.attention).truncate().child(this.t.rate_limited(core.ago(Date.now() - Math.max(0, limited - Date.now()))))))
      .children(hostErrors.map(([host, message]) => h_flex().w_full().gap(8).items_center()
        .child(div().id(`prc-hosterr-${host}`).flex_1().min_w(0).text_color(t.attention).truncate().cursor_pointer()
          .tooltip(h.hostHints?.[host] ?? message)
          // Single sign-on missing: the click opens where to grant it; any other failure, the settings.
          .on_mouse_down("left", stop).on_click((e, cx) => (h.hostFixUrls?.[host] ? h.openUrl(h.hostFixUrls[host]) : toSettings(e, cx)))
          .child(this.t.host_failed(host, message)))
        // And the fix itself: gh's login refresh in a terminal tab (one click, the rest in the browser).
        .when(Boolean(h.hostFixUrls?.[host]), (el) => el.child(this.textButton(t, `prc-login-${host}`,
          Date.now() - h.loginFixAt < 300000 ? this.t.login_waiting : this.t.login_refresh,
          () => h.refreshLogin(host), { compact: true, tooltip: this.t.login_refresh_hint(host) })))))
      .when(Boolean(err), (el) => el.child(div().text_color(t.error).child(`${this.t.err_gh} (${err.message})`)))
      .when(Boolean(h.configError), (el) => el.child(div().text_color(t.error).child(h.configError)))
      .when(warns, (el) => el.child(div().id("prc-warn").text_color(t.attention).truncate().cursor_pointer()
        .on_mouse_down("left", stop).on_click(toSettings)
        .child(`⚠ ${this.t.config_warnings(h.configWarnings.length)}: ${h.configWarnings[0]}`)))
      .when(Boolean(notice), (el) => el.child(div().text_color(notice.level === "error" ? t.error : notice.level === "success" ? t.success : t.muted).child(notice.text)));
  }

  // A lane's color, as Herdr's agents list uses them: blocked = waits on you, working = runs.
  laneColor(t, p) {
    if (p.reason === "reviewing") return t.running;
    return { now: t.attention, next: t.accent, later: t.dim, done: t.finished }[p.lane] ?? t.muted;
  }

  // The title with a conventional-commit prefix ("chore(deps):") in `dim`: the words after it are
  // what tells one PR from the next.
  titleText(t, title, color, strong) {
    const m = /^([a-z]+(?:\([^)]*\))?!?:)\s+(.+)$/i.exec(title);
    return h_flex().flex_1().min_w(0).gap(4).items_center().text_size(this.s.body)
      .when(Boolean(m), (el) => el.child(div().flex_none().max_w(140).truncate().text_color(t.dim).child(m[1])))
      .child(div().flex_1().min_w(0).truncate().text_color(color).when(strong, (el) => el.font_medium()).child(m ? m[2] : title));
  }

  // A PR row, two lines. Line 1: a dot in the lane's color, the title and how long it has waited
  // for you (red when overdue under Needs you). Line 2: why, as a badge in the lane's color (a
  // quiet grey where it can wait), the author, the number (with the repo when the list shows
  // several), CI and the size of the change. The tooltip says why in full.
  row(t, entry, i) {
    const pr = entry.pr, p = entry.priority;
    // The keyboard cursor only while the panel has the keyboard; otherwise it reads as a pick.
    const selected = i === this.cursor && this.focused;
    const color = this.laneColor(t, p);
    const running = p.reason === "reviewing";
    const strong = p.lane === "now" || running;
    const quiet = (p.lane === "done" || p.lane === "later") && !running;
    const ci = p.ci === "SUCCESS" ? ["✓", t.success] : p.ci === "FAILURE" || p.ci === "ERROR" ? ["✗", t.error] : p.ci ? ["•", t.dim] : null;
    const waitColor = p.overdue && p.lane === "now" ? t.attention : t.dim;
    const pulse = (el, from) => (running ? el.loop("opacity", { from, to: 1, period: 1200 }) : el);
    const reason = this.t.reason(p, entry);
    const waited = p.lane !== "done" ? core.ago(Date.now() - p.waited) : null;
    const number = this.showRepo ? `${core.repoName(pr.repo)}#${pr.number}` : `#${pr.number}`;
    const label = [pr.title, reason, pr.author, `${pr.repo}#${pr.number}`, waited].filter(Boolean).join(", ");
    const small = (text, c = t.dim) => div().flex_none().text_size(this.s.small).text_color(c).child(text);
    const tint = quiet ? t.muted : color;
    const badge = pulse(div().flex_none().px(7).rounded(999).text_size(this.s.tiny).font_semibold()
      .text_color(tint).bg(alpha(tint, quiet ? "14" : "1f")).border_1().border_color(alpha(tint, quiet ? "26" : "55")).child(reason), 0.45);
    // "Later" on the row under the pointer (or the keyboard's), for a PR that needs you or is next,
    // or one put off: its choices open in the row itself.
    const canLater = this.canSnooze(p);
    const menu = canLater && this.snoozeMenu === entry.key;
    const later = canLater && (menu || selected || this.hoverRow === entry.key);
    return v_flex().id(`prc-row-${entry.key}`).w_full().flex_none().px(10).py(7).gap(4).rounded(7).cursor_pointer()
      .when(selected, (e) => e.bg(t.selected)).hover((st) => st.bg(t.hover))
      .tooltip(this.t.why(p, entry)).accessibility_label(label)
      .on_hover((hovered, cx) => {
        const next = hovered ? entry.key : this.hoverRow === entry.key ? null : this.hoverRow;
        if (next !== this.hoverRow) { this.hoverRow = next; cx.notify(); }
      })
      .on_click((_e, cx) => { this.cursor = i; this.openDetail(entry.key, cx); this.handle.focus(); })
      .child(h_flex().w_full().gap(7).items_center()
        .child(pulse(div().flex_none().w(7).h(7).rounded(4).bg(color), 0.35))
        .child(this.titleText(t, pr.title, quiet ? t.muted : t.foreground, strong))
        .when(Boolean(waited), (e) => e.child(small(waited, waitColor))))
      .child(h_flex().w_full().pl(14).gap(6).items_center()
        .child(badge)
        .child(div().min_w(0).truncate().text_size(this.s.small).text_color(t.muted).child(`@${pr.author}`))
        .child(small(number))
        .when(Boolean(ci), (e) => e.child(small(ci[0], ci[1])))
        .child(div().flex_1())
        .when(menu, (e) => e.child(this.snoozeChoices(t, entry, p)))
        // "Later" keeps its place while hidden (invisible, not absent): the row neither grows nor
        // shifts when the pointer comes; +/− stay at the right edge.
        .when(!menu, (e) => e
          .when(canLater, (el) => el.child(this.laterButton(t, `prc-later-${entry.key}`, entry, p).when(!later, (b) => b.invisible())))
          .child(small(`+${pr.additions ?? 0}`, alpha(t.success, "cc")))
          .child(small(`−${pr.deletions ?? 0}`, alpha(t.error, "cc")))))
      .when(Boolean(entry.error), (e) => e.child(div().w_full().pl(14).truncate().text_size(this.s.small).text_color(t.error).child(entry.error.message)));
  }

  // The header count's tooltip: how many need you, and how many of them the repo pills hide.
  nowBadgeTip(all) {
    const shown = this.groups().now.length;
    return all > shown && !this.query ? this.t.tip_now_badge_hidden(all, all - shown) : this.t.tip_now_badge(all);
  }

  // Whether a PR can be put off (needs you, or is next) or brought back (put off).
  priorityFor(entry) {
    return core.priorityOf(entry, { ...this.hub.laneCtx, me: this.hub.laneCtx.meOf(entry.pr.host ?? core.hostOf(entry.pr.url)) });
  }

  canSnooze(p) { return p.reason === "snoozed" || ((p.lane === "now" || p.lane === "next") && p.reason !== "reviewing"); }

  // A small "🕒 Later" (or "Show again" for one put off): opens the choices where it is.
  laterButton(t, id, entry, p) {
    const s = this.t, back = p.reason === "snoozed";
    return h_flex().id(id).flex_none().gap(4).items_center().px(6).py(1).rounded(6).cursor_pointer()
      .border_1().border_color(t.border).text_size(this.s.small).text_color(t.muted)
      .hover((st) => st.bg(t.hover).text_color(t.foreground))
      .tooltip(back ? s.snoozed_until(s.day(entry.snooze.until)) : s.snooze_hint).accessibility_label(back ? s.snooze_undo : s.snooze_btn)
      .on_mouse_down("left", stop)
      .on_click((_e, cx) => {
        cx.stop_propagation();
        if (back) this.hub.unsnooze(entry.key);
        else this.snoozeMenu = this.snoozeMenu === entry.key ? null : entry.key;
        cx.notify();
      })
      .child(svg(icon("clock")).size(this.s.small))
      .child(back ? s.snooze_undo : s.snooze_btn);
  }

  // "1 day · 2 days · 1 week ✕": puts the PR off; ✕ closes the choices.
  snoozeChoices(t, entry) {
    const s = this.t, key = entry.key;
    const pick = (d) => () => { this.hub.snooze(key, d); this.snoozeMenu = null; };
    // The Later button's padding and (clear) border: the row keeps its height when they open.
    return h_flex().flex_none().gap(6).items_center().py(1).border_1().border_color(CLEAR)
      .child(div().text_size(this.s.small).text_color(t.dim).child(s.snooze_label))
      .child(this.textLinks(t, [
        ...core.SNOOZE_DAYS.map((d) => [`prc-snooze-${key}-${d}`, s.snooze_days(d), pick(d)]),
        [`prc-snooze-${key}-x`, "✕", () => { this.snoozeMenu = null; }],
      ]));
  }

  // Under the detail page's header, while its clock is on: the choices, or until when it is off.
  snoozeBar(t, entry, p) {
    const s = this.t, key = entry.key;
    return h_flex().id("prc-snooze-bar").flex_none().w_full().px(12).py(6).gap(8).items_center().border_b(1).border_color(t.border)
      .bg(alpha(t.info, "0f"))
      .child(svg(icon("clock")).size(this.s.small).flex_none().text_color(t.info))
      .when(p.reason === "snoozed", (el) => el
        .child(div().flex_1().min_w(0).truncate().text_size(this.s.small).text_color(t.info).child(s.snoozed_until(s.day(entry.snooze.until))))
        .child(this.textLinks(t, [["prc-unsnooze", s.snooze_undo, () => { this.hub.unsnooze(key); this.snoozeMenu = null; }]])))
      .when(p.reason !== "snoozed", (el) => el
        .child(div().flex_1().min_w(0).truncate().text_size(this.s.small).text_color(t.muted).child(s.snooze_hint))
        .child(this.snoozeChoices(t, entry)));
  }

  // A merged or closed PR: like a row, the badge saying merged or closed and how you were part of it.
  closedRow(t, c) {
    const s = this.t;
    const color = c.merged ? t.finished : t.dim;
    const number = this.showRepo ? `${core.repoName(c.repo)}#${c.number}` : `#${c.number}`;
    const state = c.merged ? s.closed_merged : s.closed_closed;
    const small = (text, col = t.dim) => div().flex_none().text_size(this.s.small).text_color(col).child(text);
    return v_flex().id(`prc-closed-${c.key}`).w_full().flex_none().px(10).py(7).gap(4).rounded(7).cursor_pointer()
      .hover((st) => st.bg(t.hover)).tooltip(s.tip_closed(c)).accessibility_label(`${c.title}, ${state}, ${c.key}`)
      .on_mouse_down("left", stop).on_click(() => this.hub.openUrl(c.url))
      .child(h_flex().w_full().gap(7).items_center()
        .child(div().flex_none().w(7).h(7).rounded(4).bg(color))
        .child(this.titleText(t, c.title, t.muted, false))
        .when(Boolean(c.at), (el) => el.child(small(core.ago(Date.parse(c.at))))))
      .child(h_flex().w_full().pl(14).gap(6).items_center()
        .child(div().flex_none().px(7).rounded(999).text_size(this.s.tiny).font_semibold()
          .text_color(color).bg(alpha(color, "1f")).border_1().border_color(alpha(color, "55")).child(state))
        .child(small(s.closed_why[c.why] ?? "", t.muted))
        .child(div().min_w(0).truncate().text_size(this.s.small).text_color(t.muted).child(`@${c.author}`))
        .child(small(number)));
  }

  // One of your own PRs: a dot and a badge for where it stands (your turn in the attention colour,
  // approved in green, waiting muted, lying there or a draft dim); a click opens it on GitHub.
  mineRow(t, entry, i) {
    const s = this.t, m = entry.pr, st = { state: entry.priority.detail, turn: entry.priority.turn };
    const selected = i === this.cursor && this.focused;
    // The agent's pre-review: running, or ready with its comments.
    const r = entry.review;
    const ai = entry.status === STATUS.REVIEWING ? [s.mine_reviewing, t.running]
      : r && !r.stale && [STATUS.READY_APPROVABLE, STATUS.READY_CHANGES_NEEDED].includes(entry.status) ? [s.mine_review_ready(r.inline_comments.length), t.info]
      : entry.status === STATUS.DONE ? [s.mine_review_posted, t.dim] : null;
    const color = st.turn ? t.attention : st.state === "approved" ? t.success : st.state === "waiting" || st.state === "no_reviewers" ? t.muted : t.dim;
    // Your PRs are often in repos you don't review in: always with the repo.
    const number = `${core.repoName(m.repo)}#${m.number}`;
    const since = st.state === "stale" ? m.updatedAt : m.pushedAt ?? m.createdAt;
    // Years for what lies there that long ("11y", not "4158d").
    const when = (iso) => { const d = (Date.now() - (Date.parse(iso) || Date.now())) / 86400000; return d >= 365 ? `${Math.floor(d / 365)}y` : core.ago(iso); };
    const state = s.mine_state[st.state](when(since));
    const small = (text, col = t.dim) => div().flex_none().text_size(this.s.small).text_color(col).child(text);
    return v_flex().id(`prc-mine-${m.key}`).w_full().flex_none().px(10).py(7).gap(4).rounded(7).cursor_pointer()
      .when(selected, (e) => e.bg(t.selected)).hover((h) => h.bg(t.hover)).tooltip(s.tip_mine[st.state])
      .accessibility_label(`${m.title}, ${state}${ai ? `, ${ai[0]}` : ""}, ${m.key}`)
      .on_click((_e, cx) => { this.cursor = i; this.openDetail(entry.key, cx); this.handle.focus(); })
      .child(h_flex().w_full().gap(7).items_center()
        .child(div().flex_none().w(7).h(7).rounded(4).bg(st.turn ? t.attention : st.state === "approved" ? t.success : CLEAR)
          .when(!st.turn && st.state !== "approved", (el) => el.border_1().border_color(color)))
        .child(this.titleText(t, m.title, st.state === "draft" || st.state === "stale" ? t.muted : t.foreground, false))
        .when(Boolean(m.updatedAt), (el) => el.child(small(when(m.updatedAt)))))
      .child(h_flex().w_full().pl(14).gap(6).items_center()
        .child(div().flex_none().px(7).rounded(999).text_size(this.s.tiny).font_semibold()
          .text_color(color).bg(alpha(color, "1f")).border_1().border_color(alpha(color, "55")).child(state))
        .when(m.openThreads > 0, (el) => el.child(small(s.mine_threads(m.openThreads), t.muted)))
        .when(Boolean(ai), (el) => el.child(small(ai[0], ai[1])))
        .child(div().min_w(0).truncate().text_size(this.s.small).text_color(t.dim).child(number))
        .child(div().flex_1())
        .child(small(`+${m.additions ?? 0}`, alpha(t.success, "cc")))
        .child(small(`−${m.deletions ?? 0}`, alpha(t.error, "cc"))));
  }

  // A section title with its count; foldable ones get a chevron, and maybe an action on the right.
  sectionHeader(t, id, label, o = {}) {
    const el = h_flex().id(id).w_full().flex_none().px(10).pt(12).pb(5).gap(6).items_center()
      .text_size(this.s.small).font_semibold().text_color(o.color ?? t.dim);
    const title = o.onClick
      ? h_flex().id(`${id}-t`).flex_1().min_w(0).gap(6).items_center().rounded(6).cursor_pointer().hover((s) => s.text_color(t.muted))
        .accessibility_label(label).on_click((_e, cx) => o.onClick(cx))
        .child(svg(icon(o.open ? "chevron-down" : "chevron-right")).size(this.s.small))
        .child(div().truncate().child(label))
      : div().flex_1().min_w(0).truncate().child(label);
    return el.child(title).when(Boolean(o.extra), (e) => e.child(o.extra));
  }

  // "Review N updates" for the dependency updates in "later": two clicks, since every review
  // costs. It sits in the lane's header, folded or not.
  reviewAllButton(t, list) {
    const keys = list.filter((e) => e.status === STATUS.NEW_OR_UPDATED).map((e) => e.key);
    if (!keys.length) return null;
    const armed = this.armed?.id === "review-all";
    const label = armed ? this.t.review_all_confirm(keys.length) : this.t.review_all(keys.length);
    return div().id("prc-review-all").flex_none().px(7).py(1).rounded(5).text_size(this.s.small).font_medium().cursor_pointer()
      .text_color(armed ? t.on(t.attention) : t.accent).bg(armed ? t.attention : alpha(t.accent, "1a"))
      .border_1().border_color(armed ? t.attention : alpha(t.accent, "4d"))
      .hover((s) => s.bg(armed ? t.attention : alpha(t.accent, "33"))).on_mouse_down("left", stop)
      .tooltip(this.t.review_all_hint(keys.length)).accessibility_label(label)
      .on_click((_e, cx) => this.confirm("review-all", cx, () => this.hub.reviewAll(keys)))
      .child(label);
  }

  // One pill per repo in the list, with its count. A click adds the repo to those shown (several
  // at once; none picked shows all), ⌥-click or right-click hides it; "All" clears the picks.
  pills(t) {
    const all = Object.values(this.hub.state.prs);
    const byRepo = new Map();
    for (const e of all) {
      const id = core.repoId(e.pr);
      byRepo.set(id, { id, pr: e.pr, n: (byRepo.get(id)?.n ?? 0) + 1 });
    }
    if (byRepo.size < 2) return null;
    const names = [...byRepo.values()];
    const short = (x) => core.repoName(x.pr.repo);
    const label = (x) => names.filter((y) => short(y) === short(x)).length > 1 ? x.pr.repo : short(x);
    const { inc, exc } = this.repoPick;
    // A dot on the repos with PRs that need you (or own PRs where it is your turn), whatever the
    // pills show: what filtering hides stays in sight.
    const needs = new Map();
    const lanes = this.hub.lanes();
    for (const e of [...lanes.now, ...lanes.mine.filter((x) => x.priority.turn)]) needs.set(core.repoId(e.pr), (needs.get(core.repoId(e.pr)) ?? 0) + 1);
    const pill = (id, text, n, state) => {
      const on = state === "on", off = state === "off";
      const waiting = id ? needs.get(id) ?? 0 : 0;
      return h_flex().id(`prc-pill-${id || "all"}`).flex_none().gap(4).px(8).py(2).rounded(10).cursor_pointer()
        .border_1().border_color(on ? t.accent : off ? alpha(t.error, "66") : t.border).bg(on ? alpha(t.accent, "2e") : CLEAR)
        .text_size(this.s.small).text_color(on ? t.foreground : off ? t.dim : t.muted)
        .hover((st) => st.bg(on ? alpha(t.accent, "3d") : t.hover))
        .when(Boolean(id), (el) => el.tooltip(waiting ? `${this.t.tip_now_badge(waiting)}\n${this.t.tip_pill}` : this.t.tip_pill))
        .accessibility_label(`${text}: ${n}${waiting ? `, ${this.t.tip_now_badge(waiting)}` : ""}${on ? ` (${this.t.pill_shown})` : off ? ` (${this.t.pill_hidden})` : ""}`)
        .when(waiting > 0, (el) => el.child(div().flex_none().w(6).h(6).rounded(3).bg(t.attention)))
        .on_mouse_down("left", stop)
        .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); if (id) this.pickRepo(id, cx, true); })
        .on_click((e, cx) => this.pickRepo(id, cx, Boolean(id) && Boolean(e?.modifiers?.alt)))
        .child(div().when(off, (el) => el.line_through()).child(off ? `−${text}` : text))
        .child(div().text_color(t.dim).when(off, (el) => el.line_through()).child(String(n)));
    };
    return h_flex().id("prc-pills").flex_none().w_full().flex_wrap().gap(5).px(10).py(7).border_b(1).border_color(t.border)
      .child(pill(null, this.t.pill_all, all.length, !inc.length && !exc.length ? "on" : null))
      .children(names.sort((a, b) => b.n - a.n || byName(label(a), label(b)))
        .map((x) => pill(x.id, label(x), x.n, inc.includes(x.id) ? "on" : exc.includes(x.id) ? "off" : null)));
  }

  // The Drafts switch at the end of the status line: how many drafts the search found, shown or
  // not; a click shows or hides them (include_drafts) and polls at once. Only while there are
  // drafts, or they are shown.
  draftSwitch(t) {
    const h = this.hub, on = h.config.include_drafts;
    const drafts = on ? this.reviewEntries().filter((e) => e.pr.isDraft).length : h.draftCount;
    if (!drafts && !on) return null;
    return h_flex().id("prc-drafts").flex_none().gap(4).px(7).py(1).rounded(9).cursor_pointer()
      .border_1().border_color(on ? t.accent : t.border).bg(on ? alpha(t.accent, "2e") : CLEAR)
      .text_color(on ? t.foreground : t.muted).hover((st) => st.bg(t.hover).text_color(t.foreground))
      .tooltip(on ? this.t.tip_drafts_hide : this.t.tip_drafts_show)
      .accessibility_label(`${this.t.pill_drafts}: ${drafts} (${on ? this.t.pill_shown : this.t.pill_hidden})`)
      .on_mouse_down("left", stop).on_click((_e, cx) => cx.spawn(async (cx) => { await h.toggleDrafts(); cx.notify(); }))
      .child(this.checkbox(t, on))
      .child(this.t.pill_drafts).child(div().text_color(t.dim).child(String(drafts)));
  }

  searchBar(t) {
    const focused = this.focusedState === this.searchState;
    return h_flex().id("prc-searchbar").flex_none().mx(8).mt(8).px(8).h(30).gap(6).items_center().rounded(7).bg(t.card)
      .border_1().border_color(focused ? t.focus : t.strong_border)
      .cursor_text().on_mouse_down("left", (_e, cx) => { this.searchState.focus(); cx.stop_propagation(); })
      .child(svg(icon("search")).size(this.s.body).flex_none().text_color(t.dim))
      .child(div().flex_1().min_w(0).child(Input.new(this.searchState).w_full().text_size(this.s.text).text_color(t.foreground)))
      .when(Boolean(this.query), (el) => el.child(div().id("prc-search-x").flex_none().cursor_pointer().rounded(4).p(2).text_color(t.dim)
        .hover((s) => s.text_color(t.foreground).bg(t.hover)).tooltip(this.t.search_clear).accessibility_label(this.t.search_clear)
        .on_mouse_down("left", stop).on_click((_e, cx) => this.clearSearch(cx))
        .child(svg(icon("close")).size(this.s.body))));
  }

  list(t) {
    const g = this.groups();
    const all = this.entries();
    this.cursor = Math.min(this.cursor, Math.max(0, all.length - 1));
    const children = [];
    this.rowIndex = [];
    let i = 0;
    const rows = (list) => list.forEach((e) => { this.rowIndex.push(children.length); children.push(this.row(t, e, i++)); });
    const s = this.t;
    const searching = Boolean(this.query);
    // The repo beside the number only while the list shows several.
    this.showRepo = this.repoPick.inc.length !== 1 && new Set(this.reviewEntries().map((e) => core.repoId(e.pr))).size > 1;
    const total = g.now.length + g.next.length + g.later.length + g.bots.length + g.done.length;
    if (!this.hub.state.lastPollAt && !total) {
      children.push(div().px(10).py(12).text_size(this.s.body).text_color(t.dim).child(s.loading));
    } else if (searching && !total) {
      children.push(div().px(10).py(12).text_size(this.s.body).text_color(t.dim).child(s.search_none(this.query)));
    } else {
      // PRs that need you in repos the pills hide: said where one looks, with a way to show all
      // (never "nothing needs you" while something does).
      const hiddenNow = searching ? 0 : Math.max(0, this.hub.counts().now - g.now.length);
      const showAll = hiddenNow ? this.textButton(t, "prc-now-hidden", s.now_hidden(hiddenNow), (cx) => this.pickRepo(null, cx),
        { compact: true, tooltip: s.now_hidden_hint }) : null;
      // Nothing needs you: one line, so the lanes below move up.
      if (g.now.length) {
        children.push(this.sectionHeader(t, "prc-now", s.lane_now(g.now.length), { color: t.attention, extra: showAll }));
        rows(g.now);
      } else if (hiddenNow) {
        children.push(this.sectionHeader(t, "prc-now", s.lane_now_title, { color: t.attention, extra: showAll }));
      } else if (!searching) {
        children.push(this.sectionHeader(t, "prc-now", s.lane_now_title, {
          extra: div().flex_none().font_normal().text_color(t.success).child(s.lane_now_empty) }));
      }
      if (g.next.length) {
        children.push(this.sectionHeader(t, "prc-next", s.lane_next(g.next.length)));
        rows(g.next);
      }
      // What can wait: the PRs, then the bots' dependency updates; "Review N updates" in the
      // lane's header.
      const later = g.later.length + g.bots.length;
      if (later) {
        const open = this.isOpen("later") || searching;
        children.push(this.sectionHeader(t, "prc-later", s.lane_later(later),
          { open, onClick: (cx) => this.toggleSection("later", cx), extra: this.reviewAllButton(t, g.bots) }));
        if (open) { rows(g.later); rows(g.bots); }
      }
      if (g.done.length) {
        const open = this.isOpen("done") || searching;
        children.push(this.sectionHeader(t, "prc-done", `${s.section_done} (${g.done.length})`, { open, onClick: (cx) => this.toggleSection("done", cx) }));
        if (open) rows(g.done);
      }
      const keep = this.keeps();
      // Your own open PRs, where you are the author: your turn first. Their own count and dot,
      // never in the header's or the Dock's.
      const mine = g.mine;
      // Like "Needs you": own PRs the pills hide are named, with a way to show all repos.
      const hiddenMine = searching ? 0 : this.hub.lanes().mine.length - mine.length;
      if (mine.length || hiddenMine) {
        const open = this.isOpen("mine") || searching;
        const turns = mine.filter((e) => e.priority.turn).length;
        const extra = turns || hiddenMine ? h_flex().flex_none().gap(8).items_center()
          .when(turns > 0, (el) => el.child(h_flex().flex_none().gap(5).items_center().font_normal().text_color(t.attention)
            .child(div().flex_none().w(6).h(6).rounded(3).bg(t.attention)).child(s.mine_turns(turns))))
          .when(hiddenMine > 0, (el) => el.child(this.textButton(t, "prc-mine-hidden", s.now_hidden(hiddenMine), (cx) => this.pickRepo(null, cx),
            { compact: true, tooltip: s.mine_hidden_hint }))) : null;
        children.push(this.sectionHeader(t, "prc-mine", `${s.section_mine} (${mine.length})`, { open, onClick: (cx) => this.toggleSection("mine", cx), extra }));
        if (open) mine.forEach((e) => { this.rowIndex.push(children.length); children.push(this.mineRow(t, e, i++)); });
      }
      // Merged or closed PRs you wrote, reviewed or commented on, newest first; a click opens it.
      const closed = Object.values(this.hub.state.closed ?? {}).filter((c) => !keep || keep(c))
        .sort((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0));
      if (closed.length) {
        const open = this.isOpen("closed") || searching;
        children.push(this.sectionHeader(t, "prc-closed", `${s.section_closed} (${closed.length})`, { open, onClick: (cx) => this.toggleSection("closed", cx) }));
        if (open) children.push(...closed.map((c) => this.closedRow(t, c)));
      }
    }
    const pills = this.pills(t);
    const scroller = div().flex_1().min_h(0).relative()
      .child(v_flex().id("prc-list").absolute().inset_0().overflow_y_scroll().track_scroll(this.scroll).p(6).gap(2).children(children))
      .child(Scrollbar.vertical("prc-list").absolute().inset_0());
    return v_flex().flex_1().min_h(0)
      .when(this.searchOpen || searching, (el) => el.child(this.searchBar(t)))
      .when(Boolean(pills), (el) => el.child(pills)).child(scroller);
  }

  // A section's title, with small actions on the right.
  sectionTitle(t, title, extra = null) {
    return h_flex().w_full().gap(8).items_center()
      .child(div().flex_1().min_w(0).text_size(this.s.small).font_semibold().text_color(t.dim).child(title.toUpperCase()))
      .when(Boolean(extra), (el) => el.child(extra));
  }

  section(t, title, body, extra = null) {
    return v_flex().w_full().gap(6).child(this.sectionTitle(t, title, extra)).child(body);
  }

  // Small text links beside a section title ("All · None", "Edit").
  textLinks(t, links) {
    return h_flex().flex_none().gap(8).text_size(this.s.small).children(links.map(([id, label, onClick]) =>
      div().id(id).text_color(t.muted).cursor_pointer().rounded(4).px(2).hover((s) => s.text_color(t.foreground).bg(t.hover))
        .accessibility_label(label).on_mouse_down("left", stop).on_click((_e, cx) => { onClick(cx); cx.notify(); }).child(label)));
  }

  // Only TextView text can be selected with the mouse (divs cannot). A selectable view reports
  // its selection, and ⌘C / Ctrl+C copies it (see onKey).
  selectable(id, view) {
    return view.selectable(true).on_selection_change((selection, _cx) => {
      if (selection) this.selection = { id, text: selection.text };
      else if (this.selection?.id === id) this.selection = null;
    });
  }

  // Plain text (a comment, a question, an error) that can be selected and copied.
  copyable(id, text, size, color, o = {}) {
    return div().w_full().text_size(size).text_color(color).when(Boolean(o.bold), (el) => el.font_semibold())
      .child(this.selectable(id, TextView.html(id, `<span>${escapeHtml(text)}</span>`).w_full()));
  }

  // GitHub's Markdown with its HTML: <details> as foldable blocks (folded as on GitHub, unless
  // `open`), the other known tags as their Markdown (core.richText); raw HTML stays off.
  rich(t, id, text, size = this.s.body) {
    let blocks = this.richCache.get(text);
    if (!blocks) {
      blocks = core.richText(text);
      if (this.richCache.size > 60) this.richCache.clear();
      this.richCache.set(text, blocks);
    }
    return this.richBlocks(t, id, blocks, size);
  }

  richBlocks(t, id, blocks, size) {
    return v_flex().w_full().gap(8).children(blocks.map((b, i) => {
      const bid = `${id}-${i}`;
      if (b.kind === "text") return this.selectable(bid, TextView.markdown(bid, b.text).raw_html(false).w_full().text_size(size));
      const open = this.openBlocks.get(bid) ?? b.open;
      return v_flex().w_full().rounded(7).border_1().border_color(t.border).bg(alpha(t.foreground, "06"))
        .child(h_flex().id(`${bid}-h`).w_full().px(8).py(6).gap(6).items_center().rounded(7).cursor_pointer().hover((s) => s.bg(t.hover))
          .accessibility_label(plain(b.summary)).on_mouse_down("left", stop)
          .on_click((_e, cx) => { this.openBlocks.set(bid, !open); cx.notify(); })
          .child(svg(icon(open ? "chevron-down" : "chevron-right")).size(this.s.small).flex_none().text_color(t.muted))
          .child(div().flex_1().min_w(0).text_size(size).font_medium().text_color(t.foreground).child(plain(b.summary))))
        .when(open, (el) => el.child(div().w_full().px(10).pt(2).pb(10).child(this.richBlocks(t, bid, b.body, size))));
    }));
  }

  // The lines of the diff a comment points at, its own line marked in the theme's selection.
  snippet(t, lines) {
    const mono = settings().font_family ?? "JetBrains Mono";
    return v_flex().w_full().py(3).rounded(5).bg(alpha(t.foreground, "0a")).border_1().border_color(t.border)
      .font_family(mono).text_size(this.s.tiny)
      .children(lines.map((l) => h_flex().w_full().px(6).gap(6)
        .when(l.target, (el) => el.bg(t.mark))
        .child(div().flex_none().w(30).text_color(t.dim).child(l.n === null ? "" : String(l.n)))
        .child(div().flex_none().w(8).text_color(l.kind === "+" ? t.success : l.kind === "-" ? t.error : t.dim).child(l.kind === " " ? "" : l.kind))
        .child(div().flex_1().min_w(0).truncate().text_color(l.target ? t.foreground : t.muted).child(l.text || " "))));
  }

  // A comment's suggested change: the new lines, as GitHub shows a suggestion.
  suggestionBlock(t, entry, c) {
    const mono = settings().font_family ?? "JetBrains Mono";
    return v_flex().w_full().gap(3)
      .child(h_flex().w_full().gap(6).items_center()
        .child(div().flex_1().min_w(0).text_size(this.s.tiny).font_semibold().text_color(t.success).tooltip(this.t.suggestion_hint).child(this.t.suggestion_title))
        .child(this.textLinks(t, [[`prc-sugg-x-${c.id}`, this.t.suggestion_drop, () => this.hub.dropSuggestion(entry.key, c.id)]])))
      .child(v_flex().w_full().py(3).rounded(5).bg(alpha(t.success, "14")).border_1().border_color(alpha(t.success, "40"))
        .font_family(mono).text_size(this.s.tiny)
        .children(c.suggestion.split("\n").map((line) => h_flex().w_full().px(6).gap(6)
          .child(div().flex_none().w(8).text_color(t.success).child("+"))
          .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(line.replace(/\t/g, "  ") || " ")))));
  }

  // `z`: puts the PR off for a day, or brings one put off back (nothing is posted or spent).
  snoozeKey(entry, cx) {
    if (core.snoozed(entry)) this.hub.unsnooze(entry.key);
    else {
      const p = core.priorityOf(entry, { ...this.hub.laneCtx, me: this.hub.laneCtx.meOf(entry.pr.host ?? core.hostOf(entry.pr.url)) });
      if (p.lane === "now" || p.lane === "next") this.hub.snooze(entry.key, 1);
    }
    cx.notify();
  }

  // Beside a run that stopped at its cost limit: where to raise it.
  settingsLink(t, id) {
    return this.textButton(t, id, this.t.open_settings, (cx) => { if (this.page !== "settings") this.openSettings(cx); }, { compact: true });
  }

  // What a check in the repository may cost at most: Claude Code's limit (verify_cost_usd), or
  // null when the agent has none.
  verifyLimit() {
    const c = this.hub.config;
    return c.agent === "claude" && c.verify_cost_usd > 0 ? c.verify_cost_usd.toFixed(2) : null;
  }

  // The review's checks outside the diff: each question with what the search in the PR's files
  // found and its verdict; while one is open, the choice to have an agent check it in the
  // repository (at most verify_cost_usd) or to check it yourself.
  checksCard(t, entry) {
    const r = entry.review, s = this.t, h = this.hub, key = entry.key;
    const checks = r.checks;
    const open = core.openChecks(r);
    const searching = h.checking.has(key);
    const verifying = Boolean(entry.verifying) || h.verifyStarting.has(key);
    const comments = new Map(r.inline_comments.map((c) => [c.id, c]));
    const look = {
      open: t.dim, unclear: t.muted, manual: t.info, confirmed: t.attention, breaks: t.attention,
      no_issue: t.muted, nothing_breaks: t.muted, no_uses: t.muted, used: t.muted,
    };
    const row = (k) => {
      const v = core.checkVerdict(k);
      const color = look[v.label] ?? t.dim;
      const c = k.comment ? comments.get(k.comment) : null;
      const found = k.hits ? (k.hits.files ? s.check_found(k.hits.files, k.hits.sample.map(shortPath).join(", ")) : s.check_not_found(k.search, k.paths)) : null;
      return v_flex().w_full().gap(3).py(4)
        .child(h_flex().w_full().gap(6).items_start()
          .child(div().flex_none().mt(1).px(7).rounded(999).text_size(this.s.tiny).font_semibold().text_color(color).bg(alpha(color, "1f")).child(s.check_label[v.label]))
          .child(div().flex_1().min_w(0).text_size(this.s.text).text_color(v.attention ? t.foreground : t.muted).child(k.question)))
        .child(div().pl(4).text_size(this.s.small).text_color(t.dim).child([
          c ? `${c.id} · ${shortPath(c.path)}${c.line ? `:${c.line}` : ""}` : null,
          found, k.note ? `${k.by === "agent" ? s.check_by_agent : s.check_by_search}: ${k.note}` : null,
        ].filter(Boolean).join(" · ")));
    };
    // What still asks something of the person shows; what is settled without an issue folds into
    // one line, open on a click: a review whose checks all came out fine stays one line long.
    const attention = checks.filter((k) => core.checkVerdict(k).attention);
    const fine = checks.filter((k) => !core.checkVerdict(k).attention);
    const showFine = this.openChecks.has(key);
    const fineLine = fine.length
      ? h_flex().id("prc-checks-fine").w_full().gap(6).items_center().py(3).cursor_pointer().rounded(5).text_size(this.s.small).text_color(t.muted)
        .hover((st) => st.text_color(t.foreground)).on_mouse_down("left", stop)
        .on_click((_e, cx) => { if (showFine) this.openChecks.delete(key); else this.openChecks.add(key); cx.notify(); })
        .child(svg(icon(showFine ? "chevron-down" : "chevron-right")).size(this.s.small).flex_none())
        .child(div().flex_1().min_w(0).child(s.checks_fine(fine.length)))
      : null;
    const busy = searching ? s.checks_searching : verifying ? s.checks_verifying(entry.verifying?.agent ?? core.agentLabel(h.config), this.verifyLimit()) : null;
    // Open checks without the PR's files (the search never ran, or Herdr restarted meanwhile):
    // search again. With them: the agent, or yourself; also after a failed run.
    const search = !busy && open.length && !r.checkout
      ? this.textButton(t, "prc-checks-search", s.checks_search, (cx) => cx.spawn(async (cx) => { await h.runChecks(key); cx.notify(); }), { compact: true })
      : null;
    const actions = !busy && open.length && r.checkout
      ? h_flex().w_full().gap(8).pt(4)
        .child(this.button(t, "prc-verify-no", s.verify_manual, (cx) => { h.skipVerify(key); cx.notify(); }, { grow: true }))
        .child(this.button(t, "prc-verify-yes", s.verify_run(this.verifyLimit()), (cx) => cx.spawn(async (cx) => { await h.startVerify(key); cx.notify(); }),
          { kind: "accent", grow: true, tooltip: s.verify_run_hint }))
      : null;
    return this.section(t, s.checks_title(attention.length, checks.length), v_flex().w_full().p(10).gap(2).rounded(8).border_1().border_color(t.border).bg(alpha(t.foreground, "05"))
      .children(attention.map(row))
      .when(Boolean(fineLine), (el) => el.child(fineLine))
      .when(showFine, (el) => el.children(fine.map(row)))
      .when(Boolean(busy), (el) => el.child(div().pt(4).text_size(this.s.small).text_color(t.running).child(busy).loop("opacity", { from: 0.5, to: 1, period: 1400 })))
      .when(Boolean(r.checksError) && !busy, (el) => el.child(h_flex().w_full().gap(8).pt(4).items_center()
        .child(div().flex_1().min_w(0).text_size(this.s.small).text_color(t.error).child(r.checksError))
        .when(r.checksErrorKind === "budget", (e) => e.child(this.settingsLink(t, "prc-checks-settings")))))
      .when(Boolean(search), (el) => el.child(h_flex().w_full().pt(4).gap(8).items_center()
        .child(div().flex_1().min_w(0).text_size(this.s.small).text_color(t.muted).child(s.checks_not_searched))
        .child(search)))
      .when(Boolean(actions), (el) => el.child(div().pt(2).text_size(this.s.small).text_color(t.muted).child(s.verify_question(open.length))).child(actions)));
  }

  recommendation(t, entry) {
    const r = entry.review, s = this.t;
    let color = t.muted, text = s.rec_none;
    const running = entry.status === STATUS.REVIEWING || this.hub.busy[entry.key] === "starting";
    if (running) { color = t.running; text = s.rec_reviewing; }
    else if (r) {
      color = r.approvable ? t.success : t.attention;
      // Your own PR: whether it is ready for others' review, not whether to approve it.
      text = entry.pr.own ? (r.approvable ? s.rec_own_ready : s.rec_own_fix) : r.approvable ? s.rec_approvable : s.rec_changes;
    }
    // One line on how the review came about, and "Re-run" beside it.
    // An agent that reports no cost (Codex, a custom command) says so: no amount is not "free".
    const meta = r && !running ? [s.reviewed_ago(core.ago(r.at), r.cost ? r.cost.toFixed(2) : null, r.model, r.agent),
      typeof r.cost !== "number" ? s.cost_unreported : null,
      r.followup ? s.followup_meta(r.followup.since.slice(0, 7), r.followup.interdiff === "yes") : null,
      r.verifyCost ? s.verify_spent(r.verifyCost.toFixed(2)) : r.verifyCostUnknown ? s.verify_cost_unreported : null, r.guides ? s.guides_used(r.guides.docs, r.guides.skills) : null,
      r.threads ? s.threads_known(r.threads) : null,
      r.instructions?.standing ? s.instr_used : null].filter(Boolean).join(" · ") : null;
    const box = v_flex().w_full().p(10).gap(4).rounded(8).bg(alpha(color, "14")).border_1().border_color(alpha(color, "55"))
      .child(div().text_color(color).font_semibold().text_size(this.s.body).child(`${running ? "•" : r?.approvable ? "✓" : r ? "✎" : "•"} ${text}`))
      .when(entry.status === STATUS.REVIEWING, (el) => el.child(div().text_size(this.s.small).text_color(t.muted).child(s.reviewing_hint(entry.job?.agent ?? core.agentLabel(this.hub.config)))))
      .when(Boolean(meta), (el) => el.child(h_flex().w_full().gap(8).items_start()
        .child(div().flex_1().min_w(0).text_size(this.s.small).text_color(t.dim).child(meta))
        .when(!this.hub.busy[entry.key], (e) => e.child(this.textButton(t, "prc-rerun", s.rerun, (cx) => this.review(entry.key, cx),
          { tooltip: s.rerun_hint, compact: true })))));
    return entry.status === STATUS.REVIEWING ? box.loop("opacity", { from: 0.6, to: 1, period: 1600 }) : box;
  }

  // A quiet button for the second choice: text only, armed like the others.
  textButton(t, id, label, onClick, o = {}) {
    const armed = Boolean(o.armId) && this.armed?.id === o.armId;
    const text = armed ? o.armedLabel ?? this.t.confirm(label) : label;
    return div().id(id).when(!o.compact, (el) => el.w_full().py(4)).when(Boolean(o.compact), (el) => el.flex_none().px(5).py(1))
      .rounded(6).text_center().text_size(o.compact ? this.s.small : this.s.text).font_medium()
      .text_color(o.disabled ? t.dim : armed ? t.on(t.attention) : t.muted).when(armed, (el) => el.bg(t.attention).px(6))
      .when(!o.disabled, (el) => el.cursor_pointer().hover((st) => (armed ? st.opacity(0.88) : st.text_color(t.foreground).bg(t.hover)))
        .on_click((_e, cx) => onClick(cx)))
      .when(Boolean(o.tooltip), (el) => el.tooltip(o.tooltip))
      .accessibility_label(text)
      .on_mouse_down("left", stop)
      .child(text);
  }

  // The field for an edit in place, with Save and Cancel.
  editBox(t, id) {
    return v_flex().w_full().gap(5)
      .child(this.field(t, `${id}-field`, this.editing.state))
      .child(h_flex().w_full().gap(8).items_center()
        .child(div().flex_1().min_w(0).text_size(this.s.tiny).text_color(t.dim).child(this.t.edit_hint))
        .child(this.textButton(t, `${id}-cancel`, this.t.cancel, (cx) => { this.cancelEdit(); this.handle.focus(); cx.notify(); }, { compact: true }))
        .child(div().flex_none().w(96).child(this.button(t, `${id}-save`, this.t.save, (cx) => this.saveEdit(cx), { kind: "accent" }))));
  }

  statusPill(t, c) {
    const s = this.t;
    const pill = (id, color, label, tip, strong = false) => div().id(`prc-status-${id}-${c.id}`).flex_none().px(7).rounded(999).text_size(this.s.tiny).font_semibold()
      .text_color(color).bg(alpha(color, "1a")).when(strong, (el) => el.border_1().border_color(alpha(color, "59"))).tooltip(tip).child(label);
    const extra = [c.discussed ? s.discussed_hint(c.discussed.author, c.discussed.line) : null,
      c.basis === "assumption" && !c.refuted ? s.basis_assumption_hint : null].filter(Boolean).join(" ");
    if (c.refuted) return pill("refuted", t.muted, s.refuted, [c.refuted.note ? `${s.refuted_hint} ${c.refuted.note}` : s.refuted_hint, extra].filter(Boolean).join(" "));
    if (c.discussed) {
      return pill("discussed", t.info, s.discussed(c.discussed.author), extra)
        .when(Boolean(c.discussed.url), (e) => e.cursor_pointer().hover((st) => st.bg(alpha(t.info, "33"))).on_mouse_down("left", stop)
          .on_click((_e, cx) => { cx.stop_propagation(); this.hub.openUrl(c.discussed.url); }));
    }
    if (c.basis === "assumption") return pill("basis", t.attention, s.basis_assumption, s.basis_assumption_hint, true);
    if (c.basis === "verified") return pill("basis", t.success, s.basis_verified, s.basis_verified_hint);
    return null;
  }

  commentItem(t, entry, c, i, diff) {
    const on = Boolean(entry.review.selected?.[c.id]);
    const focused = i === this.commentCursor && this.focused;
    const editing = this.editing?.key === entry.key && this.editing.id === c.id;
    const sev = { critical: t.error, major: t.attention, minor: t.info, nit: t.dim }[c.severity] ?? t.muted;
    const lines = c.anchored ? core.snippetAt(diff, c.path, c.line) : [];
    const status = this.statusPill(t, c);
    const box = div().flex_none().mt(2).w(16).h(16).rounded(3).flex().items_center().justify_center().text_size(this.s.tiny)
      .border_1().border_color(on ? t.accent : t.strong_border).bg(on ? t.accent : CLEAR).text_color(t.accent_fg)
      .child(on ? "✓" : "");
    // An unticked card keeps its contrast: only the box, the border and the text color say "off".
    return h_flex().id(`prc-c-${c.id}`).w_full().p(8).gap(8).items_start().rounded(7)
      .border_1().border_color(focused ? t.focus : t.border).when(!on, (el) => el.bg(alpha(t.foreground, "06")))
      .accessibility_label(`${c.id}, ${this.t.severity[c.severity]}${c.discussed ? `, ${this.t.discussed(c.discussed.author)}` : ""}${c.refuted ? `, ${this.t.refuted}` : ""}${c.basis === "assumption" ? `, ${this.t.basis_assumption}` : c.basis === "verified" ? `, ${this.t.basis_verified}` : ""}, ${c.path}${c.line ? `:${c.line}` : ""}: ${on ? this.t.on : this.t.off}`)
      .when(!editing, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => {
          // Selecting text in the card is no tick.
          if (this.selection?.id === `prc-cbody-${c.id}`) return;
          this.commentCursor = i; this.hub.toggleComment(entry.key, c.id); cx.notify();
        }))
      .child(box)
      .child(v_flex().flex_1().min_w(0).gap(5)
        .child(h_flex().gap(6).items_center()
          .child(div().flex_none().text_size(this.s.tiny).text_color(t.dim).child(c.id))
          .child(div().id(`prc-sev-${c.id}`).flex_none().px(7).rounded(999).text_size(this.s.tiny).font_semibold().text_color(sev).bg(alpha(sev, "1f"))
            .when(Boolean(c.claimed), (el) => el.tooltip(this.t.severity_capped(this.t.severity[c.claimed])))
            .child(c.claimed ? `${this.t.severity[c.severity]} ↓` : this.t.severity[c.severity]))
          .when(c.source === "chat" || Boolean(c.edited), (el) => el.child(div().flex_none().px(7).rounded(999).text_size(this.s.tiny).font_semibold()
            .text_color(t.accent).bg(alpha(t.accent, "1f")).child(c.source === "chat" ? this.t.comment_new : this.t.comment_edited)))
          // One status pill, the one that matters most: a check found no issue, an open thread
          // has the point (a click opens it), or what the comment rests on (checked, or a guess
          // about code the agent did not see). The tooltip says the rest.
          .when(Boolean(status), (el) => el.child(status))
          .child(div().flex_1().min_w(0).truncate().text_size(this.s.small).text_color(t.muted).font_family(settings().font_family ?? "JetBrains Mono")
            .child(`${shortPath(c.path)}${c.line ? `:${c.line}` : ""}`))
          .when(!editing, (el) => el.child(this.textLinks(t, [[`prc-edit-${c.id}`, this.t.edit, (cx) => this.startEdit(entry.key, c.id, c.body, cx)]]))))
        .when(lines.length > 0, (el) => el.child(this.snippet(t, lines)))
        .child(editing ? this.editBox(t, `prc-edit-${c.id}`) : this.copyable(`prc-cbody-${c.id}`, c.body, this.s.text, on ? t.foreground : t.muted))
        .when(Boolean(c.suggestion) && c.anchored, (el) => el.child(this.suggestionBlock(t, entry, c)))
        .when(!c.anchored, (el) => el.child(div().text_size(this.s.tiny).text_color(t.dim).child(this.t.folded))));
  }

  // One of your earlier comments in a follow-up: the verdict as a pill, where it was, what you
  // wrote and the author's last reply (both shortened), and the agent's note. A click opens the
  // thread on GitHub.
  previousItem(t, entry, p) {
    const s = this.t;
    const color = { addressed: t.success, partly: t.running, not_addressed: t.error, disputed: t.info }[p.status] ?? t.muted;
    const mono = settings().font_family ?? "JetBrains Mono";
    const short = (text, n) => { const x = plain(text).replace(/\s+/g, " ").trim(); return x.length > n ? `${x.slice(0, n)}…` : x; };
    const reply = [...(p.replies ?? [])].reverse().find((c) => c.author.toLowerCase() === entry.pr.author.toLowerCase());
    const tags = [p.resolved ? s.prev_resolved : null, p.outdated ? s.prev_outdated : null].filter(Boolean).join(" · ");
    return v_flex().id(`prc-prev-${p.id}`).w_full().p(8).gap(5).rounded(7).border_1().border_color(t.border)
      .when(Boolean(p.url), (el) => el.cursor_pointer().hover((st) => st.bg(t.hover)).tooltip(s.prev_open)
        .on_mouse_down("left", stop).on_click(() => this.hub.openUrl(p.url)))
      .accessibility_label(`${s.prev_status[p.status]}, ${p.path}${p.line ? `:${p.line}` : ""}`)
      .child(h_flex().w_full().gap(6).items_center()
        .child(div().flex_none().px(7).rounded(999).text_size(this.s.tiny).font_semibold()
          .text_color(color).bg(alpha(color, "1f")).border_1().border_color(alpha(color, "55")).child(s.prev_status[p.status]))
        .child(div().flex_1().min_w(0).truncate().text_size(this.s.small).text_color(t.muted).font_family(mono)
          .child(`${shortPath(p.path)}${p.line ? `:${p.line}` : ""}`))
        .when(Boolean(tags), (el) => el.child(div().flex_none().text_size(this.s.tiny).text_color(t.dim).child(tags)))
        .when(Boolean(p.url), (el) => el.child(svg(icon("external")).size(this.s.small).flex_none().text_color(t.dim))))
      .child(this.copyable(`prc-prev-body-${p.id}`, short(p.body, 220), this.s.small, t.dim))
      .when(Boolean(reply), (el) => el.child(div().w_full().text_size(this.s.small).text_color(t.dim).child(`↳ @${reply.author}: ${short(reply.body, 160)}`)))
      .when(Boolean(p.note), (el) => el.child(this.copyable(`prc-prev-note-${p.id}`, p.note, this.s.text, t.foreground)));
  }

  // Before the first review on a company host: who gets the code, and the choice.
  consentCard(t, entry) {
    const host = entry.pr.host ?? core.hostOf(entry.pr.url);
    return v_flex().flex_none().p(10).gap(8).border_t(1).border_color(t.border).bg(alpha(t.attention, "12"))
      .child(div().text_size(this.s.body).font_semibold().text_color(t.foreground).child(this.t.consent_q(host, this.provider())))
      .child(div().text_size(this.s.small).text_color(t.muted).child(this.t.consent_detail))
      .child(h_flex().w_full().gap(8)
        .child(this.button(t, "prc-consent-no", this.t.consent_cancel, (cx) => { this.consentFor = null; cx.notify(); }, { grow: true }))
        .child(this.button(t, "prc-consent-yes", this.t.consent_allow, (cx) => this.allowAndReview(entry.key, cx), { kind: "primary", grow: true })));
  }

  // One primary action at full width, the other choices as quiet text buttons below: what to
  // do is obvious, the others are one deliberate click (and a second to confirm) away. Back and
  // GitHub live in the header, "Re-run" in the recommendation box.
  actions(t, entry) {
    if (this.consentFor === entry.key) return this.consentCard(t, entry);
    const s = this.t, key = entry.key, busy = this.hub.busy[key];
    const r = entry.review;
    const disabled = Boolean(busy) || entry.status === STATUS.REVIEWING;
    const n = r ? r.inline_comments.filter((c) => r.selected?.[c.id]).length : 0;
    let main = null;
    const more = [];
    const alt = (id, label, kind, tooltip = null) => this.textButton(t, id, label, (cx) => this.submit(key, kind, cx), { disabled, armId: `${kind}:${key}`, compact: true, tooltip });
    // While something runs, the button's place says so (the footer never scrolls away).
    if (busy === "posting") main = this.progress(t, "prc-busy", s.posting, t.info);
    else if (busy === "starting") main = this.progress(t, "prc-busy", s.starting, t.running);
    else if (entry.status === STATUS.REVIEWING) {
      const agent = entry.job?.agent ?? core.agentLabel(this.hub.config);
      const since = entry.job?.startedAt ? clock(Date.now() - entry.job.startedAt) : null;
      main = this.progress(t, "prc-busy", s.reviewing_now(agent, since), t.running);
      more.push(this.textButton(t, "prc-stop", s.stop_review, (cx) => this.stopReview(key, cx),
        { armId: `stop:${key}`, compact: true, tooltip: s.stop_review_hint }));
    } else if (entry.status === STATUS.NEW_OR_UPDATED) {
      main = this.button(t, "prc-review", core.hasHistory(entry) ? s.review_again : s.review_now,
        (cx) => this.review(key, cx), { kind: "primary", disabled });
    } else if (entry.pr.own && r && [STATUS.READY_APPROVABLE, STATUS.READY_CHANGES_NEEDED].includes(entry.status)) {
      // Your own PR: GitHub takes comments only (no approval, no change request).
      main = this.button(t, "prc-comment", n ? s.post_n(n) : s.post_overall, (cx) => this.submit(key, "comment", cx), { kind: "primary", disabled, armId: `comment:${key}` });
      more.push(alt("prc-draft", s.draft_github, "draft", s.draft_hint));
    } else if (entry.status === STATUS.READY_APPROVABLE && r) {
      main = this.button(t, "prc-approve", n ? s.approve_with(n) : s.approve, (cx) => this.submit(key, "approve", cx), { kind: "success", disabled, armId: `approve:${key}` });
      more.push(alt("prc-comment", s.comment_instead, "comment"), alt("prc-draft", s.draft_github, "draft", s.draft_hint));
    } else if (entry.status === STATUS.READY_CHANGES_NEEDED && r) {
      main = this.button(t, "prc-comment", n ? s.post_n(n) : s.post_overall, (cx) => this.submit(key, "comment", cx), { kind: "primary", disabled, armId: `comment:${key}` });
      more.push(alt("prc-changes", s.request_changes, "request_changes", s.request_changes_hint),
        alt("prc-approve", n ? s.approve_with(n) : s.approve_instead, "approve"),
        alt("prc-draft", s.draft_github, "draft", s.draft_hint));
    }
    if (!main) return null;
    // Before anything goes out: which comments, whether the overall comment goes with it, and the
    // commit it is pinned to.
    const posts = r && [STATUS.READY_APPROVABLE, STATUS.READY_CHANGES_NEEDED].includes(entry.status) && busy !== "posting";
    const summary = posts ? [r.inline_comments.length ? s.sum_comments(n, r.inline_comments.length) : null,
      r.overall_comment ? s.sum_overall : s.sum_no_overall, r.oid ? s.sum_commit(r.oid.slice(0, 7)) : null].filter(Boolean).join(" · ") : null;
    // Ticked comments that rest on an unchecked assumption: said before they go out, with the
    // check in the repository that would settle them, where one can.
    const unchecked = posts ? core.uncheckedTicked(r) : { comments: [], checks: [] };
    const canCheck = unchecked.checks.length > 0 && Boolean(r.checkout) && !entry.verifying && !this.hub.verifyStarting?.has(key);
    const warn = unchecked.comments.length ? h_flex().id("prc-unchecked").w_full().gap(6).items_center().justify_center().flex_wrap()
      .text_size(this.s.small).text_color(t.attention)
      .child(div().child(`⚠ ${s.unchecked_ticked(unchecked.comments.length)}`))
      .when(canCheck, (el) => el.child(this.textButton(t, "prc-unchecked-check", s.verify_run(this.verifyLimit()),
        (cx) => cx.spawn(async (cx) => { await this.hub.verifyAgain(key, unchecked.checks.map((k) => k.id)); cx.notify(); }),
        { compact: true, tooltip: s.verify_run_hint })))
      : null;
    // A review that ended while this page was open says so here, and leads up to its result.
    const ended = this.finished?.key === key ? this.finished : null;
    return v_flex().flex_none().p(10).gap(5).border_t(1).border_color(t.border)
      .when(Boolean(ended), (el) => el.child(div().id("prc-ended").w_full().py(2).rounded(6).text_center().text_size(this.s.small).font_medium()
        .text_color(ended.ok ? t.success : t.error).cursor_pointer().hover((st) => st.bg(t.hover))
        .accessibility_label(ended.ok ? s.review_ready : s.review_failed_above).on_mouse_down("left", stop)
        .on_click((_e, cx) => { this.detailScroll.scroll_to_item(1); this.finished = null; cx.notify(); })
        .child(ended.ok ? s.review_ready : s.review_failed_above)))
      .when(Boolean(warn), (el) => el.child(warn))
      .when(Boolean(summary), (el) => el.child(div().w_full().pb(2).text_center().text_size(this.s.small).text_color(t.dim).truncate().child(summary)))
      .child(main)
      .when(more.length > 0, (el) => el.child(h_flex().w_full().flex_wrap().justify_center().gap(4).children(more)));
  }

  // The detail page: every block a direct child of the scroll area, so j/k can bring a comment
  // into view.
  detail(t) {
    const entry = this.hub.state.prs[this.openKey];
    if (!entry) return this.list(t); // the timer goes back to the list
    // A review that ends while its page is open: the footer says so (see actions).
    const running = entry.status === STATUS.REVIEWING;
    if (this.seenRun?.key === entry.key && this.seenRun.running && !running) this.finished = { key: entry.key, ok: Boolean(entry.review) && !entry.error };
    this.seenRun = { key: entry.key, running };
    const footer = this.actions(t, entry);
    const p = core.priorityOf(entry, { ...this.hub.laneCtx, me: this.hub.laneCtx.meOf(entry.pr.host ?? core.hostOf(entry.pr.url)) });
    const s = this.t, pr = entry.pr, r = entry.review;
    const body = this.hub.bodies[entry.key];
    const comments = r?.inline_comments ?? [];
    const selected = comments.filter((c) => r.selected?.[c.id]).length;
    const doneText = entry.done ? ({ approved: s.done_approved, changes_requested: s.done_changes_requested, drafted: s.done_drafted }[entry.done.action] ?? s.done_commented)(core.ago(entry.done.at))
      + s.done_detail(entry.done.comments ?? 0, entry.done.folded ?? 0) : null;
    const blocks = [];
    blocks.push(v_flex().w_full().gap(5)
      // The PR's own identity line, with its link to GitHub: it belongs to the PR, not to the
      // panel's navigation in the header.
      // The PR's state is in the header and the recommendation box; the reason in words below.
      .child(h_flex().gap(6).items_center()
        .child(div().flex_1().min_w(0).truncate().text_size(this.s.small).text_color(t.muted).child(`${pr.repo}#${pr.number}`))
        .child(this.navPill(t, "prc-open", this.width === null || this.width >= GITHUB_LABEL_FROM ? this.t.github : null,
          "external", this.t.open_github, () => this.hub.openUrl(pr.url), { iconAfter: true })))
      .child(this.copyable(`prc-title-${entry.key}`, pr.title, this.s.h1, t.foreground, { bold: true }))
      .child(div().text_size(this.s.small).text_color(t.muted).child(s.meta_by(pr.author, core.ago(Date.now() - p.waited))))
      .when(p.lane !== "done", (el) => el.child(div().text_size(this.s.small).text_color(p.turn ? t.attention : t.dim)
        .child(p.lane === "mine" ? `${s.tip_mine[p.detail]} ${s.mine_no_approve}` : s.why(p, entry, false))))
      .child(h_flex().gap(8).flex_wrap().text_size(this.s.small)
        .child(div().text_color(t.dim).truncate().child(`${pr.baseRefName} ← ${pr.headRefName}`))
        .child(div().text_color(t.success).child(`+${pr.additions}`))
        .child(div().text_color(t.error).child(`−${pr.deletions}`))
        .child(div().text_color(t.dim).child(s.meta_files(pr.changedFiles))))
      .when(Boolean(doneText), (el) => el.child(div().text_size(this.s.small).text_color(t.success).child(doneText))));
    blocks.push(this.recommendation(t, entry));
    if (r?.checks?.length && entry.status !== STATUS.REVIEWING) blocks.push(this.checksCard(t, entry));
    const alert = (color, text, id) => div().w_full().p(8).rounded(7).bg(alpha(color, "1a")).child(this.copyable(id, text, this.s.small, color));
    if (r?.stale) blocks.push(alert(t.attention, s.stale, "prc-alert-stale"));
    if (entry.error) {
      blocks.push(entry.error.kind === "budget"
        ? v_flex().w_full().p(8).gap(4).rounded(7).bg(alpha(t.error, "1a")).child(this.copyable("prc-alert-error", entry.error.message, this.s.small, t.error))
          .child(h_flex().w_full().justify_end().child(this.settingsLink(t, "prc-alert-settings")))
        : alert(t.error, entry.error.message, "prc-alert-error"));
    }
    if (entry.postError) blocks.push(v_flex().w_full().p(8).gap(3).rounded(7).bg(alpha(t.error, "1a")).border_1().border_color(alpha(t.error, "55"))
      .child(div().text_size(this.s.small).font_semibold().text_color(t.error).child(`${s.post_failed(entry.postError.kind)} · ${core.ago(entry.postError.at)}`))
      .child(this.copyable("prc-post-error", entry.postError.message, this.s.small, t.error)));
    if (r?.summary) blocks.push(this.section(t, s.summary, this.rich(t, `prc-sum-${entry.key}`, r.summary)));
    // A follow-up: your earlier comments, each with what became of it.
    if (r?.previous?.length) {
      const done = r.previous.filter((p) => p.status === "addressed").length;
      blocks.push(this.section(t, s.previous_title(done, r.previous.length),
        v_flex().w_full().gap(6).children(r.previous.map((p) => this.previousItem(t, entry, p)))));
    }
    if (r) {
      const editingOverall = this.editing?.key === entry.key && this.editing.id === "overall";
      const overall = editingOverall ? this.editBox(t, "prc-edit-overall")
        : r.overall_comment ? this.rich(t, `prc-overall-${entry.key}`, r.overall_comment) : null;
      if (overall) {
        blocks.push(this.section(t, s.overall, overall, editingOverall ? null
          : this.textLinks(t, [["prc-edit-overall-link", s.edit, (cx) => this.startEdit(entry.key, "overall", r.overall_comment, cx)]])));
      }
      blocks.push(div().w_full().pt(4).child(this.sectionTitle(t, s.comments(selected, comments.length), comments.length > 1 ? this.textLinks(t, [
        ["prc-sel-all", s.select_all, () => this.hub.selectAll(entry.key, true)],
        ["prc-sel-none", s.select_none, () => this.hub.selectAll(entry.key, false)],
      ]) : null)));
      this.commentIndex = [];
      if (!comments.length) blocks.push(div().text_size(this.s.text).text_color(t.dim).child(s.no_comments));
      const diff = this.hub.diffOf(entry);
      comments.forEach((c, i) => { this.commentIndex.push(blocks.length); blocks.push(this.commentItem(t, entry, c, i, diff)); });
    }
    if (r?.dir && entry.status !== STATUS.REVIEWING) blocks.push(div().w_full().pt(8).child(this.chat(t, entry)));
    if (!r && typeof body === "string" && body.trim() !== "") {
      blocks.push(this.section(t, s.description, this.rich(t, `prc-body-${entry.key}`, body.length > BODY_MAX ? `${body.slice(0, BODY_MAX)}…` : body)));
    }
    return v_flex().flex_1().min_h(0)
      .child(div().flex_1().min_h(0).relative()
        // One scroll area per PR: each opens at its top, and keeps its own place when you come back.
        .child(v_flex().id(`prc-detail-${entry.key}`).absolute().inset_0().overflow_y_scroll().track_scroll(this.detailScroll).p(12).gap(10).children(blocks))
        .child(Scrollbar.vertical(`prc-detail-${entry.key}`).absolute().inset_0()))
      .when(Boolean(footer), (el) => el.child(footer));
  }

  // Questions about the review, answered by the agent in the background, below the comments.
  chat(t, entry) {
    const s = this.t;
    const agent = entry.asking?.agent ?? core.agentLabel(this.hub.config);
    const message = (m, i) => {
      const mine = m.role === "user";
      const color = m.error ? t.error : mine ? t.accent : t.border;
      return v_flex().w_full().p(9).gap(5).rounded(8).border_1().border_color(alpha(color, mine || m.error ? "55" : "ff"))
        .bg(mine ? alpha(t.accent, "12") : m.error ? alpha(t.error, "12") : t.card)
        .child(h_flex().gap(6).text_size(this.s.tiny).text_color(t.dim)
          .child(div().font_semibold().text_color(mine ? t.accent : m.error ? t.error : t.muted).child(mine ? s.chat_you : m.agent ?? agent))
          .child(div().child(core.ago(m.at)))
          .when(typeof m.cost === "number" && m.cost > 0, (el) => el.child(div().child(`$${m.cost.toFixed(2)}`))))
        .child(mine || m.error ? this.copyable(`prc-chat-${entry.key}-${i}-text`, m.text, this.s.text, m.error ? t.error : t.foreground)
          : this.rich(t, `prc-chat-${entry.key}-${i}`, m.text, this.s.text))
        .when(Boolean(m.changes), (el) => el.child(div().text_size(this.s.small).font_semibold().text_color(t.success)
          .child(s.chat_changes(m.changes.added, m.changes.updated))))
        .when(Boolean(m.error) && m.kind === "budget", (el) => el.child(h_flex().w_full().justify_end().child(this.settingsLink(t, `prc-chat-settings-${i}`))));
    };
    const busy = Boolean(entry.asking);
    return this.section(t, s.chat_title(agent), v_flex().w_full().gap(7)
      .children((entry.chat ?? []).map(message))
      .when(busy, (el) => el.child(div().w_full().p(9).rounded(8).border_1().border_color(alpha(t.running, "55"))
        .text_size(this.s.text).text_color(t.running).child(s.chat_thinking(agent)).loop("opacity", { from: 0.5, to: 1, period: 1400 })))
      .when(this.chatArea?.key === entry.key, (el) => el.child(this.field(t, "prc-chat", this.chatArea.state)))
      .child(h_flex().w_full().gap(8).items_center()
        .child(div().flex_1().min_w(0).text_size(this.s.small).text_color(t.dim).child(s.chat_hint))
        .child(div().flex_none().w(110).child(this.button(t, "prc-ask", s.chat_send, (cx) => this.ask(cx), { disabled: busy })))));
  }

  rail(t, c) {
    const pill = (n, color, label, tip) => v_flex().id(`prc-rail-${label}`).w_full().items_center().gap(1).py(4).tooltip(tip).accessibility_label(`${tip}: ${n}`)
      .child(div().min_w(24).h(22).px(5).flex().items_center().justify_center().rounded(10)
        .bg(n > 0 ? color : CLEAR).border_1().border_color(n > 0 ? color : t.border)
        .text_size(this.s.small).font_semibold().text_color(n > 0 ? t.on(color) : t.dim).child(String(n)))
      .child(div().text_size(this.s.micro).text_color(t.dim).child(label));
    return v_flex().id("prc-rail").size_full().items_center().pt(10).gap(6).cursor_pointer()
      .on_click(() => this.toggle())
      .child(div().id("prc-rail-expand").flex().flex_col().items_center().gap(6).tooltip(this.t.tip_expand).accessibility_label(this.t.tip_expand)
        .child(div().text_size(this.s.small).font_semibold().text_color(t.muted).child("PR"))
        .child(svg(icon("expand")).size(CHROME.icon).text_color(t.muted)))
      .child(pill(c.now, t.attention, this.t.rail_now, this.t.tip_rail_now))
      .child(pill(c.next, t.accent, this.t.rail_next, this.t.tip_rail_next))
      .when(c.reviewing > 0, (el) => el.child(pill(c.reviewing, t.running, "…", this.t.tip_rail_reviewing).loop("opacity", { from: 0.5, to: 1, period: 1200 })));
  }

  // One choice of a few: a segmented control. The picked segment is filled, the others are bare
  // text, so the pick reads at a glance; one that can't be picked is faded.
  segmented(t, prefix, options) {
    return h_flex().id(prefix).self_start().max_w_full().flex_wrap().gap(2).p(2).rounded(8)
      .bg(alpha(t.foreground, "0a")).border_1().border_color(t.border)
      .children(options.map((o, i) => div().id(`${prefix}-${i}`).flex_none().px(11).py(4).rounded(6)
        .text_size(this.s.text).when(o.on, (e) => e.bg(alpha(t.accent, "40")).text_color(t.foreground).font_semibold())
        .when(!o.on, (e) => e.text_color(t.muted))
        .when(Boolean(o.disabled), (e) => e.text_color(t.dim).opacity(0.6))
        .accessibility_label(`${o.label}${o.on ? ` (${this.t.on})` : ""}`)
        .on_mouse_down("left", stop)
        .when(!o.disabled && !o.on, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => { o.pick(); cx.notify(); }))
        .child(o.label)));
  }

  // Several choices that each go on or off: a checkbox per line, as in the repository list.
  checklist(t, prefix, options) {
    return v_flex().w_full().gap(1).p(4).rounded(8).border_1().border_color(t.border)
      .children(options.map((o, i) => h_flex().id(`${prefix}-${i}`).w_full().gap(8).items_center().px(4).py(4).rounded(6)
        .cursor_pointer().hover((st) => st.bg(t.hover)).on_mouse_down("left", stop)
        .on_click((_e, cx) => { o.pick(); cx.notify(); })
        .accessibility_label(`${o.label}: ${o.on ? this.t.on : this.t.off}`)
        .child(this.checkbox(t, o.on))
        .child(div().flex_1().min_w(0).truncate().text_size(this.s.text).text_color(o.on ? t.foreground : t.muted).child(o.label))
        .when(Boolean(o.meta), (el) => el.child(div().flex_none().text_size(this.s.small).text_color(o.warn ? t.attention : t.dim).child(o.meta)))));
  }

  // A setting's title, with an ⓘ when there is more to say: the details and the setting's
  // config.json key in its tooltip, so whoever edits the file finds the name.
  // A click on the ⓘ opens the details under the setting (settingInfo), a second closes them: a
  // hover tooltip is too late and too narrow for a paragraph.
  settingTitle(t, title, o = {}) {
    const id = o.key ?? title;
    const has = Boolean(o.info || o.key);
    const open = this.openInfo.has(id);
    return h_flex().flex_1().min_w(0).gap(5).items_center()
      .child(div().min_w(0).truncate().text_size(this.s.small).font_semibold().text_color(t.dim).child(title.toUpperCase()))
      .when(has, (el) => el.child(div().id(`set-info-${id}`).flex_none().p(2).rounded(4).cursor_pointer()
        .text_color(open ? t.accent : t.dim).when(open, (e) => e.bg(alpha(t.accent, "1f")))
        .hover((st) => st.text_color(t.foreground).bg(t.hover))
        .tooltip(open ? this.t.info_close : this.t.info_open).accessibility_label(`${title}: ${open ? this.t.info_close : this.t.info_open}`)
        .on_mouse_down("left", stop)
        .on_click((_e, cx) => { cx.stop_propagation(); if (open) this.openInfo.delete(id); else this.openInfo.add(id); cx.notify(); })
        .child(svg(icon("help")).size(this.s.small))));
  }

  // The details of a setting whose ⓘ is open: the text, and its key in config.json.
  settingInfo(t, title, o = {}) {
    const id = o.key ?? title;
    if (!this.openInfo.has(id) || !(o.info || o.key)) return null;
    return v_flex().w_full().p(8).gap(5).rounded(7).bg(alpha(t.accent, "0f")).border_1().border_color(alpha(t.accent, "33"))
      .when(Boolean(o.info), (el) => el.children(String(o.info).split("\n").filter(Boolean)
        .map((line) => div().w_full().text_size(this.s.small).text_color(t.muted).child(line))))
      .when(Boolean(o.key), (el) => el.child(h_flex().gap(6).items_center().text_size(this.s.small)
        .child(div().text_color(t.dim).child("config.json"))
        .child(div().px(5).rounded(4).bg(alpha(t.foreground, "10")).font_family(settings().font_family ?? "JetBrains Mono").text_color(t.foreground).child(o.key))));
  }

  // o: { key, info } for the title's ⓘ (settingTitle). The hint below stays one short line.
  settingRow(t, title, control, hint, o = {}) {
    const info = this.settingInfo(t, title, o);
    return v_flex().w_full().gap(7)
      .child(this.settingTitle(t, title, o))
      .when(Boolean(info), (el) => el.child(info))
      .child(control)
      .when(Boolean(hint), (el) => el.children(String(hint).split("\n").map((line) => div().text_size(this.s.small).text_color(t.dim).child(line))));
  }

  // A 16 px checkbox: ticked, empty, or "–" for a group whose repos are partly ticked.
  checkbox(t, state) {
    const on = state === "on" || state === true, mixed = state === "mixed";
    return div().flex_none().w(16).h(16).rounded(3).flex().items_center().justify_center().text_size(this.s.tiny)
      .border_1().border_color(on || mixed ? t.accent : t.strong_border).bg(on ? t.accent : mixed ? alpha(t.accent, "2e") : CLEAR)
      .text_color(on ? t.accent_fg : t.accent).child(on ? "✓" : mixed ? "–" : "");
  }

  // Every repository review requests came from, by owner, each with a checkbox: unticked ones
  // are ignored; new ones come ticked.
  repoList(t) {
    const h = this.hub, c = h.config, s = this.t;
    const tree = core.repoTree(h.state.knownRepos, c, this.reviewEntries().map((e) => e.pr));
    if (!tree.length) return div().text_size(this.s.text).text_color(t.dim).child(s.set_repos_empty);
    // Poll at once, so the list follows the boxes.
    const set = (ignore_repos) => h.setConfig({ ignore_repos }).then(() => h.refresh());
    const row = (id, indent, state, name, label, meta, onClick) => h_flex().id(id).w_full().gap(8).items_center().pl(indent).pr(8).py(4).rounded(6)
      .cursor_pointer().hover((st) => st.bg(t.hover)).on_mouse_down("left", stop).on_click((_e, cx) => { onClick(); cx.notify(); })
      .accessibility_label(`${name}: ${state === "mixed" ? "–" : state === "on" || state === true ? s.on : s.off}`)
      .child(this.checkbox(t, state))
      .child(label)
      .child(div().flex_1())
      .when(Boolean(meta), (el) => el.child(div().flex_none().text_size(this.s.small).text_color(t.dim).child(meta)));
    const out = [];
    for (const g of tree) {
      const hosts = g.hosts.filter((x) => x !== core.DEFAULT_HOST);
      out.push(row(`set-org-${g.owner}`, 4, g.state, g.owner,
        div().text_size(this.s.text).font_semibold().text_color(g.state === "off" ? t.muted : t.foreground).child(g.owner),
        [g.repos.length ? s.set_repos_count(g.repos.length) : s.set_repos_all, ...hosts].join(" · "),
        () => set(core.toggleOwner(c, g.owner, g.state !== "on"))));
      for (const r of g.repos) {
        out.push(row(`set-repo-${r.repo}`, 28, g.state === "off" ? false : r.on, r.repo,
          div().text_size(this.s.text).text_color(r.on && g.state !== "off" ? t.foreground : t.muted).truncate().child(r.name),
          r.count ? s.pr_count(r.count) : null,
          () => set(core.toggleRepo(c, r.repo, !(r.on && g.state !== "off"), h.state.knownRepos))));
      }
    }
    return v_flex().w_full().gap(1).p(4).rounded(8).border_1().border_color(t.border).children(out);
  }

  // Review and check, side by side: the two kinds of run the automation and cost settings are
  // about. A review writes the findings from the diff; a check looks into the repository for the
  // few a free search could not settle.
  reviewVsCheck(t) {
    const s = this.t;
    const item = (name, text) => h_flex().w_full().gap(8).items_start()
      .child(div().flex_none().w(70).text_size(this.s.small).font_semibold().text_color(t.foreground).child(name))
      .child(div().flex_1().min_w(0).text_size(this.s.small).text_color(t.muted).child(text));
    return v_flex().w_full().p(8).gap(6).rounded(7).bg(alpha(t.foreground, "06")).border_1().border_color(t.border)
      .child(item(s.explain_review, s.explain_review_text))
      .child(item(s.explain_search, s.explain_search_text))
      .child(item(s.explain_check, s.explain_check_text));
  }

  // What the agent's runs cost in the last 7 days (state.json `costs`), by kind; runs whose agent
  // reported no cost are counted apart, so the sum does not look smaller than it is.
  spendLine(t) {
    const sum = core.costSummary(this.hub.state.costs);
    const s = this.t;
    if (!sum.runs) return div().text_size(this.s.text).text_color(t.muted).child(s.spend_none);
    const parts = [sum.review ? s.spend_reviews(sum.review) : null, sum.check ? s.spend_checks(sum.check) : null, sum.question ? s.spend_questions(sum.question) : null].filter(Boolean);
    return h_flex().w_full().gap(8).items_center().flex_wrap()
      .child(div().text_size(this.s.body).font_semibold().text_color(t.foreground).child(`$${sum.total.toFixed(2)}`))
      .child(div().text_size(this.s.text).text_color(t.muted).child(parts.join(" · ")))
      .when(sum.unknown > 0, (el) => el.child(div().text_size(this.s.small).text_color(t.dim).child(s.spend_unknown(sum.unknown))));
  }

  // A − value + stepper for the panel's text size.
  fontStepper(t) {
    const at = this.hub.config.font_size_offset;
    const step = (id, label, tip, by, limit) => div().id(id).flex_none().w(30).h(28).flex().items_center().justify_center().rounded(7)
      .border_1().border_color(t.border).text_size(this.s.body).font_semibold().text_color(limit ? t.dim : t.foreground)
      .tooltip(tip).accessibility_label(tip).on_mouse_down("left", stop)
      .when(!limit, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => { this.fontBy(by); cx.notify(); }))
      .child(label);
    return h_flex().gap(6).items_center()
      .child(step("set-font-down", "A−", this.t.tip_font_smaller, -1, at <= core.FONT_OFFSET.min))
      .child(div().min_w(56).text_center().text_size(this.s.text).text_color(t.muted).child(`${uiFont() + at} px`))
      .child(step("set-font-up", "A+", this.t.tip_font_larger, 1, at >= core.FONT_OFFSET.max));
  }

  // Only what most people change; everything else is in config.json ("Edit config.json…").
  settingsPage(t) {
    const h = this.hub, c = h.config, s = this.t;
    const set = (patch) => h.setConfig(patch);
    const chips = (prefix, options) => this.segmented(t, prefix, options);
    const warnings = h.configWarnings ?? [];

    // Agents: the installed ones can be picked; a custom command shows when configured.
    const agents = core.PANEL_AGENTS.map((a) => {
      const installed = h.agents ? h.agents[a.id] !== false : true;
      return { label: installed ? a.label : s.set_agent_missing(a.label), on: c.agent === a.id, disabled: !installed && c.agent !== a.id, pick: () => set({ agent: a.id }) };
    });
    if (c.agent === "command" || c.agent_command.length) agents.push({ label: core.agentLabel({ ...c, agent: "command" }), on: c.agent === "command", pick: () => set({ agent: "command" }) });
    const modelKey = core.MODEL_KEY[c.agent];
    const current = modelKey ? c[modelKey] : null;
    const models = (c.agent === "claude" ? core.MODELS : core.MODELS.slice(0, 1)).map((m) => ({ label: m.label, on: m.id === current, pick: () => set({ [modelKey]: m.id }) }));
    if (current && !models.some((m) => m.on)) models.push({ label: current, on: true, pick: () => {} });

    // The cost limit per Claude run, for reviews and questions (checks have their own).
    const dollars = (v) => `$${Number.isInteger(v) ? v : v.toFixed(2)}`;
    const budgets = core.COST_LIMITS.map((v) => ({ label: v ? dollars(v) : s.budget_none, on: c.max_review_cost_usd === v, pick: () => set({ max_review_cost_usd: v }) }));
    if (!budgets.some((b) => b.on)) budgets.splice(budgets.length - 1, 0, { label: dollars(c.max_review_cost_usd), on: true, pick: () => {} });

    // GitHub accounts: every host gh is logged into; none picked means all that work.
    const detected = h.hosts ?? [];
    const searched = core.searchHosts(c, detected);
    const hosts = detected.map((x) => ({
      label: x.host,
      meta: x.ok ? x.login : "⚠",
      warn: !x.ok,
      on: searched.includes(x.host),
      pick: () => {
        const next = searched.includes(x.host) ? searched.filter((y) => y !== x.host) : [...searched, x.host];
        const auto = detected.filter((y) => y.ok).map((y) => y.host);
        set({ github_hosts: next.length && JSON.stringify([...next].sort()) !== JSON.stringify([...auto].sort()) ? next : [] });
      },
    }));
    const broken = detected.filter((x) => !x.ok);

    // Company hosts: whose PR code may go to the agent's provider. Every searched host other
    // than github.com, and any allowed earlier.
    const company = [...new Set([...searched, ...c.review_hosts])].filter((x) => x !== core.DEFAULT_HOST).sort(byName);
    const consent = company.map((x) => ({
      label: x, on: core.reviewAllowed(c, x),
      pick: () => h.allowReviewHost(x, !core.reviewAllowed(c, x)),
    }));

    // The panel's language only: comments follow the instructions (English by default), answers
    // the language of the question.
    const languages = [
      { label: "English", on: c.ui_language === "en", pick: () => set({ ui_language: "en" }) },
      { label: "Deutsch", on: c.ui_language === "de", pick: () => set({ ui_language: "de" }) },
    ];
    const instrHint = [s.set_instructions_hint, this.instrSavedAt ? `✓ ${s.instr_saved}` : null].filter(Boolean).join(" · ");

    const group = (title) => div().w_full().pt(4).pb(2).border_b(1).border_color(t.border)
      .text_size(this.s.title).font_semibold().text_color(t.foreground).child(title);
    const claude = c.agent === "claude";
    const switchSet = (id, label, key, hint, info = null) => this.switchRow(t, id, label, Boolean(c[key]), () => set({ [key]: !c[key] }), hint, { key, info });
    const limitChips = (prefix, key, options) => chips(prefix, [...options, ...(options.includes(c[key]) ? [] : [c[key]])].map((v) => ({
      label: v ? dollars(v) : s.budget_none, on: c[key] === v, pick: () => set({ [key]: v }),
    })));
    // The model of a check in the repository: searching and reading rarely needs the strongest.
    const verifyModels = [{ id: "", label: s.set_verify_model_same }, ...core.MODELS.filter((m) => m.id)].map((m) => ({
      label: m.label, on: (c.verify_model || "") === m.id, pick: () => set({ verify_model: m.id }),
    }));
    const parallel = [1, 2, 3, 4, ...([1, 2, 3, 4].includes(c.max_parallel_reviews) ? [] : [c.max_parallel_reviews])].map((n) => ({
      label: String(n), on: c.max_parallel_reviews === n, pick: () => set({ max_parallel_reviews: n }),
    }));
    const advanced = core.advancedChanges(c);
    const mono = settings().font_family ?? "JetBrains Mono";
    const show = (v) => { const j = JSON.stringify(v); return j.length > 60 ? `${j.slice(0, 59)}…` : j; };
    const verifyInfo = s.set_verify_hint(this.verifyLimit(), claude ? core.modelLabel(c.verify_model || c.claude_model) : null)
      + (c.verify_auto && !core.verifyLimited(c) ? `\n\n${s.verify_auto_unlimited}` : "");
    // Ordered by what the person wants done: who reviews and how, what happens by itself, what
    // it may cost, whether toasts interrupt; then the panel and where PRs come from (the long
    // repository list last), then what config.json changes beyond this page.
    const content = v_flex().w_full().p(14).gap(16)
      .when(warnings.length > 0, (el) => el.child(v_flex().w_full().p(8).gap(3).rounded(7).bg(alpha(t.attention, "1a"))
        .border_1().border_color(alpha(t.attention, "55")).text_size(this.s.small).text_color(t.attention)
        .child(div().font_semibold().child(s.config_warnings(warnings.length)))
        .children(warnings.map((w) => div().child(w)))))
      .child(group(s.group_review))
      .child(this.settingRow(t, s.set_agent, chips("set-agent", agents), h.agents ? s.set_agent_short(c.agent) : s.set_agent_checking,
        { key: "agent", info: h.agents ? s.set_agent_safety(c.agent, true) : null }))
      .when(Boolean(modelKey), (el) => el.child(this.settingRow(t, s.set_model, chips("set-model", models), claude ? null : s.set_model_other(modelKey), { key: modelKey })))
      .child(this.settingRow(t, s.set_instructions, this.field(t, "prc-instr", this.standingArea), instrHint, { key: "review_instructions", info: s.set_instructions_info }))
      .child(switchSet("set-guides", s.set_repo_guides, "repo_guides", s.set_repo_guides_short, s.set_repo_guides_hint))
      .child(group(s.group_automation))
      .child(this.reviewVsCheck(t))
      .child(switchSet("set-auto", s.set_auto_review, "auto_review", s.set_auto_review_hint))
      .child(this.settingRow(t, s.set_verify, chips("set-verify", [
        { label: s.verify_ask, on: !c.verify_auto, pick: () => set({ verify_auto: false }) },
        { label: s.verify_always, on: c.verify_auto, pick: () => set({ verify_auto: true }) },
      ]), c.verify_auto && !core.verifyLimited(c) ? s.verify_auto_unlimited : s.set_verify_short, { key: "verify_auto", info: verifyInfo }))
      .child(this.settingRow(t, s.set_parallel, chips("set-parallel", parallel), s.set_parallel_hint, { key: "max_parallel_reviews" }))
      .child(group(s.group_costs))
      .child(this.settingRow(t, s.set_spend, this.spendLine(t), null))
      .when(claude, (el) => el
        .child(this.settingRow(t, s.set_budget, chips("set-budget", budgets), s.set_budget_hint, { key: "max_review_cost_usd" }))
        .child(this.settingRow(t, s.set_verify_limit, limitChips("set-verify-limit", "verify_cost_usd", core.VERIFY_LIMITS), s.set_verify_limit_short,
          { key: "verify_cost_usd", info: s.set_verify_limit_hint }))
        .child(this.settingRow(t, s.set_verify_model, chips("set-verify-model", verifyModels), s.set_verify_model_hint, { key: "verify_model" })))
      .when(!claude, (el) => el.child(div().text_size(this.s.small).text_color(t.dim).child(s.costs_not_claude)))
      .child(group(s.group_notifications))
      .child(switchSet("set-toasts", s.set_notifications, "notifications", s.set_notifications_hint))
      .child(group(s.group_panel))
      .child(this.settingRow(t, s.set_language, chips("set-lang", languages), null, { key: "ui_language" }))
      .child(this.settingRow(t, s.set_font, this.fontStepper(t), s.set_font_hint, { key: "font_size_offset" }))
      .child(this.settingRow(t, s.set_setup, this.rechecking ? this.progress(t, "set-setup-busy", s.setup_checking, t.info)
        : this.button(t, "set-setup", s.set_setup_check, (cx) => this.checkSetup(cx)), s.set_setup_hint))
      .child(group(s.group_sources))
      .child(this.settingRow(t, s.set_hosts, detected.length ? this.checklist(t, "set-host", hosts) : div().text_size(this.s.text).text_color(t.muted).child(searched.join(", ")),
        broken.map((x) => s.set_host_broken(x.host)).join("\n") || null, { key: "github_hosts", info: s.set_hosts_hint }))
      .when(company.length > 0, (el) => el.child(this.settingRow(t, s.set_consent, this.checklist(t, "set-consent", consent), s.set_consent_short,
        { key: "review_hosts", info: s.set_consent_hint })))
      .child(this.settingRow(t, s.set_repos, this.repoList(t), c.repos.length ? s.set_repos_limited(c.repos.join(", ")) : s.set_repos_short,
        { key: "ignore_repos", info: s.set_repos_hint }))
      .child(group(s.group_advanced))
      .child(v_flex().w_full().gap(6)
        .child(div().text_size(this.s.small).text_color(t.dim).child(advanced.length ? s.advanced_changed(advanced.length) : s.advanced_none))
        .when(advanced.length > 0, (el) => el.child(v_flex().w_full().gap(2).p(8).rounded(7).border_1().border_color(t.border).bg(alpha(t.foreground, "05"))
          .children(advanced.map(([k, v]) => h_flex().w_full().gap(8).font_family(mono).text_size(this.s.small)
            .child(div().flex_none().text_color(t.muted).child(k))
            .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(show(v)))))))
        .child(h_flex().w_full().gap(8).items_center()
          .child(div().flex_1().text_size(this.s.small).text_color(t.dim).child(s.edit_config_hint))
          .child(this.textButton(t, "set-edit", s.edit_config, () => h.openConfig(), { compact: true }))));
    return v_flex().flex_1().min_h(0)
      .child(div().flex_1().min_h(0).relative()
        .child(v_flex().id("prc-settings-page").absolute().inset_0().overflow_y_scroll().child(content))
        .child(Scrollbar.vertical("prc-settings-page").absolute().inset_0()));
  }

  // A yes/no setting: the label on the left, a switch on the right, a hint below.
  switchRow(t, id, label, on, onToggle, hint = null, o = {}) {
    const info = this.settingInfo(t, label, o);
    const track = div().flex_none().w(30).h(17).rounded(9).p(2).flex().items_center()
      .when(on, (el) => el.justify_end()).bg(on ? t.accent : t.strong_border)
      .child(div().w(13).h(13).rounded(7).bg(on ? t.accent_fg : t.foreground));
    return v_flex().w_full().gap(5)
      .child(h_flex().id(id).w_full().gap(10).items_center().cursor_pointer().on_mouse_down("left", stop)
        .accessibility_label(`${label}: ${on ? this.t.on : this.t.off}`)
        .on_click((_e, cx) => { onToggle(); cx.notify(); })
        .child(this.settingTitle(t, label, o))
        .child(track))
      .when(Boolean(info), (el) => el.child(info))
      .when(Boolean(hint), (el) => el.child(div().text_size(this.s.small).text_color(t.dim).child(hint)));
  }

  render(cx) {
    try {
      return this.draw(cx);
    } catch (e) {
      // Show what broke instead of a frozen panel; the next data change draws again.
      const t = palette(theme());
      console.log(`${MOD}: render failed: ${e?.stack ?? e}`);
      return v_flex().id("prc-root").size_full().p(12).gap(8).bg(t.surface).rounded(12).text_size(this.s.text).text_color(t.error)
        .child(div().font_semibold().child("PR Center: render error"))
        .child(div().text_color(t.foreground).child(String(e?.message ?? e)))
        .child(div().text_color(t.muted).child(String(e?.stack ?? "")))
        .child(div().id("prc-reset").px(10).py(5).rounded(7).border_1().border_color(t.border).text_color(t.foreground).cursor_pointer()
          .on_click((_e, cx) => { this.page = "list"; cx.notify(); }).child("Back to overview"));
    }
  }

  draw(_cx) {
    // Toasts stay away while this copy shows a PR or the settings (see Hub.working).
    this.hub.viewing(this.copy, { page: this.page, collapsed: this.collapsed });
    this.seenRev = this.hub.rev;
    this.seenStamp = this.statusStamp();
    this.focused = this.handle.is_focused();
    this.s = sizes(this.hub.config.font_size_offset);
    const t = palette(theme());
    const c = this.hub.counts();
    // `bare: true` in the block's props drops the card look, as for the shipped Files panel.
    const bare = props()?.bare === true;
    const root = v_flex().id("prc-root").size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(this.s.body)
      .when(!bare, (el) => el.bg(t.surface).rounded(12).border_1().border_color(t.border))
      .on_size_change((size, cx) => {
        const w = size.width / (Number(settings().zoom) || 1);
        if (w !== this.width) { this.width = w; cx.notify(); }
      })
      .track_focus(this.handle)
      .on_key_down((e, cx) => this.onKey(e, cx))
      .on_mouse_down("left", (_e, cx) => { this.handle.focus(); cx.notify(); });
    if (this.collapsed) return root.child(this.rail(t, c));
    const status = this.statusLine(t);
    // The onboarding takes the list's place (the header stays: settings, help, collapse).
    const onboarding = this.page === "list" && this.onboard !== "off";
    const warn = this.page === "list" && !onboarding ? this.warnCard(t) : null;
    return root
      .child(this.header(t, c))
      .when(Boolean(status) && !onboarding, (el) => el.child(status))
      .when(Boolean(warn), (el) => el.child(warn))
      .when(this.showKeys && this.page !== "settings", (el) => el.child(this.keyHelp(t)))
      .when(this.page === "detail" && this.snoozeMenu === this.openKey && Boolean(this.hub.state.prs[this.openKey]), (el) => {
        const entry = this.hub.state.prs[this.openKey];
        const p = this.priorityFor(entry);
        return this.canSnooze(p) ? el.child(this.snoozeBar(t, entry, p)) : el;
      })
      .child(onboarding ? this.onboarding(t) : this.page === "detail" ? this.detail(t) : this.page === "settings" ? this.settingsPage(t) : this.list(t));
  }
}
