/** 构建独立验收页；图标走真实 exports，复用现有控件和主题，不重启 Desktop。 */
import { build } from "esbuild";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL("../../../../", import.meta.url));
const desktop_require = createRequire(`${root}private/apps/desktop/package.json`);
const tailwind_require = createRequire(desktop_require.resolve("@tailwindcss/vite"));
const { compile } = tailwind_require("@tailwindcss/node");
const output = new URL("../.preview/", import.meta.url);
await mkdir(output, { recursive: true });
// 源码检查器读取与发布定义同源的文件；不手写第二份示例。
const icon_sources = Object.fromEntries(await Promise.all(["folder", "file", "inbox"].map(async (id) => [id, await readFile(new URL(`../src/definitions/${id}.ts`, import.meta.url), "utf8")])));
// 单文件 IIFE 不发起 file:// 模块请求，普通浏览器双击即可运行，无需安全例外。
const bundle = await build({ entryPoints: [fileURLToPath(new URL("../preview/main.tsx", import.meta.url))], bundle: true, format: "iife", jsx: "automatic", write: false, alias: { "@": `${root}private/apps/desktop/src/renderer` }, define: { "process.env.NODE_ENV": '"development"', __ICON_SOURCES__: JSON.stringify(icon_sources) } });
const sources = ["private/apps/desktop/src/renderer/components/ui/button.tsx", "public/packages/ui/src/components/button.tsx", "public/packages/ui/src/components/item.tsx", "public/packages/icons/preview/main.tsx", "public/packages/icons/preview/design_showcase.tsx", "public/packages/icons/preview/anatomy.tsx", "public/packages/icons/preview/motion_controls.tsx"];
const candidates = [];
for (const source of sources) {
  const text = await readFile(`${root}${source}`, "utf8");
  for (const match of text.matchAll(/["'`]([^"'`\n]+)["'`]/g)) candidates.push(...match[1].split(/\s+/));
}
const compiled = await compile(`@import "${desktop_require.resolve("tailwindcss/index.css")}";\n@import "${root}private/apps/desktop/src/renderer/styles/tokens.css";\n@import "${root}private/apps/desktop/src/renderer/styles/theme/themes.css";`, { base: root, onDependency() {} });
const layout_css = await readFile(new URL("../preview/layout.css", import.meta.url), "utf8");
// 防止打包内容里的 HTML 结束标签提前截断内嵌资源。
const inline_css = (compiled.build(candidates) + layout_css).replace(/<\/style/gi, "<\\/style");
const inline_js = bundle.outputFiles[0].text.replace(/<\/script/gi, "<\\/script");
await writeFile(new URL("index.html", output), `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Downcity Icons 验收</title><style>${inline_css}</style></head><body><div id="root"></div><script>${inline_js}</script></body></html>`);
console.log("预览已生成：.preview/index.html（单文件，可直接双击打开）");
