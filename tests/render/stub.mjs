// Stand-ins for Herdr's "herdr", "gpui-kit" and "gpui-base" modules, so the panel's view can be
// built and its handlers run under Node (tests/render.test.mjs). An element answers every
// builder method with itself; what would break the real one is recorded in `problems`:
// an undefined child, a `when` branch that returns nothing, a handler that throws.

export const recorded = { handlers: [], problems: [] };
export const stubState = { home: "/tmp/prc-render", platform: "macos", width: 560 };

const problem = (what) => recorded.problems.push(what);

function element(kind) {
  let self;
  const label = { kind, id: null };
  self = new Proxy({}, {
    get(_t, prop) {
      if (prop === "then" || typeof prop === "symbol") return undefined;
      if (prop === "__label") return label;
      return (...args) => {
        if (prop === "id") label.id = args[0];
        if (prop === "child" && args[0] === undefined) problem(`undefined child in ${label.id ?? kind}`);
        if (prop === "children") {
          if (!args[0] || typeof args[0][Symbol.iterator] !== "function") problem(`children() without a list in ${label.id ?? kind}`);
          else for (const x of args[0]) if (x === undefined) problem(`undefined in children() of ${label.id ?? kind}`);
        }
        if (prop === "when") {
          const [cond, yes, no] = args;
          const f = cond ? yes : no;
          if (typeof f === "function") {
            const out = f(self);
            if (out === undefined) problem(`when() branch returned nothing in ${label.id ?? kind}`);
            return out ?? self;
          }
          return self;
        }
        // Style callbacks (hover, active, focus) run at once on a style stand-in.
        if (["hover", "active", "focus", "group_hover"].includes(prop)) {
          const f = args.find((a) => typeof a === "function");
          if (f) f(element("style"));
          return self;
        }
        if (prop.startsWith("on_")) {
          const f = args.find((a) => typeof a === "function");
          if (f) recorded.handlers.push({ name: prop, where: label.id ?? kind, args: args.filter((a) => typeof a !== "function"), f });
        }
        return self;
      };
    },
  });
  return self;
}

// ---- gpui-kit ----
export class View {}
export const div = () => element("div");
export const svg = () => element("svg");
export const image = () => element("image");

// ---- gpui-base ----
export const v_flex = () => element("v_flex");
export const h_flex = () => element("h_flex");
export const TextView = { markdown: (id) => element(`markdown ${id}`), html: (id) => element(`html ${id}`) };
export const Scrollbar = { vertical: (id) => element(`scrollbar ${id}`), horizontal: (id) => element(`scrollbar ${id}`) };
export const ScrollHandle = {
  new: () => ({ scroll_to_item() {}, offset: () => ({ x: 0, y: 0 }), content_size: () => ({ width: 0, height: 0 }), viewport_size: () => ({ width: 0, height: 0 }) }),
};
// A text field's state: its value kept; every other method (focus, auto grow, …) does nothing.
const textState = (o = {}) => {
  let v = o.value ?? "";
  const known = { value: () => v, set_value: (x) => { v = String(x); }, is_focused: () => false };
  return new Proxy(known, { get: (t, p) => (p in t ? t[p] : typeof p === "symbol" || p === "then" ? undefined : () => undefined) });
};
export const InputState = { new: textState };
export const TextareaState = { new: textState };
export const Input = { new: () => element("input") };
export const Textarea = { new: () => element("textarea") };

// ---- herdr ----
const ok = (stdout = "") => ({ code: 0, stdout, stderr: "" });
const nope = () => ({ code: 1, stdout: "", stderr: "stub" });
const color = "#808080";
export const theme = () => new Proxy({}, { get: (_t, p) => (typeof p === "symbol" ? undefined : color) });
export const settings = () => ({ ui_font_size: 13, zoom: 1, font_family: "Menlo" });
export const layout = () => ({ type: "block", id: "prc-block", content: { mod: "pr-center" } });
export const props = () => ({});
export const spaces = () => [{ id: "local", machine: null }];
export const window = () => ({ visible: true, platform: stubState.platform });
export const checking = () => true;
export const run = () => null;
export const nextCommand = () => new Promise(() => {});
export const watchFolder = () => new Promise(() => {});
export const exec = async () => nope();
export const hc = async () => nope();
export const knownAgents = async () => [];
export const readTextFile = async () => { throw new Error("no such file"); };
export const writeTextFile = async () => ok();
export const appHome = () => stubState.home;
export const home = () => stubState.home;
export const notify = () => "";
export const setBadge = () => null;
