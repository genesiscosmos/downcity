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
const folder_before = await readFile(new URL("../preview/folder_previous.svg", import.meta.url), "utf8");
const icon_sources = Object.fromEntries(await Promise.all(["folder", "search", "message", "file", "inbox", "workspace", "task", "skill", "messenger", "memory", "web", "mail", "settings", "more", "plus"].map(async (id) => [id, await readFile(new URL(`../src/definitions/${id}.ts`, import.meta.url), "utf8")])));
// Desktop utils现为SDK barrel再导出。预览只解析到同一SDK工具源文件，避免带入无关Markdown/KaTeX字体；不替换Button或icons实现。
// 单文件 IIFE 不发起 file:// 模块请求，普通浏览器双击即可运行，无需安全例外。
const bundle = await build({ entryPoints: [fileURLToPath(new URL("../preview/main.tsx", import.meta.url))], bundle: true, format: "iife", jsx: "automatic", write: false, alias: { "@/lib/utils": `${root}public/packages/ui/src/lib/utils.ts`, "@": `${root}private/apps/desktop/src/renderer` }, define: { "process.env.NODE_ENV": '"development"', __ICON_SOURCES__: JSON.stringify(icon_sources), __FOLDER_BEFORE__: JSON.stringify(folder_before) } });
const sources = ["private/apps/desktop/src/renderer/components/ui/button.tsx", "public/packages/ui/src/components/button.tsx", "public/packages/ui/src/components/item.tsx", "public/packages/icons/preview/main.tsx", "public/packages/icons/preview/navbar_showcase.tsx", "private/apps/desktop/src/renderer/components/ui/dropdown.tsx", "private/apps/desktop/src/renderer/components/ui/menu.tsx", "private/apps/desktop/src/renderer/components/ui/menu-styles.ts", "public/packages/icons/preview/line_plane_family.tsx", "public/packages/icons/preview/folder_review.tsx", "public/packages/icons/preview/static_pilot.tsx", "public/packages/icons/preview/study.tsx", "public/packages/icons/preview/core_showcase.tsx", "public/packages/icons/preview/design_showcase.tsx", "public/packages/icons/preview/anatomy.tsx", "public/packages/icons/preview/motion_controls.tsx"];
const candidates = [];
for (const source of sources) {
  const text = await readFile(`${root}${source}`, "utf8");
  for (const match of text.matchAll(/["'`]([^"'`\n]+)["'`]/g)) candidates.push(...match[1].split(/\s+/));
}
// 菜单Portal必须消费SDK真实组件样式，不能只编译颜色token。
const overlays_import = `@import "${root}public/packages/ui/src/overlays.css";\n`;
const compiled = await compile(overlays_import + `@import "${desktop_require.resolve("tailwindcss/index.css")}";\n@import "${root}private/apps/desktop/src/renderer/styles/tokens.css";\n@import "${root}private/apps/desktop/src/renderer/styles/theme/themes.css";`, { base: root, onDependency() {} });
const layout_css = await readFile(new URL("../preview/layout.css", import.meta.url), "utf8");
// 防止打包内容里的 HTML 结束标签提前截断内嵌资源。
const inline_css = (compiled.build(candidates) + layout_css).replace(/<\/style/gi, "<\\/style");
const inline_js = bundle.outputFiles[0].text.replace(/<\/script/gi, "<\\/script");
await writeFile(new URL("index.html", output), `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Downcity Icons 验收</title><style>${inline_css}</style></head><body><div id="root"></div><script>${inline_js}</script></body></html>`);
console.log("预览已生成：.preview/index.html（单文件，可直接双击打开）");
