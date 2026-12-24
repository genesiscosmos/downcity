/**
 * 内建 block 独立子路径入口回归测试。
 *
 * 关键点（中文）
 * - 每个子路径必须通过 package exports 独立解析并暴露对应 block class。
 * - 子路径入口不能回流根入口或已删除的内建集合工厂。
 */

import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";

const block_entries = [
  ["notification", "NotificationBlock"],
  ["messenger", "MessengerBlock"],
  ["memory", "MemoryBlock"],
  ["skills", "SkillsBlock"],
  ["mcp", "McpBlock"],
  ["task", "TaskBlock"],
  ["web", "WebBlock"],
  ["github", "GitHubBlock"],
  ["email", "EmailBlock"],
];

test("所有内建 block 子路径均可独立导入", async () => {
  for (const [block_name, class_name] of block_entries) {
    const block_module = await import(`@downcity/blocks/${block_name}`);
    assert.equal(
      typeof block_module[class_name],
      "function",
      `${block_name} 应导出 ${class_name}`,
    );
  }
});

test("Skills 和 MCP 分别公开并独立注册，不再提供合并入口", async () => {
  const root = await import("@downcity/blocks");
  const registrations = root.create_builtin_block_registrations({ platform_root_path: "/tmp/downcity-subpaths" });
  for (const [id, class_name] of [["skills", "SkillsBlock"], ["mcp", "McpBlock"]]) {
    const entry = await import(`@downcity/blocks/${id}`);
    assert.deepEqual(Object.keys(entry), [class_name]);
    assert.equal(root[class_name], entry[class_name]);
    const matches = registrations.filter(({ block }) => block.name === id);
    assert.equal(matches.length, 1);
    assert.ok(matches[0].block instanceof entry[class_name]);
  }
  assert.equal("SkillBlock" in root, false);
  assert.equal(registrations.some(({ block }) => block.name === "skill"), false);
  await assert.rejects(() => import("@downcity/blocks/skill"), { code: "ERR_PACKAGE_PATH_NOT_EXPORTED" });
});

test("内建 block 子路径不加载根入口或集合工厂", async () => {
  for (const [block_name] of block_entries) {
    const entry_source = await fs.readFile(
      new URL(`../bin/${block_name}.js`, import.meta.url),
      "utf8",
    );
    assert.doesNotMatch(entry_source, /BuiltinBlocks|from ["']\.\/index\.js/);
  }
});

test("根入口不再导出默认内建集合工厂", async () => {
  const block_module = await import("@downcity/blocks");
  assert.equal("createBuiltinBlocks" in block_module, false);
  assert.equal("BUILTIN_BLOCK_CLASSES" in block_module, false);
});

test("已删除的 Contact 与 Workboard Block 不再公开", async () => {
  const block_module = await import("@downcity/blocks");
  assert.equal("ContactBlock" in block_module, false);
  assert.equal("WorkboardBlock" in block_module, false);
  await assert.rejects(() => import("@downcity/blocks/contact"), /Package subpath/u);
  await assert.rejects(() => import("@downcity/blocks/workboard"), /Package subpath/u);
  assert.deepEqual(
    block_module.create_builtin_block_registrations({ platform_root_path: "/tmp/downcity-subpaths" })
      .map((registration) => registration.block.name)
      .filter((block_id) => ["contact", "workboard"].includes(block_id)),
    [],
  );
});

test("内建 Block 注册使用随 package 发布的独立 README 资产", async () => {
  const block_module = await import("@downcity/blocks");
  const registrations = block_module.create_builtin_block_registrations({
    platform_root_path: "/tmp/downcity-subpaths",
  });
  for (const registration of registrations) {
    assert.equal(
      path.basename(registration.readme),
      `${registration.block.name}.readme.md`,
    );
    assert.match(await fs.readFile(registration.readme, "utf8"), /^# /u);
  }
});

test("Renderer 子路径统一导出 React Surface registry", async () => {
  const block_react = await import("@downcity/city/block/react");
  const renderers = await import("@downcity/blocks/renderers");
  assert.equal(typeof block_react.define_block_renderer, "function");
  assert.deepEqual(Object.keys(renderers.BUILTIN_BLOCK_RENDERERS).sort(), [
    "email",
    "mcp",
    "memory",
    "messenger",
    "notification",
    "skills",
    "task",
    "ui",
    "web",
  ]);
  for (const renderer of Object.values(renderers.BUILTIN_BLOCK_RENDERERS)) {
    assert.equal(typeof renderer, "object");
    assert.equal(
      typeof renderer.page === "function"
        || typeof renderer.config === "function"
        || typeof renderer.view === "function"
        || typeof renderer.activity?.describe === "function",
      true,
    );
  }
});

test("内建 Block 子路径不再公开宿主通用配置 Schema", async () => {
  const schema_exports = [
    ["messenger", "MESSENGER_BLOCK_CONFIG_JSON_SCHEMA"],
    ["web", "WEB_BLOCK_CONFIG_JSON_SCHEMA"],
  ];
  for (const [block_name, export_name] of schema_exports) {
    const block_module = await import(`@downcity/blocks/${block_name}`);
    assert.equal(export_name in block_module, false, `${block_name} 不应导出 ${export_name}`);
  }
});

test("memory 子路径导出 Provider 与 Storage Adapter", async () => {
  const memory_module = await import("@downcity/blocks/memory");
  assert.equal(typeof memory_module.MemoryBlock, "function");
  assert.equal(typeof memory_module.BuiltinMemoryProvider, "function");
  assert.equal(typeof memory_module.FileMemoryStorageAdapter, "function");
  assert.equal(typeof memory_module.get_default_file_memory_root_path, "function");
});

/** 验证真实工具响应，而非只检查声明了校验器。 */
test("内建动作的按需索引与 Prompt 输入契约一致", async () => {
  const { create_builtin_block_registrations } = await import("../bin/index.js");
  const { compile_block_tool } = await import("../../../city/bin/block/core/BlockCompiler.js");
  const { export_prompt_block } = await import("../../../city/bin/block/PromptBlock.js");
  const registrations = create_builtin_block_registrations({ platform_root_path: process.cwd() });
  for (const name of ["github", "email", "messenger", "web"]) {
    const { block } = registrations.find(entry => entry.block.name === name);
    const tool = compile_block_tool({ block, use: fn => fn() }, {});
    const { output } = await tool.execute({}, { interactions: { redact_secret_values: value => value } });
    const prompt = export_prompt_block(block, {}, () => { throw new Error("index only"); });
    assert.equal(output.data.actions.length, Object.keys(block.actions).length);
    if (name === "email") {
      const [received] = output.data.events;
      assert.equal(received.name, "received");
      assert.deepEqual(received.input.required, ["account_id"]);
      assert.deepEqual(Object.keys(received).sort(), ["description", "input", "name"]);
      const approval = action => output.data.actions.find(item => item.action === action).approval;
      assert.equal(approval("send"), true);
      assert.equal(approval("reply"), true);
      assert.equal(approval("mark_read"), false);
    }
    if (name === "github") assert.match(output.data.actions[0].returns, /incomplete.*failed.*gap/);
    for (const { action, input_schema } of output.data.actions) {
      assert.ok(input_schema?.properties, `${name}.${action}`);
      assert.deepEqual(input_schema, prompt.actions[action].input_schema);
      if (name === "github") {
        assert.deepEqual(input_schema.required, ["repo"]);
        assert.equal(input_schema.properties.include_ci.type, "boolean");
        assert.equal(input_schema.additionalProperties, false);
      }
    }
  }
});
