/** 逐图标 ESM 入口与独立声明；共享运行时代码分块，不打包 React。 */
import { defineConfig } from "tsup";
export default defineConfig({
  entry: ["src/index.ts", "src/registry.ts", "src/definitions/*.ts", "src/react/index.ts", "src/react/icons/*.tsx", "src/avatar/index.ts", "src/gallery/index.ts", "src/editor/index.ts", "src/react/editor/index.ts"],
  format: ["esm"], target: "es2022", dts: true, splitting: true, clean: true,
  external: ["react", "react/jsx-runtime", "@downcity/ui"],

});
