/** Keep the SDK root independent of IUI and share its components without bundling them twice. */
import { defineConfig } from "tsup";

export default defineConfig([
  {
    entry: { index: "src/index.ts", composer: "src/composer.ts", "iui/compiler": "src/iui/compiler.ts" },
    format: ["esm", "cjs"],
    dts: true,
  },
  {
    entry: { "iui/index": "src/iui/index.ts" },
    format: ["esm"],
    external: ["@downcity/ui"],
    dts: true,
  },
]);
