// Points the panel's imports of Herdr's modules at the stand-ins in stub.mjs. Import this before
// the mod: `import "./render/hooks.mjs"`.
import { registerHooks } from "node:module";

const stub = new URL("./stub.mjs", import.meta.url).href;
const HOST_MODULES = new Set(["herdr", "gpui-kit", "gpui-base"]);

registerHooks({
  resolve(specifier, context, next) {
    if (HOST_MODULES.has(specifier)) return { url: stub, shortCircuit: true, format: "module" };
    return next(specifier, context);
  },
});
