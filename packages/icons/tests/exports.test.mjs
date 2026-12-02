/** 从编译后的公开 exports 验证 SSR、静态安全与 tree-shaking。 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createElement } from "react";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import { build } from "esbuild";
import { get_static_svg, evaluate_icon, resolve_paint } from "@downcity/icons";
import { icon_definitions, resolve_icon } from "@downcity/icons/registry";
import * as icons from "@downcity/icons/react";
import { FolderIcon } from "@downcity/icons/react/folder";

const component_names = { settings: "SettingsIcon", skill: "SkillIcon", messenger: "MessengerIcon", memory: "MemoryIcon", web: "WebIcon", more: "MoreIcon", plus: "PlusIcon", workspace: "WorkspaceIcon", session: "SessionIcon", task: "TaskIcon", mail: "MailIcon", folder: "FolderIcon", file: "FileIcon", inbox: "InboxIcon", message: "MessageIcon", "task-check": "TaskCheckIcon", terminal: "TerminalIcon", search: "SearchIcon", copy: "CopyIcon", check: "CheckIcon", "chevron-down": "ChevronDownIcon", close: "CloseIcon", loader: "LoaderIcon" };

test("白名单定义、独立模块、React与全部静态资源完整对应", async () => {
  assert.equal(icon_definitions.length, Object.keys(component_names).length);
  assert.equal(new Set(icon_definitions.map((definition) => definition.id)).size, icon_definitions.length);
  for (const definition of icon_definitions) {
    const module = await import(`@downcity/icons/definitions/${definition.id}`);
    assert.equal(module[definition.id.replaceAll("-", "_") + "_definition"].id, definition.id);
    const svg = get_static_svg(definition, { id_prefix: `dc-static-${definition.id}` });
    assert.equal(svg, await readFile(new URL(`../dist/static/${definition.id}.svg`, import.meta.url), "utf8"));
    if (definition.layered) assert.equal(get_static_svg(definition, { variant: "layered", id_prefix: `dc-static-${definition.id}-layered` }), await readFile(new URL(`../dist/static/${definition.id}-layered.svg`, import.meta.url), "utf8"));
  }
  assert.equal(resolve_icon("../../secret"), resolve_icon("message"));
});

test("SSR 无浏览器也输出与静态相同的 path", () => {
  for (const definition of icon_definitions) {
    const Component = icons[component_names[definition.id]];
    for (const variant of definition.layered ? ["outline", "layered"] : ["outline"]) {
      const react_svg = renderToStaticMarkup(createElement(Component, { variant }));
      const static_svg = get_static_svg(definition, { variant });
      const paths = (svg) => [...svg.matchAll(/ d="([^"]+)"/g)].map((match) => match[1]);
      assert.deepEqual(paths(react_svg), paths(static_svg));
      assert.match(react_svg, /aria-hidden="true"/);
    }
  }
  assert.equal(renderToString(createElement(FolderIcon, { motion: "auto", state: "open" })), renderToString(createElement(FolderIcon, { motion: "off", state: "open" })));
});

test("title 逃逸、装饰语义、尺寸与非法定义边界", () => {
  const definition = resolve_icon("folder");
  assert.match(get_static_svg(definition, { title: '<script>"&' }), /&lt;script&gt;&quot;&amp;/);
  const markup = renderToStaticMarkup(createElement(FolderIcon, { title: "项目", className: "size-4" }));
  assert.match(markup, /role="img"/);
  assert.doesNotMatch(markup, /aria-hidden/);
  for (const size of [NaN, Infinity, 0, 4097]) assert.throws(() => get_static_svg(definition, { size }));
  assert.throws(() => get_static_svg(resolve_icon("close"), { variant: "untrusted" }));
  assert.throws(() => get_static_svg(resolve_icon("file"), { state: "open" }));
  assert.throws(() => get_static_svg({ ...definition, draw: () => [{ key: "bad", tag: "path", d: '<script/>' }] }));
});

test("层叠的视觉部件和材质同源，非法颜色与线重不能注入", () => {
  for (const id of ["folder", "file", "inbox"]) {
    const definition = resolve_icon(id);
    for (const progress of [0, 0.25, 0.5, 0.75, 1]) {
      const nodes = evaluate_icon(definition, progress, "layered");
      for (const part of id === "folder" ? ["back", "front"] : ["content", "front"]) assert(nodes.some((node) => node.part === part));
      assert(nodes.some((node) => node.fill === "front"));
      assert(nodes.every((node) => node.opacity === undefined || node.opacity === 1));
      // 线面母版只有不透明色面，不以透明叠线模拟结构。
      assert(nodes.filter((node) => node.fill || node.surface).every((node) => node.opacity === undefined || node.opacity === 1));
    }
    const svg = get_static_svg(definition, { variant: "layered" });
    const react_svg = renderToStaticMarkup(createElement(icons[component_names[id]], { variant: "layered" }));
    const paint_attributes = (text) => [...text.matchAll(/ (?:fill|stroke|stroke-width)="([^"]+)"/g)].map((match) => match[0].replace(/url\(#[^)]+\)/g, "url(#instance-resource)"));
    assert.deepEqual(paint_attributes(svg), paint_attributes(react_svg));
    assert.match(svg, /color-mix/);
    for (const time of [.5, 1]) {
      if (definition.motion_enabled === false) assert.deepEqual(evaluate_icon(definition, 0, "layered"), evaluate_icon(definition, time, "layered"));
      else assert.notDeepEqual(evaluate_icon(definition, 0, "layered"), evaluate_icon(definition, time, "layered"));
    }
  }
  assert.throws(() => resolve_paint("url(https://example.com)"));
  for (const node of [{ fill: "red" }, { stroke: "url(x)" }, { stroke_width: -1 }, { part: "untrusted" }]) {
    assert.throws(() => evaluate_icon({ ...resolve_icon("folder"), draw: () => [{ key: "bad", tag: "path", d: "M0 0", ...node }] }));
  }
});

test("逐图标及 barrel 具名导入均不带其他图形或 registry", async () => {
  for (const entry of ["@downcity/icons/react/folder", "@downcity/icons/react"]) {
    const result = await build({ stdin: { contents: `export { FolderIcon } from '${entry}';`, resolveDir: process.cwd() }, bundle: true, write: false, format: "esm", minify: true, charset: "utf8", external: ["react", "react/jsx-runtime"], logLevel: "silent" });
    const text = result.outputFiles[0].text;
    assert.doesNotMatch(text, /收件箱|进行中|task-check|resolve_icon|icon_definitions/);
    assert.match(text, /文件夹/);
  }
  const result = await build({ stdin: { contents: "export { get_static_svg } from '@downcity/icons';", resolveDir: process.cwd() }, bundle: true, write: false, format: "esm" });
  assert.doesNotMatch(result.outputFiles[0].text, /from "react|requestAnimationFrame|文件夹/);
});
