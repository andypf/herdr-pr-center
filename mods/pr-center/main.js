// PR Center: review requests in a right-hand sidebar. Wide, it lists PRs and opens a
// detail page per PR; narrow (collapsed), it is a rail of counters, so the poller keeps running
// and the counts stay in view. `pr-center.toggle` switches between the two.
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, TextView, Scrollbar, ScrollHandle, Textarea, TextareaState } from "gpui-base";
import { theme, settings, layout, run, nextCommand, checking, props } from "herdr";
import * as core from "./core.js";
import { hub } from "./service.js";

const { STATUS, MOD } = core;
const ARM_MS = 4000;
const NOTICE_MS = 12000;
const RAIL_BELOW = 140; // narrower than this, draw the rail

// Theme colors can carry their own alpha (#rrggbbaa); replace it rather than append.
const alpha = (color, a) => (/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(color) ? color.slice(0, 7) + a : color);
const ON_COLOR = "#0d0f12"; // text on a bright status color, readable in light and dark themes
const CLEAR = "#00000000";
const stop = (_e, cx) => cx.stop_propagation();
const icon = (name) => `mods/${MOD}/icons/${name}.svg`;
const CHROME = Object.freeze({ height: 42, button: 26, icon: 15, title: 13.5 });
// Text truncates at the end; keep the file name and line visible by shortening the front.
const shortPath = (path) => {
  const parts = path.split("/");
  return parts.length > 2 ? `…/${parts.slice(-2).join("/")}` : path;
};

function badgeColor(t, badge) {
  return {
    new: t.accent,
    update: t.ansi6 ?? t.accent,
    reviewing: t.working ?? t.ansi4,
    approvable: t.ansi2,
    comments: t.blocked ?? t.ansi3,
    done: t.dim,
    older: t.muted,
  }[badge] ?? t.muted;
}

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

// Text sizes follow Herdr's UI font size (Settings > Look), 13 px by default, plus the panel's
// own A−/A+ offset (config font_size_offset).
function sizes(offset = 0) {
  const base = (Number(settings().ui_font_size) || 13) + offset;
  return { h1: base + 3, title: base + 1, body: base, text: base - 0.5, small: base - 1.5, tiny: base - 2.5, micro: base - 3.5 };
}

export default class PrCenter extends View {
  init(_props, cx) {
    this.s = sizes();
    this.copy = `${Date.now()}-${Math.random()}`;
    this.hub = hub();
    this.handle = cx.focus_handle();
    this.scroll = ScrollHandle.new();
    this.page = "list"; // "list" | "detail"
    this.openKey = null;
    this.cursor = 0;
    this.rowIndex = [];
    this.commentCursor = 0;
    this.armed = null; // { id, until }
    this.typing = false; // a text field has the keyboard: keys are text, not shortcuts
    this.chatArea = null; // { key, state }: the question field of the open PR
    this.focusedState = null; // the text state that has the keyboard
    this.width = null;
    this.seenRev = -1;
    this.makeStandingField();
    if (checking()) return;
    cx.spawn(async (cx) => {
      await this.hub.load();
      this.fillSettingsFields();
      cx.notify();
    });
    // One timer per copy: the leader polls, and every copy redraws only when what it shows
    // changed (data, an armed button running out, the status line's age or notice).
    cx.timer.every(1000, (cx) => {
      this.hub.tick(this.copy, cx);
      const armedOut = this.armed && Date.now() > this.armed.until;
      if (armedOut) this.armed = null;
      if (this.hub.rev !== this.seenRev || armedOut || this.statusStamp() !== this.seenStamp) cx.notify();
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
    else if (command === "refresh") this.hub.refresh();
    else if (command === "config") cx.spawn(async () => this.hub.openConfig());
    else if (command === "focus") this.handle.focus();
    else if (command === "next" || command === "prev") {
      if (this.page === "list") this.moveCursor(command === "next" ? 1 : -1, this.entries().length);
    } else if (command === "open") {
      const entry = this.entries()[this.cursor];
      if (entry) this.openDetail(entry.key, cx);
    } else if (command === "back") this.back(cx);
    else if (command === "review") {
      const key = this.page === "detail" ? this.openKey : this.entries()[this.cursor]?.key;
      if (key) this.review(key, cx);
    } else if (command === "approve" || command === "comment") {
      // Like the buttons: the first call arms, a second within four seconds posts.
      const entry = this.page === "detail" ? this.hub.state.prs[this.openKey] : null;
      if (entry?.review) this.submit(entry.key, command, cx);
    } else if (command === "settings") this.openSettings(cx);
    else if (command === "older") this.toggleOlder(cx);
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
    } else {
      if (this.width) localStorage.setItem("prc.width", JSON.stringify({ px: Math.round(this.width), config: c.expanded_width }));
      run("layout.resize", { id, px: c.collapsed_width });
    }
  }

  // The rows the list shows, in display order: what keys and commands move over.
  entries() {
    const g = this.groups();
    return [...g.main, ...(this.olderOpen ? g.older : []), ...g.done];
  }

  // The list's groups, narrowed to the repo pill picked (kept in localStorage).
  groups() {
    const g = core.groupEntries(this.hub.state);
    const pick = this.repoFilter;
    if (!pick) return g;
    const only = (list) => list.filter((e) => core.repoId(e.pr) === pick);
    const out = { main: only(g.main), older: only(g.older), done: only(g.done) };
    // A repo that left the list takes its filter along.
    if (!out.main.length && !out.older.length && !out.done.length) { localStorage.removeItem("prc.repoFilter"); return g; }
    return out;
  }

  get repoFilter() { return localStorage.getItem("prc.repoFilter") || null; }

  pickRepo(id, cx) {
    if (!id || id === this.repoFilter) localStorage.removeItem("prc.repoFilter");
    else localStorage.setItem("prc.repoFilter", id);
    this.cursor = 0;
    cx?.notify();
  }

  openDetail(key, cx) {
    this.page = "detail";
    if (this.chatArea?.key !== key) this.chatArea = { key, state: this.textArea(this.t.chat_placeholder, "") };
    this.openKey = key;
    this.commentCursor = 0;
    this.armed = null;
    cx.spawn(async (cx) => { await this.hub.fetchBody(key); cx.notify(); });
    cx.notify();
  }

  back(cx) { this.page = "list"; this.openKey = null; this.armed = null; cx.notify(); }

  // Two clicks for anything that posts to GitHub.
  confirm(id, cx, action) {
    if (this.armed?.id === id && Date.now() < this.armed.until) {
      this.armed = null;
      action();
    } else {
      this.armed = { id, until: Date.now() + ARM_MS };
    }
    cx.notify();
  }

  review(key, cx) {
    cx.spawn(async (cx) => { await this.hub.startReview(key); cx.notify(); });
  }

  // Text states can't be made while rendering: the question field is made when a detail page
  // opens, the settings fields in init (and filled once the config has loaded).
  makeStandingField() {
    this.standingArea = this.textArea(this.t.instr_placeholder, "",
      (v) => { if (v !== this.hub.config.review_instructions) this.hub.setConfig({ review_instructions: v }); });
  }

  // The settings fields show config.json as it is now (it may have been edited by hand).
  fillSettingsFields() {
    if (this.typing) return;
    const c = this.hub.config;
    this.standingArea.set_value(c.review_instructions);
  }

  // A multi-line field that saves when it loses the keyboard.
  textArea(placeholder, value, save = null) {
    const state = TextareaState.new({ placeholder, value: value ?? "", rows: 3 });
    state.set_auto_grow(3, 10);
    state.set_soft_wrap(true);
    state.on("focus", (_e, cx) => { this.typing = true; this.focusedState = state; cx.notify(); });
    state.on("blur", (_e, cx) => { this.typing = false; this.focusedState = null; save?.(state.value()); cx.notify(); });
    return state;
  }

  field(t, id, state) {
    return div().id(id).w_full().px(10).py(8).rounded(8).bg(t.raised)
      .border_1().border_color(this.typing && this.focusedField === id ? t.accent : t.border)
      .cursor_text().on_mouse_down("left", (_e, cx) => { this.focusedField = id; cx.stop_propagation(); })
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

  submit(key, kind, cx) {
    this.confirm(`${kind}:${key}`, cx, () => cx.spawn(async (cx) => { await this.hub.submit(key, kind); cx.notify(); }));
  }

  // ---- Keyboard ----

  onKey(e, cx) {
    const k = e.keystroke;
    if (this.typing) {
      // Esc leaves the field (which saves it); ⌘/Ctrl+Enter sends a question; every other key is text.
      if (k === "escape") { this.handle.focus(); cx.stop_propagation(); }
      else if ((k === "cmd-enter" || k === "ctrl-enter") && this.chatArea && this.focusedState === this.chatArea.state) { this.ask(cx); cx.stop_propagation(); }
      return;
    }
    if (k === "-" || k === "cmd--") { this.fontBy(-1); cx.stop_propagation(); return; }
    if (k === "=" || k === "+" || k === "shift-=" || k === "cmd-=") { this.fontBy(1); cx.stop_propagation(); return; }
    if (this.page === "settings") {
      if (k === "escape" || k === "backspace") { this.openSettings(cx); cx.stop_propagation(); }
      return;
    }
    if (this.page === "list") {
      const list = this.entries();
      if (k === "j" || k === "down") this.moveCursor(1, list.length);
      else if (k === "k" || k === "up") this.moveCursor(-1, list.length);
      else if ((k === "enter" || k === "l" || k === "right") && list[this.cursor]) this.openDetail(list[this.cursor].key, cx);
      else if (k === "r") this.hub.refresh();
      else if (k === "e") this.toggleOlder(cx);
      else if (k === "o" && list[this.cursor]) this.hub.openUrl(list[this.cursor].pr.url);
      else return;
    } else {
      const entry = this.hub.state.prs[this.openKey];
      const comments = entry?.review?.inline_comments ?? [];
      if (k === "escape" || k === "backspace" || k === "h" || k === "left") this.back(cx);
      else if (!entry) return;
      else if (k === "j" || k === "down") this.commentCursor = Math.min(comments.length - 1, this.commentCursor + 1);
      else if (k === "k" || k === "up") this.commentCursor = Math.max(0, this.commentCursor - 1);
      else if ((k === "space" || k === "x") && comments[this.commentCursor]) this.hub.toggleComment(entry.key, comments[this.commentCursor].id);
      else if (k === "o") this.hub.openUrl(entry.pr.url);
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

  // ---- Pieces ----

  badge(t, entry, compact = false) {
    const b = core.badgeOf(entry);
    const color = badgeColor(t, b);
    const el = div().flex_none().px(compact ? 4 : 5).py(1).rounded(4).text_size(this.s.tiny).font_semibold()
      .text_color(color).bg(alpha(color, "1f")).border_1().border_color(alpha(color, "55"))
      .child(`[${this.t[`badge_${b}`]}]`);
    return b === "reviewing" ? el.loop("opacity", { from: 0.45, to: 1, period: 1200 }) : el;
  }

  button(t, id, label, onClick, o = {}) {
    const kind = o.kind ?? "secondary";
    const armed = this.armed?.id === o.armId && Boolean(o.armId);
    const bg = o.disabled ? t.raised : armed ? t.blocked : kind === "primary" ? t.solid : kind === "success" ? t.ansi2 : CLEAR;
    const fg = o.disabled ? t.dim : armed ? ON_COLOR : kind === "primary" ? t.solid_foreground : kind === "success" ? ON_COLOR : t.foreground;
    return h_flex().id(id).w_full().min_h(30).px(12).py(6).gap(6).items_center().justify_center().rounded(7)
      .bg(bg).text_color(fg).text_size(this.s.body).font_medium()
      .when(kind === "secondary" && !armed, (el) => el.border_1().border_color(t.border))
      .when(!o.disabled, (el) => el.cursor_pointer().hover((s) => (kind === "secondary" && !armed ? s.bg(t.hover) : s.opacity(0.88)))
        .on_click((_e, cx) => onClick(cx)))
      .on_mouse_down("left", stop)
      .child(div().text_center().child(armed ? this.t.confirm(label) : label));
  }

  // Header buttons use the metrics of Herdr's own title bar (herdr-glass-chrome, sheet-tabs):
  // 26 px targets, 15 px icons, radius 6, muted turning foreground on hover. They stay that
  // size when A−/A+ scales the panel's text, like Herdr's chrome does.
  iconButton(t, id, glyph, onClick, o = {}) {
    return div().id(id).size(CHROME.button).flex_none().flex().items_center().justify_center().rounded(6).cursor_pointer()
      .text_color(o.active ? t.foreground : t.muted).when(Boolean(o.active), (e) => e.bg(t.selected))
      .hover((s) => s.bg(t.hover).text_color(t.foreground)).on_mouse_down("left", stop).on_click((_e, cx) => onClick(cx))
      .child(o.spin ? svg(icon("spinner")).size(CHROME.icon).spin(900) : svg(icon(glyph)).size(CHROME.icon));
  }

  fontButton(t, id, by) {
    const at = this.hub.config.font_size_offset;
    const limit = by < 0 ? at <= core.FONT_OFFSET.min : at >= core.FONT_OFFSET.max;
    return div().id(id).h(CHROME.button).min_w(CHROME.button).px(4).flex_none().flex().items_center().justify_center().rounded(6)
      .text_color(limit ? t.dim : t.muted).font_semibold()
      .when(!limit, (e) => e.cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click(() => this.fontBy(by)))
      .on_mouse_down("left", stop)
      .child(h_flex().items_end()
        .child(div().text_size(by < 0 ? 11 : 15).child("A"))
        .child(div().text_size(10).child(by < 0 ? "−" : "+")));
  }

  fontBy(by) {
    const next = this.hub.config.font_size_offset + by;
    if (next < core.FONT_OFFSET.min || next > core.FONT_OFFSET.max) return;
    this.hub.setConfig({ font_size_offset: next });
  }

  header(t, c) {
    const h = this.hub;
    return h_flex().h(CHROME.height).flex_none().pl(14).pr(8).gap(3).items_center().border_b(1).border_color(t.border).bg(t.chrome)
      .child(div().font_semibold().text_size(CHROME.title).text_color(t.foreground).truncate().child(this.t.title))
      .when(c.actionable > 0, (el) => el.child(div().ml(6).flex_none().px(6).rounded(8).bg(t.accent).text_color(t.accent_foreground).text_size(11).font_semibold().child(String(c.actionable))))
      .child(div().flex_1())
      .child(this.fontButton(t, "prc-font-down", -1))
      .child(this.fontButton(t, "prc-font-up", 1))
      .child(div().w(1).h(16).mx(4).bg(t.border))
      .child(this.iconButton(t, "prc-settings", "settings", (cx) => this.openSettings(cx), { active: this.page === "settings" }))
      .child(this.iconButton(t, "prc-refresh", "refresh", () => h.refresh(), { spin: h.polling }))
      .child(this.iconButton(t, "prc-collapse", "collapse", () => this.toggle()));
  }

  openSettings(cx) {
    if (this.page === "settings") { this.page = this.prevPage ?? "list"; }
    else {
      this.prevPage = this.page; this.page = "settings"; this.fillSettingsFields();
      cx.spawn(async (cx) => { await this.hub.detect(true); cx.notify(); });
    }
    this.armed = null;
    cx.notify();
  }

  // What the status line shows that changes with time alone: the poll's age (in minutes, so it
  // changes once a minute) and whether a notice is still up.
  statusStamp() {
    const h = this.hub;
    return `${core.agoCoarse(h.state.lastPollAt)}|${Boolean(h.notice && Date.now() - h.notice.at < NOTICE_MS)}`;
  }

  statusLine(t) {
    const h = this.hub, s = h.state;
    const err = s.lastError;
    const notice = h.notice && Date.now() - h.notice.at < NOTICE_MS ? h.notice : null;
    const line = h.polling ? this.t.polling : s.lastPollAt ? this.t.last_poll(core.agoCoarse(s.lastPollAt)) : this.t.never_polled;
    const c = h.config;
    const hosts = core.searchHosts(c, h.hosts);
    const filter = [
      hosts.length > 1 ? this.t.filter_hosts(hosts.length) : hosts[0],
      c.repos.length ? this.t.filter_repos(c.repos.length) : this.t.filter_all_repos,
      c.ignore_repos.length ? this.t.filter_ignored(c.ignore_repos.length) : null,
      c.only_new_since_start && core.olderCount(s) ? this.t.filter_older(core.olderCount(s)) : null,
    ].filter(Boolean).join(" · ");
    const hostErrors = Object.entries(h.hostErrors ?? {});
    return v_flex().flex_none().px(12).py(5).gap(4).border_b(1).border_color(t.border).text_size(this.s.small)
      .child(div().text_color(t.dim).child(line))
      .child(div().id("prc-filter").text_color(t.dim).truncate().cursor_pointer().hover((st) => st.text_color(t.muted))
        .on_mouse_down("left", stop).on_click((_e, cx) => { if (this.page !== "settings") this.openSettings(cx); }).child(filter))
      .children(hostErrors.map(([host, message]) => div().id(`prc-hosterr-${host}`).text_color(t.blocked ?? t.ansi3).truncate().cursor_pointer()
        .on_mouse_down("left", stop).on_click((_e, cx) => { if (this.page !== "settings") this.openSettings(cx); })
        .child(this.t.host_failed(host, message))))
      .when(Boolean(err), (el) => el.child(div().text_color(t.ansi1).child(`${this.t.err_gh} (${err.message})`)))
      .when(Boolean(h.configError), (el) => el.child(div().text_color(t.ansi1).child(h.configError)))
      .when(!h.configError && (h.configWarnings?.length ?? 0) > 0, (el) => el.child(div().id("prc-warn").text_color(t.blocked ?? t.ansi3).truncate().cursor_pointer()
        .on_mouse_down("left", stop).on_click((_e, cx) => { if (this.page !== "settings") this.openSettings(cx); })
        .child(`⚠ ${this.t.config_warnings(h.configWarnings.length)}: ${h.configWarnings[0]}`)))
      .when(Boolean(notice), (el) => el.child(div().text_color(notice.level === "error" ? t.ansi1 : notice.level === "success" ? t.ansi2 : t.muted).child(notice.text)));
  }

  row(t, entry, i) {
    const pr = entry.pr;
    const selected = i === this.cursor;
    return v_flex().id(`prc-row-${entry.key}`).w_full().flex_none().px(10).py(7).gap(3).rounded(7).cursor_pointer()
      .when(selected, (el) => el.bg(t.selected)).hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => { this.cursor = i; this.openDetail(entry.key, cx); this.handle.focus(); })
      .child(h_flex().gap(6).items_center()
        .child(this.badge(t, entry))
        .child(div().flex_1().min_w(0).truncate().text_size(this.s.small).text_color(t.muted).child(`${core.repoName(pr.repo)}#${pr.number}`))
        .child(div().flex_none().text_size(this.s.small).text_color(t.dim).child(core.ago(pr.updatedAt))))
      .child(div().w_full().text_size(this.s.body).text_color(entry.status === STATUS.DONE ? t.muted : t.foreground).truncate().child(pr.title))
      .when(Boolean(entry.error), (el) => el.child(div().w_full().truncate().text_size(this.s.small).text_color(t.ansi1).child(entry.error.message)));
  }

  // Folded by default; the choice is kept across reloads and restarts.
  get olderOpen() { return localStorage.getItem("prc.olderOpen") === "1"; }

  toggleOlder(cx) {
    localStorage.setItem("prc.olderOpen", this.olderOpen ? "0" : "1");
    cx?.notify();
  }

  sectionHeader(t, id, label, o = {}) {
    const el = h_flex().id(id).w_full().flex_none().px(10).pt(12).pb(5).gap(6).items_center()
      .text_size(this.s.small).font_semibold().text_color(t.dim);
    if (!o.onClick) return el.child(label);
    return el.rounded(6).cursor_pointer().hover((s) => s.text_color(t.muted)).on_click((_e, cx) => o.onClick(cx))
      .child(svg(icon(o.open ? "chevron-down" : "chevron-right")).size(12))
      .child(label);
  }

  // One pill per repo in the list, with its count; a click shows only that repo, again: all.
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
    const pick = this.repoFilter;
    const pill = (id, text, n, on) => h_flex().id(`prc-pill-${id || "all"}`).flex_none().gap(4).px(8).py(2).rounded(10).cursor_pointer()
      .border_1().border_color(on ? t.accent : t.border).bg(on ? alpha(t.accent, "2e") : CLEAR)
      .text_size(this.s.small).text_color(on ? t.foreground : t.muted)
      .hover((st) => st.bg(on ? alpha(t.accent, "3d") : t.hover))
      .on_mouse_down("left", stop).on_click((_e, cx) => this.pickRepo(id, cx))
      .child(text).child(div().text_color(t.dim).child(String(n)));
    return h_flex().id("prc-pills").flex_none().w_full().flex_wrap().gap(5).px(10).py(7).border_b(1).border_color(t.border)
      .child(pill(null, this.t.pill_all, all.length, !pick))
      .children(names.sort((a, b) => b.n - a.n || label(a).localeCompare(label(b))).map((x) => pill(x.id, label(x), x.n, pick === x.id)));
  }

  list(t) {
    const g = this.groups();
    const all = this.entries();
    this.cursor = Math.min(this.cursor, Math.max(0, all.length - 1));
    const children = [];
    this.rowIndex = [];
    let i = 0;
    const rows = (list) => list.forEach((e) => { this.rowIndex.push(children.length); children.push(this.row(t, e, i++)); });
    rows(g.main);
    if (!g.main.length) {
      const s = this.hub.state;
      const text = !s.lastPollAt ? this.t.loading
        : !this.hub.config.only_new_since_start ? this.t.empty
        : g.older.length ? this.t.empty_since_start_older : this.t.empty_since_start;
      children.push(div().px(10).py(12).text_size(this.s.body).text_color(t.dim).child(text));
    }
    if (g.older.length) {
      const open = this.olderOpen;
      children.push(this.sectionHeader(t, "prc-older", this.t.section_older(g.older.length), { open, onClick: (cx) => this.toggleOlder(cx) }));
      if (open) {
        children.push(div().px(10).pb(4).text_size(this.s.small).text_color(t.dim).child(this.t.older_hint));
        rows(g.older);
      }
    }
    if (g.done.length) {
      children.push(this.sectionHeader(t, "prc-done", `${this.t.section_done} (${g.done.length})`));
      rows(g.done);
    }
    const pills = this.pills(t);
    const scroller = div().flex_1().min_h(0).relative()
      .child(v_flex().id("prc-list").absolute().inset_0().overflow_y_scroll().track_scroll(this.scroll).p(6).gap(2).children(children))
      .child(Scrollbar.vertical("prc-list").absolute().inset_0());
    return v_flex().flex_1().min_h(0).when(Boolean(pills), (el) => el.child(pills)).child(scroller);
  }

  section(t, title, body) {
    return v_flex().w_full().gap(6)
      .child(div().text_size(this.s.small).font_semibold().text_color(t.dim).child(title.toUpperCase()))
      .child(body);
  }

  recommendation(t, entry) {
    const r = entry.review;
    let color = t.muted, text = this.t.rec_none;
    if (entry.status === STATUS.REVIEWING || this.hub.busy[entry.key] === "starting") { color = t.working ?? t.ansi4; text = this.t.rec_reviewing; }
    else if (r) { color = r.approvable ? t.ansi2 : t.blocked ?? t.ansi3; text = r.approvable ? this.t.rec_approvable : this.t.rec_changes; }
    const box = v_flex().w_full().p(10).gap(4).rounded(8).bg(alpha(color, "14")).border_1().border_color(alpha(color, "55"))
      .child(h_flex().gap(8).items_center()
        .child(div().text_color(color).font_semibold().text_size(this.s.body).child(`${r?.approvable ? "✓" : r ? "✎" : "•"} ${text}`)))
      .when(entry.status === STATUS.REVIEWING, (el) => el.child(div().text_size(this.s.small).text_color(t.muted).child(this.t.reviewing_hint(entry.job?.agent ?? core.agentLabel(this.hub.config)))))
      .when(Boolean(r) && entry.status !== STATUS.REVIEWING, (el) => el.child(div().text_size(this.s.small).text_color(t.dim)
        .child(this.t.reviewed_ago(core.ago(r.at), r.cost ? r.cost.toFixed(2) : null, r.model, r.agent))))
      .when(Boolean(r?.instructions?.standing) && entry.status !== STATUS.REVIEWING, (el) => el.child(
        div().text_size(this.s.small).text_color(t.dim).child(this.t.instr_used)));
    return entry.status === STATUS.REVIEWING ? box.loop("opacity", { from: 0.6, to: 1, period: 1600 }) : box;
  }

  commentItem(t, entry, c, i) {
    const on = Boolean(entry.review.selected?.[c.id]);
    const focused = i === this.commentCursor;
    const sev = { critical: t.ansi1, major: t.blocked ?? t.ansi3, minor: t.ansi4, nit: t.dim }[c.severity] ?? t.muted;
    return h_flex().id(`prc-c-${c.id}`).w_full().p(8).gap(8).items_start().rounded(7).cursor_pointer()
      .border_1().border_color(focused ? t.accent : t.border).when(!on, (el) => el.opacity(0.6))
      .hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => { this.commentCursor = i; this.hub.toggleComment(entry.key, c.id); cx.notify(); })
      .child(div().flex_none().mt(2).w(16).h(16).rounded(3).flex().items_center().justify_center().text_size(this.s.tiny)
        .border_1().border_color(on ? t.accent : t.input ?? t.border).bg(on ? t.accent : CLEAR).text_color(t.accent_foreground)
        .child(on ? "✓" : ""))
      .child(v_flex().flex_1().min_w(0).gap(3)
        .child(h_flex().gap(6).items_center()
          .child(div().flex_none().text_size(this.s.tiny).text_color(t.dim).child(c.id))
          .child(div().flex_none().px(4).rounded(3).text_size(this.s.tiny).font_semibold().text_color(sev).bg(alpha(sev, "1f")).child(this.t.severity[c.severity]))
          .when(c.source === "chat" || Boolean(c.edited), (el) => el.child(div().flex_none().px(4).rounded(3).text_size(this.s.tiny).font_semibold()
            .text_color(t.accent).bg(alpha(t.accent, "1f")).child(c.source === "chat" ? this.t.comment_new : this.t.comment_edited)))
          .child(div().flex_1().min_w(0).truncate().text_size(this.s.small).text_color(t.muted).font_family(settings().font_family ?? "JetBrains Mono")
            .child(`${shortPath(c.path)}${c.line ? `:${c.line}` : ""}`)))
        .child(div().w_full().text_size(this.s.text).text_color(t.foreground).child(c.body))
        .when(!c.anchored, (el) => el.child(div().text_size(this.s.tiny).text_color(t.dim).child(this.t.folded))));
  }

  actions(t, entry) {
    const s = this.t, key = entry.key, busy = this.hub.busy[key];
    const r = entry.review;
    const out = [];
    const disabled = Boolean(busy) || entry.status === STATUS.REVIEWING;
    if (busy === "posting") out.push(this.button(t, "prc-busy", s.posting, () => {}, { disabled: true }));
    if (entry.status === STATUS.NEW_OR_UPDATED) {
      out.push(this.button(t, "prc-review", busy === "starting" ? s.starting : s.review_now, (cx) => this.review(key, cx), { kind: "primary", disabled }));
    } else if (entry.status === STATUS.READY_APPROVABLE && r) {
      out.push(this.button(t, "prc-approve", s.approve_now, (cx) => this.submit(key, "approve", cx), { kind: "success", disabled, armId: `approve:${key}` }));
      out.push(this.button(t, "prc-comment", s.comment_only, (cx) => this.submit(key, "comment", cx), { disabled, armId: `comment:${key}` }));
    } else if (entry.status === STATUS.READY_CHANGES_NEEDED && r) {
      out.push(this.button(t, "prc-comment", s.post_comments, (cx) => this.submit(key, "comment", cx), { kind: "primary", disabled, armId: `comment:${key}` }));
      out.push(this.button(t, "prc-approve", s.approve_anyway, (cx) => this.submit(key, "approve", cx), { disabled, armId: `approve:${key}` }));
    }
    if ([STATUS.READY_APPROVABLE, STATUS.READY_CHANGES_NEEDED, STATUS.DONE].includes(entry.status)) {
      out.push(this.button(t, "prc-rereview", s.review_again, (cx) => this.review(key, cx), { disabled }));
    }
    out.push(this.button(t, "prc-open", s.open_github, () => this.hub.openUrl(entry.pr.url)));
    out.push(this.button(t, "prc-back", s.back, (cx) => this.back(cx)));
    return v_flex().flex_none().p(10).gap(6).border_t(1).border_color(t.border).children(out);
  }

  detail(t) {
    const entry = this.hub.state.prs[this.openKey];
    if (!entry) {
      this.page = "list";
      return this.list(t);
    }
    const s = this.t, pr = entry.pr, r = entry.review;
    const body = this.hub.bodies[entry.key];
    const comments = r?.inline_comments ?? [];
    const selected = comments.filter((c) => r.selected?.[c.id]).length;
    const content = v_flex().w_full().p(12).gap(14)
      .child(v_flex().w_full().gap(5)
        .child(h_flex().gap(6).items_center().child(this.badge(t, entry))
          .child(div().flex_1().min_w(0).truncate().text_size(this.s.small).text_color(t.muted).child(`${pr.repo}#${pr.number}`)))
        .child(div().w_full().text_size(this.s.h1).font_semibold().text_color(t.foreground).child(pr.title))
        .child(div().text_size(this.s.small).text_color(t.muted).child(s.meta_by(pr.author, core.ago(pr.updatedAt))))
        .child(h_flex().gap(8).flex_wrap().text_size(this.s.small)
          .child(div().text_color(t.dim).truncate().child(`${pr.baseRefName} ← ${pr.headRefName}`))
          .child(div().text_color(t.ansi2).child(`+${pr.additions}`))
          .child(div().text_color(t.ansi1).child(`−${pr.deletions}`))
          .child(div().text_color(t.dim).child(s.meta_files(pr.changedFiles))))
        .when(Boolean(entry.done), (el) => el.child(div().text_size(this.s.small).text_color(t.ansi2)
          .child((entry.done.action === "approved" ? s.done_approved(core.ago(entry.done.at)) : s.done_commented(core.ago(entry.done.at)))
            + s.done_detail(entry.done.comments ?? 0, entry.done.folded ?? 0)))))
      .child(this.recommendation(t, entry))
      .when(Boolean(r?.stale), (el) => el.child(div().w_full().p(8).rounded(7).bg(alpha(t.blocked ?? t.ansi3, "1a")).text_size(this.s.small).text_color(t.blocked ?? t.ansi3).child(s.stale)))
      .when(Boolean(entry.error), (el) => el.child(div().w_full().p(8).rounded(7).bg(alpha(t.ansi1, "1a")).text_size(this.s.small).text_color(t.ansi1).child(entry.error.message)))
      .when(Boolean(entry.postError), (el) => el.child(v_flex().w_full().p(8).gap(3).rounded(7).bg(alpha(t.ansi1, "1a")).border_1().border_color(alpha(t.ansi1, "55"))
        .child(div().text_size(this.s.small).font_semibold().text_color(t.ansi1).child(`${s.post_failed(entry.postError.kind)} · ${core.ago(entry.postError.at)}`))
        .child(div().text_size(this.s.small).text_color(t.ansi1).child(entry.postError.message))))
      .when(Boolean(r?.summary), (el) => el.child(this.section(t, s.summary, TextView.markdown(`prc-sum-${entry.key}`, r.summary).w_full().text_size(this.s.body))))
      .when(Boolean(r?.overall_comment), (el) => el.child(this.section(t, s.overall, TextView.markdown(`prc-overall-${entry.key}`, r.overall_comment).w_full().text_size(this.s.body))))
      .when(Boolean(r), (el) => el.child(this.section(t, s.comments(selected, comments.length),
        comments.length ? v_flex().w_full().gap(6).children(comments.map((c, i) => this.commentItem(t, entry, c, i)))
          : div().text_size(this.s.text).text_color(t.dim).child(s.no_comments))))
      .when(Boolean(r?.dir) && entry.status !== STATUS.REVIEWING, (el) => el.child(this.chat(t, entry)))
      .when(!r && typeof body === "string" && body.trim() !== "", (el) => el.child(this.section(t, s.description,
        TextView.markdown(`prc-body-${entry.key}`, body.length > 3000 ? `${body.slice(0, 3000)}…` : body).w_full().text_size(this.s.body))));
    return v_flex().flex_1().min_h(0)
      .child(div().flex_1().min_h(0).relative()
        .child(v_flex().id("prc-detail").absolute().inset_0().overflow_y_scroll().child(content))
        .child(Scrollbar.vertical("prc-detail").absolute().inset_0()))
      .child(this.actions(t, entry));
  }

  // Questions about the review, answered by the agent in the background, below the comments.
  chat(t, entry) {
    const s = this.t;
    const agent = entry.asking?.agent ?? core.agentLabel(this.hub.config);
    const message = (m, i) => {
      const mine = m.role === "user";
      const color = m.error ? t.ansi1 : mine ? t.accent : t.border;
      return v_flex().w_full().p(9).gap(5).rounded(8).border_1().border_color(alpha(color, mine || m.error ? "55" : "ff"))
        .bg(mine ? alpha(t.accent, "12") : m.error ? alpha(t.ansi1, "12") : t.raised)
        .child(h_flex().gap(6).text_size(this.s.tiny).text_color(t.dim)
          .child(div().font_semibold().text_color(mine ? t.accent : m.error ? t.ansi1 : t.muted).child(mine ? s.chat_you : m.agent ?? agent))
          .child(div().child(core.ago(m.at)))
          .when(typeof m.cost === "number" && m.cost > 0, (el) => el.child(div().child(`$${m.cost.toFixed(2)}`))))
        .child(mine || m.error ? div().w_full().text_size(this.s.text).text_color(m.error ? t.ansi1 : t.foreground).child(m.text)
          : TextView.markdown(`prc-chat-${entry.key}-${i}`, m.text).w_full().text_size(this.s.text))
        .when(Boolean(m.changes), (el) => el.child(div().text_size(this.s.small).font_semibold().text_color(t.ansi2)
          .child(s.chat_changes(m.changes.added, m.changes.updated))));
    };
    const busy = Boolean(entry.asking);
    return this.section(t, s.chat_title(agent), v_flex().w_full().gap(7)
      .children((entry.chat ?? []).map(message))
      .when(busy, (el) => el.child(div().w_full().p(9).rounded(8).border_1().border_color(alpha(t.working ?? t.ansi4, "55"))
        .text_size(this.s.text).text_color(t.working ?? t.ansi4).child(s.chat_thinking(agent)).loop("opacity", { from: 0.5, to: 1, period: 1400 })))
      .when(this.chatArea?.key === entry.key, (el) => el.child(this.field(t, "prc-chat", this.chatArea.state)))
      .child(h_flex().w_full().gap(8).items_center()
        .child(div().flex_1().text_size(this.s.small).text_color(t.dim).child(s.chat_hint))
        .child(div().w(110).child(this.button(t, "prc-ask", s.chat_send, (cx) => this.ask(cx), { kind: "primary", disabled: busy })))));
  }

  rail(t, c) {
    const pill = (n, color, label) => v_flex().w_full().items_center().gap(1).py(4)
      .child(div().min_w(24).h(22).px(5).flex().items_center().justify_center().rounded(10)
        .bg(n > 0 ? color : CLEAR).border_1().border_color(n > 0 ? color : t.border)
        .text_size(this.s.small).font_semibold().text_color(n > 0 ? ON_COLOR : t.dim).child(String(n)))
      .child(div().text_size(this.s.micro).text_color(t.dim).child(label));
    return v_flex().id("prc-rail").size_full().items_center().pt(10).gap(6).cursor_pointer()
      .on_click(() => this.toggle())
      .child(div().text_size(this.s.small).font_semibold().text_color(t.muted).child("PR"))
      .child(svg(icon("expand")).size(CHROME.icon).text_color(t.muted))
      .child(pill(c.comments, badgeColor(t, "comments"), this.t.rail_comments))
      .child(pill(c.approvable, badgeColor(t, "approvable"), this.t.rail_approvable))
      .child(pill(c.new + c.update, badgeColor(t, "new"), this.t.rail_new))
      .when(c.reviewing > 0, (el) => el.child(pill(c.reviewing, badgeColor(t, "reviewing"), "…").loop("opacity", { from: 0.5, to: 1, period: 1200 })));
  }

  chip(t, id, label, on, onPick, disabled = false) {
    return div().id(id).flex_none().px(11).py(5).rounded(7).border_1()
      .border_color(on ? t.accent : t.border).bg(on ? alpha(t.accent, "2e") : CLEAR)
      .text_size(this.s.text).text_color(on ? t.foreground : disabled ? t.dim : t.muted).when(on, (e) => e.font_semibold())
      .on_mouse_down("left", stop)
      .when(!disabled, (el) => el.cursor_pointer().hover((s) => s.bg(on ? alpha(t.accent, "3d") : t.hover)).on_click((_e, cx) => { onPick(); cx.notify(); }))
      .child(label);
  }

  settingRow(t, title, control, hint) {
    return v_flex().w_full().gap(7)
      .child(div().text_size(this.s.small).font_semibold().text_color(t.dim).child(title.toUpperCase()))
      .child(control)
      .when(Boolean(hint), (el) => el.children(String(hint).split("\n").map((line) => div().text_size(this.s.small).text_color(t.dim).child(line))));
  }

  // A 16 px checkbox: ticked, empty, or "–" for a group whose repos are partly ticked.
  checkbox(t, state) {
    const on = state === "on" || state === true, mixed = state === "mixed";
    return div().flex_none().w(16).h(16).rounded(3).flex().items_center().justify_center().text_size(this.s.tiny)
      .border_1().border_color(on || mixed ? t.accent : t.input ?? t.border).bg(on ? t.accent : mixed ? alpha(t.accent, "2e") : CLEAR)
      .text_color(on ? t.accent_foreground : t.accent).child(on ? "✓" : mixed ? "–" : "");
  }

  // Every repository review requests came from, by owner, each with a checkbox: unticked ones
  // are ignored; new ones come ticked.
  repoList(t) {
    const h = this.hub, c = h.config, s = this.t;
    const tree = core.repoTree(h.state.knownRepos, c, Object.values(h.state.prs).map((e) => e.pr));
    if (!tree.length) return div().text_size(this.s.text).text_color(t.dim).child(s.set_repos_empty);
    // Poll at once, so the list follows the boxes.
    const set = (ignore_repos) => h.setConfig({ ignore_repos }).then(() => h.refresh());
    const row = (id, indent, state, label, meta, onClick) => h_flex().id(id).w_full().gap(8).items_center().pl(indent).pr(8).py(4).rounded(6)
      .cursor_pointer().hover((st) => st.bg(t.hover)).on_mouse_down("left", stop).on_click((_e, cx) => { onClick(); cx.notify(); })
      .child(this.checkbox(t, state))
      .child(label)
      .child(div().flex_1())
      .when(Boolean(meta), (el) => el.child(div().flex_none().text_size(this.s.small).text_color(t.dim).child(meta)));
    const out = [];
    for (const g of tree) {
      const hosts = g.hosts.filter((x) => x !== core.DEFAULT_HOST);
      out.push(row(`set-org-${g.owner}`, 4, g.state,
        div().text_size(this.s.text).font_semibold().text_color(g.state === "off" ? t.muted : t.foreground).child(g.owner),
        [g.repos.length ? s.set_repos_count(g.repos.length) : s.set_repos_all, ...hosts].join(" · "),
        () => set(core.toggleOwner(c, g.owner, g.state !== "on"))));
      for (const r of g.repos) {
        out.push(row(`set-repo-${r.repo}`, 28, g.state === "off" ? false : r.on,
          div().text_size(this.s.text).text_color(r.on && g.state !== "off" ? t.foreground : t.muted).truncate().child(r.name),
          r.count ? s.pr_count(r.count) : null,
          () => set(core.toggleRepo(c, r.repo, !(r.on && g.state !== "off"), h.state.knownRepos))));
      }
    }
    return v_flex().w_full().gap(1).p(4).rounded(8).border_1().border_color(t.border).children(out);
  }

  // Only what most people change; everything else is in config.json ("Edit config.json…").
  settingsPage(t) {
    const h = this.hub, c = h.config, s = this.t;
    const set = (patch) => h.setConfig(patch);
    const chips = (prefix, options) => h_flex().w_full().gap(6).flex_wrap()
      .children(options.map((o, i) => this.chip(t, `${prefix}-${i}`, o.label, o.on, o.pick, o.disabled)));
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

    // GitHub accounts: every host gh is logged into; none picked means all that work.
    const detected = h.hosts ?? [];
    const searched = core.searchHosts(c, detected);
    const hosts = detected.map((x) => ({
      label: x.ok ? `${x.host} · ${x.login}` : `${x.host} ⚠`,
      on: searched.includes(x.host),
      pick: () => {
        const next = searched.includes(x.host) ? searched.filter((y) => y !== x.host) : [...searched, x.host];
        const auto = detected.filter((y) => y.ok).map((y) => y.host);
        set({ github_hosts: next.length && JSON.stringify([...next].sort()) !== JSON.stringify([...auto].sort()) ? next : [] });
      },
    }));
    const broken = detected.filter((x) => !x.ok);

    // The panel's language only: comments follow the instructions (English by default), answers
    // the language of the question.
    const languages = [
      { label: "English", on: c.ui_language === "en", pick: () => set({ ui_language: "en" }) },
      { label: "Deutsch", on: c.ui_language === "de", pick: () => set({ ui_language: "de" }) },
    ];

    const content = v_flex().w_full().p(14).gap(18)
      .child(div().text_size(this.s.h1).font_semibold().child(s.settings_title))
      .when(warnings.length > 0, (el) => el.child(v_flex().w_full().p(8).gap(3).rounded(7).bg(alpha(t.blocked ?? t.ansi3, "1a"))
        .border_1().border_color(alpha(t.blocked ?? t.ansi3, "55")).text_size(this.s.small).text_color(t.blocked ?? t.ansi3)
        .child(div().font_semibold().child(s.config_warnings(warnings.length)))
        .children(warnings.map((w) => div().child(w)))))
      .child(this.settingRow(t, s.set_agent, chips("set-agent", agents), h.agents ? null : s.set_agent_checking))
      .when(Boolean(modelKey), (el) => el.child(this.settingRow(t, s.set_model, chips("set-model", models), c.agent === "claude" ? null : s.set_model_other(modelKey))))
      .child(this.settingRow(t, s.set_instructions, this.field(t, "prc-instr", this.standingArea), s.set_instructions_hint))
      .child(this.settingRow(t, s.set_hosts, detected.length ? chips("set-host", hosts) : div().text_size(this.s.text).text_color(t.muted).child(searched.join(", ")),
        [s.set_hosts_hint, ...broken.map((x) => s.set_host_broken(x.host))].join("\n")))
      .child(this.settingRow(t, s.set_repos, this.repoList(t), [s.set_repos_hint, c.repos.length ? s.set_repos_limited(c.repos.join(", ")) : null].filter(Boolean).join("\n")))
      .child(this.settingRow(t, s.set_language, chips("set-lang", languages)))
      .child(this.settingRow(t, s.set_auto_review, chips("set-auto", [
        { label: s.on, on: c.auto_review, pick: () => set({ auto_review: true }) },
        { label: s.off, on: !c.auto_review, pick: () => set({ auto_review: false }) },
      ])));
    return v_flex().flex_1().min_h(0)
      .child(div().flex_1().min_h(0).relative()
        .child(v_flex().id("prc-settings-page").absolute().inset_0().overflow_y_scroll().child(content))
        .child(Scrollbar.vertical("prc-settings-page").absolute().inset_0()))
      .child(v_flex().flex_none().p(10).gap(6).border_t(1).border_color(t.border)
        .child(this.button(t, "set-edit", s.edit_config, () => h.openConfig()))
        .child(this.button(t, "set-back", s.back, (cx) => this.openSettings(cx))));
  }

  render(cx) {
    try {
      return this.draw(cx);
    } catch (e) {
      // Show what broke instead of a frozen panel; the next data change draws again.
      const t = theme();
      console.log(`${MOD}: render failed: ${e?.stack ?? e}`);
      return v_flex().id("prc-root").size_full().p(12).gap(8).bg(t.surface).rounded(12).text_size(12).text_color(t.ansi1)
        .child(div().font_semibold().child("PR Center: render error"))
        .child(div().text_color(t.foreground).child(String(e?.message ?? e)))
        .child(div().text_color(t.muted).child(String(e?.stack ?? "")))
        .child(div().id("prc-reset").px(10).py(5).rounded(7).border_1().border_color(t.border).text_color(t.foreground).cursor_pointer()
          .on_click((_e, cx) => { this.page = "list"; cx.notify(); }).child("Back to overview"));
    }
  }

  draw(_cx) {
    this.seenRev = this.hub.rev;
    this.seenStamp = this.statusStamp();
    this.s = sizes(this.hub.config.font_size_offset);
    const t = theme();
    const c = core.counts(this.hub.state);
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
      .on_mouse_down("left", () => this.handle.focus());
    if (this.collapsed) return root.child(this.rail(t, c));
    return root
      .child(this.header(t, c))
      .child(this.statusLine(t))
      .child(this.page === "detail" ? this.detail(t) : this.page === "settings" ? this.settingsPage(t) : this.list(t))
      .when(this.page !== "settings", (el) => el.child(div().flex_none().px(12).py(5).border_t(1).border_color(t.border).text_size(this.s.tiny).text_color(t.dim)
        .child(this.page === "detail" ? this.t.keys_detail : this.t.keys_list)));
  }
}
