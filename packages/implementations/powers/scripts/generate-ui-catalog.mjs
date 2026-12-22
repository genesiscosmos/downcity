/** 从历史 OpenUI 组件导出只读 JSON Schema，保证服务端不导入 React。 */
import { writeFile } from "node:fs/promises";
import { registerHooks } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { transpileModule, JsxEmit, ModuleKind } from "typescript";

// 仅在生成脚本加载 TS 源码期间映射同目录 .js 引用；发布代码仍使用标准 ESM 路径。
const hooks = registerHooks({ resolve(specifier, context, next_resolve) {
  if (specifier.startsWith(".") && specifier.endsWith(".js") && context.parentURL?.includes("/src/ui/")) {
    const source = specifier.slice(0, -3);
    return next_resolve(source + (existsSync(new URL(source + ".ts", context.parentURL)) ? ".ts" : ".tsx"), context);
  }
  return next_resolve(specifier, context);
}, load(url, context, next_load) {
  // 同源目录也可能使用 JSX 适配 SDK 控件；只在离线生成时转译，不修改发布路径。
  if (url.includes("/src/ui/") && url.endsWith(".tsx")) return { format: "module", shortCircuit: true, source: transpileModule(readFileSync(new URL(url), "utf8"), { compilerOptions: { jsx: JsxEmit.ReactJSX, module: ModuleKind.ESNext } }).outputText };
  return next_load(url, context);
} });
const { UI_LIBRARY } = await import("../src/ui/renderer/UILibrary.ts");
hooks.deregister();

await writeFile(new URL("../src/ui/openui-catalog.json", import.meta.url), JSON.stringify({
  schema: UI_LIBRARY.toJSONSchema(),
}, null, 2) + "\n");
