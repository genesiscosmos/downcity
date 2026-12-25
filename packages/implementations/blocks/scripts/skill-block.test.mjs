/** 共享技能按需发现、项目隔离、MCP 独立授权。 */
import { run_action } from "./run-action.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { SkillsBlock } from "@downcity/blocks/skills";

/** 在指定根目录下创建一个最小可发现 Skill。 */
function write_skill(root, id, name, description) {
  const directory = path.join(root, id);
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(
    path.join(directory, "SKILL.md"),
    `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n`,
  );
  return directory;
}

/**
 * 创建一个包含 City 共享技能目录与 Workspace 的临时环境。
 *
 * 目录形状与真实布局一致：`base` 即 Downcity 数据根，
 * City 共享技能目录是 `<base>/skills`。
 */
const original_home = process.env.HOME;
test.after(() => { if (original_home === undefined) delete process.env.HOME; else process.env.HOME = original_home; });
function create_fixture() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "downcity-skill-"));
  const city_skill_dir = path.join(base, "blocks", "skills", "skills");
  write_skill(path.join(base, "skills"), "legacy", "Legacy", "not loaded");
  const workspace_path = path.join(base, "workspace");
  const home_path = path.join(base, "home");

  write_skill(path.join(base, "agents", "agent-a", "skills"), "private", "Private", "not shared");
  write_skill(city_skill_dir, "own", "Own Skill", "agent only");
  write_skill(path.join(workspace_path, ".agents", "skills"), "proj", "Project Skill", "project only");
  write_skill(path.join(home_path, ".agents", "skills"), "home-skill", "Home Skill", "home only");

  process.env.HOME = home_path;
  test.after(() => fs.rmSync(base, { recursive: true, force: true }));
  return { base, city_skill_dir, workspace_path, home_path };
}

/** 创建 Skill 测试所需的公开 BlockContext。 */
function create_skill_context(workspace_path, data_root_path, agent_id = "agent-a") {
  return {
    city: { blocks: {} },
    agent: { id: agent_id, name: agent_id, description: "", instructions: [], sessions: {} },
    workspace: { id: "test-workspace", path: workspace_path, files: {}, env: {} },
    data_root_path,
    storage: { path: data_root_path, files: {} },
    logger: { log: async () => {}, debug() {}, info() {}, warn() {}, error() {} },
    abort_signal: new AbortController().signal,
  };
}

/** 启动一个已绑定数据根的 SkillsBlock。 */
async function start_block(data_root_path) {
  const block = new SkillsBlock();
  await block.initialize({
    abort_signal: new AbortController().signal,
    block: { id: "skills", action() {}, config_action() {} },
    config: { get: () => ({}), set: async () => {} },
    storage: { path: data_root_path, files: {} },
    data_root_path,
    logger: { log: async () => {}, debug() {}, info() {}, warn() {}, error() {} },
    notifications: { publish: async () => {} },
    system: {
      async list_agents() { return []; },
      async list_workspaces() { return []; },
    },
  });
  return block;
}

test("SkillsBlock only exposes progressive discovery and lookup", async () => {
  const fixture = create_fixture();
  const block = await start_block(fixture.base);
  assert.deepEqual(Object.keys(block.actions).sort(), ["list", "lookup"]);
});

test("默认共享三种来源，另一个项目和旧私有技能不可见", async () => {
  const f = create_fixture();
  const block = await start_block(f.base);
  for (const id of ["agent-a", "agent-b"]) {
    const context = create_skill_context(f.workspace_path, f.base, id);
    const result = await run_action(block, "list", { context, input: {} });
    assert.equal(result.data.scope, "all");
    assert.deepEqual(result.data.skills.map(skill => skill.id).sort(), ["home-skill", "own", "proj"]);
    const search = await run_action(block, "list", { context, input: { query: "project only" } });
    assert.deepEqual(search.data.skills.map(skill => skill.id), ["proj"]);
  }
  const context = create_skill_context(path.join(f.base, "other"), f.base);
  assert.equal((await run_action(block, "lookup", { context, input: { name: "proj" } })).success, false);
});

test("list 的 project / home / all 返回对应来源", async () => {
  const fixture = create_fixture();
  const block = await start_block(fixture.base);
  const context = create_skill_context(fixture.workspace_path, fixture.base);
  const previous_home = process.env.HOME;
  process.env.HOME = fixture.home_path;
  try {
    const project = await run_action(block, "list", { context, input: { scope: "project" } });
    assert.deepEqual(project.data.skills.map((skill) => skill.id), ["proj"]);

    const home = await run_action(block, "list", { context, input: { scope: "home" } });
    assert.deepEqual(home.data.skills.map((skill) => skill.id), ["home-skill"]);

    const all = await run_action(block, "list", { context, input: { scope: "all" } });
    assert.deepEqual(
      all.data.skills.map((skill) => skill.id).sort(),
      ["home-skill", "own", "proj"],
    );
  } finally {
    if (previous_home === undefined) delete process.env.HOME;
    else process.env.HOME = previous_home;
  }
});

test("lookup 通过标准 messages 注入 skill 正文", async () => {
  const fixture = create_fixture();
  const block = await start_block(fixture.base);

  const result = await run_action(block, "lookup", {
    context: create_skill_context(fixture.workspace_path, fixture.base),
    input: { name: "own" },
  });

  assert.equal(result.success, true);
  assert.equal(result.data.skill.id, "own");
  assert.equal(result.data.__ship, undefined);
  assert.equal(result.messages.length, 1);
  assert.equal(result.messages[0].role, "user");
  assert.equal(result.messages[0].parts[0].type, "context");
  assert.equal(result.messages[0].parts[0].tag, "skill");
  assert.match(result.messages[0].parts[0].context, /# Own Skill/);
});

test("lookup 找不到 skill 时返回失败", async () => {
  const fixture = create_fixture();
  const block = await start_block(fixture.base);

  const result = await run_action(block, "lookup", {
    context: create_skill_context(fixture.workspace_path, fixture.base),
    input: { name: "missing" },
  });

  assert.equal(result.success, false);
  assert.match(result.error, /Skill not found/);
});

test("system 不注入技能清单、描述、路径及正文", async () => {
  const f = create_fixture();
  const block = await start_block(f.base);
  const text = await block.system(create_skill_context(f.workspace_path, f.base));
  assert.match(text, /skills\.lookup/);
  assert.doesNotMatch(text, /Own Skill|Project Skill|Home Skill|Runtime Skills Inventory|agent only/);
  assert.equal(text.includes(f.base), false);
});

test("拒绝指向来源根之外的技能软链接", async () => {
  const fixture = create_fixture();
  const external = path.join(fixture.base, "external", "linked");
  write_skill(path.join(fixture.base, "external"), "linked", "Linked Skill", "external");
  fs.symlinkSync(external, path.join(fixture.city_skill_dir, "linked"), "junction");

  const block = await start_block(fixture.base);
  const result = await run_action(block, "list", {
    context: create_skill_context(fixture.workspace_path, fixture.base),
    input: {},
  });

  const linked = result.data.skills.find((skill) => skill.id === "linked");
  assert.equal(linked, undefined);
  const context = create_skill_context(fixture.workspace_path, fixture.base);
  const file = path.join(fixture.workspace_path, ".agents", "skills", "proj", "SKILL.md");
  fs.unlinkSync(file);
  fs.symlinkSync(path.join(external, "SKILL.md"), file);
  assert.equal((await run_action(block, "lookup", { context, input: { name: "proj" } })).success, false);
});

test("ignore 规则同时过滤 id 与 name", async () => {
  const fixture = create_fixture();
  const block = new SkillsBlock({ ignore: ["own"] });
  await block.initialize({
    abort_signal: new AbortController().signal,
    block: { id: "skills", action() {}, config_action() {} },
    config: { get: () => ({}), set: async () => {} },
    storage: { path: fixture.base, files: {} },
    data_root_path: fixture.base,
    logger: { log: async () => {}, debug() {}, info() {}, warn() {}, error() {} },
    notifications: { publish: async () => {} },
    system: {
      async list_agents() { return []; },
      async list_workspaces() { return []; },
    },
  });

  const result = await run_action(block, "list", {
    context: create_skill_context(fixture.workspace_path, fixture.base),
    input: {},
  });

  assert.equal(result.data.skills.some(skill => skill.id === "own"), false);
});
