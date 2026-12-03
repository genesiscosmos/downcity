/**
 * 构建 Icons 独立验收页：图标使用真实 package exports，控件与主题来自公开 UI 源码。
 * Tailwind 通过本包声明的开发依赖编译；资源内嵌为单文件，可直接用浏览器打开。
 */
import { build } from "esbuild";
import { compile } from "@tailwindcss/node";
import { readFile as read_file, writeFile as write_file, mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath as file_url_to_path } from "node:url";

const package_root = file_url_to_path(new URL("../", import.meta.url));
const preview_root = file_url_to_path(new URL("../preview/", import.meta.url));
const ui_source_root = file_url_to_path(new URL("../../ui/src/", import.meta.url));
const output = new URL("../.preview/", import.meta.url);
await mkdir(output, { recursive: true });
// 源码检查器读取与发布定义同源的文件；不手写第二份示例。
const folder_before = await read_file(new URL("../preview/folder_previous.svg", import.meta.url), "utf8");
const icon_sources = Object.fromEntries(await Promise.all(["folder", "search", "message", "file", "inbox", "workspace", "task", "skill", "messenger", "memory", "web", "mail", "settings", "more", "plus"].map(async (id) => [id, await read_file(new URL(`../src/definitions/${id}.ts`, import.meta.url), "utf8")])));
// 单文件 IIFE 不发起 file:// 模块请求，普通浏览器双击即可运行。
const bundle = await build({
  absWorkingDir: package_root,
  entryPoints: ["preview/main.tsx"],
  bundle: true,
  // 编辑器从真实发布入口加载；仅 UI peer 定位到公开源码，避免依赖私有应用。
  alias: {"@downcity/ui": resolve(preview_root, "editor_ui.ts")},
  // 发布构建不包含 Tailwind 的源码文本，显式扫描编辑器源码生成所需布局类。

  format: "iife",
  jsx: "automatic",
  write: false,
  metafile: true,
  define: {
    "process.env.NODE_ENV": '"development"',
    __ICON_SOURCES__: JSON.stringify(icon_sources),
    __FOLDER_BEFORE__: JSON.stringify(folder_before),
  },
});

// 从实际打包的预览与 UI 源文件收集类名，新增公共控件也会自动参与 Tailwind 编译。
const candidates = [];
for (const source of Object.keys(bundle.metafile.inputs)) {
  const source_path = resolve(package_root, source);
  if (!source_path.startsWith(preview_root) && !source_path.startsWith(ui_source_root)) continue;
  const text = await read_file(source_path, "utf8");
  for (const match of text.matchAll(/["'`]([^"'`\n]+)["'`]/g)) candidates.push(...match[1].split(/\s+/));
}

for (const name of ["editor.tsx", "pin_select.tsx", "scene.tsx"]) {
  const text = await read_file(new URL(`../src/react/editor/${name}`, import.meta.url), "utf8");
  for (const match of text.matchAll(/["'`]([^"'`\n]+)["'`]/g)) candidates.push(...match[1].split(/\s+/));
}

// 公共 UI 入口包含主题 token、Button/Item 与菜单 Portal 所需的组件样式。
const compiled = await compile('@import "tailwindcss";\n@import "../ui/src/components.css";', {
  base: package_root,
  onDependency() {},
});
const layout_css = await read_file(new URL("../preview/layout.css", import.meta.url), "utf8");
// 防止打包内容里的 HTML 结束标签提前截断内嵌资源。
const inline_css = (compiled.build(candidates) + layout_css).replace(/<\/style/gi, "<\\/style");
const inline_js = bundle.outputFiles[0].text.replace(/<\/script/gi, "<\\/script");
await write_file(new URL("index.html", output), `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Downcity Icons 验收</title><style>${inline_css}</style></head><body><div id="root"></div><script>${inline_js}</script></body></html>`);
console.log("预览已生成：.preview/index.html（单文件，可直接双击打开）");
