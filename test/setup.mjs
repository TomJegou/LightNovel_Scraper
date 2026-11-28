// Lets `node --test` run the TypeScript sources directly (Node strips the
// types natively): resolves the "@/…" alias, extensionless relative
// imports, "next/server", and stubs "server-only".
import { registerHooks } from "node:module";

const root = new URL("../", import.meta.url);
const hasExt = /\.[cm]?[jt]sx?$|\.json$/;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "server-only") {
      return { url: "data:text/javascript,export{}", shortCircuit: true };
    }
    if (specifier === "next/server") return nextResolve("next/server.js", context);
    let spec = specifier;
    if (spec.startsWith("@/")) spec = new URL(`src/${spec.slice(2)}`, root).href;
    if ((spec.startsWith(".") || spec.startsWith("file:")) && !hasExt.test(spec)) {
      for (const ext of [".ts", ".tsx", "/index.ts", ".js"]) {
        try {
          return nextResolve(spec + ext, context);
        } catch {
          // try the next extension
        }
      }
    }
    return nextResolve(spec, context);
  },
});
