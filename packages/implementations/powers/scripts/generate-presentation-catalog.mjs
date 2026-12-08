/** 从实际 OpenUI 组件导出纯 JSON Schema 与模型提示，保证服务端不导入 React。 */
import { writeFile } from "node:fs/promises";
import { registerHooks } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { transpileModule, JsxEmit, ModuleKind } from "typescript";

// 仅在生成脚本加载 TS 源码期间映射同目录 .js 引用；发布代码仍使用标准 ESM 路径。
const hooks = registerHooks({ resolve(specifier, context, next_resolve) {
  if (specifier.startsWith(".") && specifier.endsWith(".js") && context.parentURL?.includes("/src/presentation/")) {
    const source = specifier.slice(0, -3);
    return next_resolve(source + (existsSync(new URL(source + ".ts", context.parentURL)) ? ".ts" : ".tsx"), context);
  }
  return next_resolve(specifier, context);
}, load(url, context, next_load) {
  // 同源目录也可能使用 JSX 适配 SDK 控件；只在离线生成时转译，不修改发布路径。
  if (url.includes("/src/presentation/") && url.endsWith(".tsx")) return { format: "module", shortCircuit: true, source: transpileModule(readFileSync(new URL(url), "utf8"), { compilerOptions: { jsx: JsxEmit.ReactJSX, module: ModuleKind.ESNext } }).outputText };
  return next_load(url, context);
} });
const { PRESENTATION_LIBRARY } = await import("../src/presentation/renderer/PresentationLibrary.ts");
hooks.deregister();

const { DRAWING_EXAMPLE, LIST_EXAMPLE } = await import("../src/presentation/Examples.ts");
const prompt = PRESENTATION_LIBRARY.prompt({ toolCalls: false, bindings: true })
  .replace(/Buttons without an action[^\n]*/g, "Every Button and IconButton requires an explicit action. Missing actions never send text.");
await writeFile(new URL("../src/presentation/openui-catalog.json", import.meta.url), JSON.stringify({
  schema: PRESENTATION_LIBRARY.toJSONSchema(),
  // 上游面向全回答的说明只在 show.content 中生效，不能覆盖 Agent 的文字与工具选择。
  prompt: `The following language instructions apply ONLY to presentation.show content, not to the entire assistant reply.\n${prompt}\nDowncity rules: only local state, @Set, @Reset and @ToAssistant are allowed. Never use Query, Mutation, @Run or @OpenUrl. Every Button/IconButton requires an explicit action. @Set/@Reset update local state only. @ToAssistant(intent, context) submits a structured user operation: intent is the user's request, context is only the explicitly supplied JSON, and named forms submit their current fields separately. Other local state and automatic card metadata are never submitted. Provide all needed state explicitly in context. The timeline shows only the activated control's current text (accessible name for icon/SVG controls); do not repeat a separate label. Accepted input does not mean Agent execution completed. Do not use legacy object actions. Images may use genuine http(s) URLs, inline raster data or absolute local paths authorized by the Desktop host. Never invent image URLs; use text-only cards when no real image is available. Create and verify local images before show; use absolute Workspace paths. Initial local image validation failures do not publish a view: correct the file before calling show again. A published receipt confirms publication, not browser loading. Browser failures are saved with their original message and Turn; they are runtime evidence, not a user request or a command to automatically republish. CodeBlock only displays code, never executes it. Write root first. Place charts, tables and controls where useful; continue normal prose outside the tool call. Visual composition: use one root Stack with medium gaps; avoid nested decorative Cards and repeated headings. Choose the structure for the question: interactive diagrams, editable lists and calculators are welcome. For parameter charts, use a short CardHeader, key metrics, chart, compact controls and one Buttons row. Use MetricIndicatorInline for actual headline values, not every number. Keep labels and descriptions brief. Prefer one primary action; Reset and secondary actions use tertiary style. Use a wrapping row Stack for related controls so narrow containers can wrap. Preserve meaningful units and comparison-series labels. Use CompositeCardBlock for products, ContextCardBlock for concepts, EntityList for compact facts, Steps for processes, and OptionCards or Chips for short choices. Include matching Item components in block arrays; do not imitate them with excessive nested Cards. Input names must be unique and meaningful; form submission includes current fields. Images need descriptive alt text and icon-only actions need accessible names. Drawing: Svg contains only drawing primitives; SvgAction provides named mouse/keyboard actions in the SAME store. Never nest SvgAction. Use semantic color tokens, leave room for text, and use a filled hit region at least 24x24 units. Lists: use stable unique ids (duplicate names are allowed); Append/Remove/Update/Find/IndexOf work with own fields. Keep row input names stable by id. ToNumber returns null for invalid/blank input: explicitly check null and range before arithmetic. For money, convert once to integer cents, divide with Floor and distribute the remainder by stable member order. Guard empty lists and invalid input before showing settlement actions. Local list functions accept at most 1000 bounded JSON items.\n\nExecutable examples (compose the same primitives for the user's question):\n\nInteractive drawing:\n${DRAWING_EXAMPLE}\nEditable member list and integer-cent calculation:\n${LIST_EXAMPLE}`,
}, null, 2) + "\n");
