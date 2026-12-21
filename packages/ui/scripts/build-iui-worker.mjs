/** Build a standalone local worker. Embed QuickJS WASM to avoid runtime network or blob loaders. */
import { build } from "esbuild";

await build({
  entryPoints: ["src/iui/worker.ts"],
  outfile: "dist/iui/iui-worker.js",
  bundle: true,
  minify: true,
  platform: "browser",
  format: "esm",
  target: "es2022",
  // Emscripten also ships a fallback URL. Inline WASM above makes that path unnecessary.
  define: { "import.meta.url": "self.location.href" },
  loader: { ".wasm": "binary", ".guest": "text" },
});
