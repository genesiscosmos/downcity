/** 只使用隔离的 City 数据目录；不读取开发者的 Block 或数据库。 */
import { fixture_downtown } from "./helpers/FixtureDowntown.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile, symlink } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { parse } from "smol-toml";
import { Agent, City, LocalStorageProvider, MemoryStorageProvider, Workspace } from "../bin/index.js";
import { import_block_source } from "../bin/local/blocks/BlockSourceInstall.js";
import { LocalBlockPlatform } from "../bin/local/blocks/LocalBlockPlatform.js";
import { compile_worker_module } from "../bin/block/WorkerModule.js";
import { ProjectStore } from "../bin/block/projects/ProjectStore.js";
import { project_version, source_version } from "../bin/block/projects/BlockProject.js";

const scope = ["city", "generated"];
const project = { name: "example", files: {
  "index.ts": `import { value } from './src/lib/value.js';
export const actions = { check: { description: "Check", access: "read", async execute() { return {success:true,data:value()}; } } };`,
  "src/lib/value.ts": "export function value() { return 42; }",
  "README.md": "# Test",
  "package.json": '{"name":"fixture"}',
} };
const version = project_version(project);
const approved = { versions: [{ project, version, author: "owner" }], active: { example: version }, disabled: {} };
const empty = { versions: [], active: {}, disabled: {} };

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), "project-store-"));
  const dir = join(root, "blocks", "example");
  let city;
  t.after(async () => { await city?.close(); await rm(root, { recursive: true, force: true }); });
  return { root, dir, async open() {
    await city?.close();
    const storage = new LocalStorageProvider(root);
    const agent = new Agent({ id: "owner" });
    const workspace = new Workspace({ id: "demo", path: root });
    city = new City({ downtown: fixture_downtown(), name: "fixture", storage, agents: [agent], workspaces: [workspace] });
    await city.start();
    const run = () => city.host.blocks.scope({ agent_id: agent.id, workspace_id: workspace.id })
      .run_action({ block: "example", action: "check", payload: {} });
    return { city, storage, run, agent };
  } };
}

test("index.ts 多文件审批、重启与手改隔离，停用不复活，Hook 不跟随新版本", async t => {
  const { dir, open, root } = await fixture(t);
  const first = await open();
  const preview = await first.city.blocks.preview({ project, inputs: { check: {} } });
  assert.equal(preview.outputs.check.data, 42);
  assert.equal(preview.version, version);
  assert.equal(first.city.host.blocks.get("example"), null);
  await assert.rejects(readFile(join(dir, "index.ts")), { code: "ENOENT" });
  const revised = structuredClone(project);
  revised.files["src/lib/value.ts"] = "export function value() { return 99; }";
  await assert.rejects(first.city.blocks.install({ project: revised, approved_version: version }), /approval_mismatch/);
  await first.city.blocks.install({ project, approved_version: version });
  assert.equal((await first.storage.runtime_records(scope).get("generated", "catalog")).active.example, version);
  await assert.rejects(readFile(join(root, "city", "generated", "catalog.json")), { code: "ENOENT" });
  const manifest = parse(await readFile(join(dir, "block.toml"), "utf8"));
  assert.equal(manifest.entry, "index.ts");
  assert.equal(manifest.package_json, project.files["package.json"]);
  assert.equal(manifest.version, undefined);
  assert.equal(await readFile(join(dir, "index.ts"), "utf8"), project.files["index.ts"]);
  assert.equal(await readFile(join(dir, "src/lib/value.ts"), "utf8"), project.files["src/lib/value.ts"]);
  await first.agent.hooks.save({ id: "daily", workspace_id: "demo", on: { watch: "clock.daily", time: "10:30", timezone: "UTC" }, action: { block: "example", action: "check", version } });
  await writeFile(join(dir, "index.ts"), "unapproved draft");
  await writeFile(join(dir, "block.toml"), 'active = true\nversion = "forged"');
  const restored = await open();
  assert.equal((await restored.run()).error, "generated_work_session_required");
  const saved = (await restored.city.blocks.inspect({ id: "example", version })).entries[0];
  assert.equal(saved.available, true);
  assert.deepEqual(saved.project, project);
  assert.equal((await restored.city.blocks.preview({ project: saved.project, inputs: { check: {} } })).outputs.check.data, 42);
  const change = { id: "example", expected_version: version, affected_rules: 1 };
  await restored.city.blocks.disable(change);
  const disabled = await open();
  assert.equal(disabled.city.host.blocks.get("example"), null);
  assert.equal((await disabled.agent.hooks.list())[0].state, "unavailable");
  await disabled.city.blocks.enable({ id: "example", approved_version: version });
  const updated = await disabled.city.blocks.preview({ project: revised, inputs: { check: {} } });
  await disabled.city.blocks.update({ project: revised, approved_version: updated.version, expected_version: version, affected_rules: 1 });
  const last = await open();
  const active = (await last.city.blocks.inspect({ id: "example", version: updated.version })).entries[0];
  assert.equal(active.available, true);
  assert.deepEqual(active.project, revised);
  assert.equal(updated.outputs.check.data, 99);
  assert.equal((await last.agent.hooks.list())[0].state, "unavailable");
  assert.equal(await readFile(join(dir, "index.ts"), "utf8"), "unapproved draft");
  assert.equal(await readFile(join(dir, "block.toml"), "utf8"), 'active = true\nversion = "forged"');
});

test("旧 catalog 只导入一次，保留原始入口、旧脚本摘要与停用历史", async t => {
  const { root, dir } = await fixture(t);
  const provider = new LocalStorageProvider(root);
  t.after(() => provider.dispose());
  const old = { name: "example", reads: [], files: { "src/block.ts": project.files["index.ts"].replace("./src/", "./"), "src/lib/value.ts": project.files["src/lib/value.ts"] } };
  const source = { id: "gen_old", description: "Old", code: 'return {kind:"done",value:data};', reads: [] };
  const raw = { versions: [{ project: old, author: "a", version: project_version(old) }, { source, author: "a", version: source_version(source) }], active: { example: project_version(old), gen_old: source_version(source) } };
  const files = provider.open_scope(scope).files;
  await files.write_file_atomically("catalog.json", JSON.stringify(raw));
  const store = new ProjectStore(provider);
  const initial = await store.load();
  assert.deepEqual(initial, { ...raw, disabled: {} });
  assert.equal(parse(await readFile(join(dir, "block.toml"), "utf8")).source_entry, "src/block.ts");
  assert.equal(await readFile(join(dir, "index.ts"), "utf8"), old.files["src/block.ts"]);
  assert.equal(await readFile(join(root, "blocks/gen_old/index.ts"), "utf8"), source.code);
  const stopped = { ...initial, active: {}, disabled: raw.active };
  await store.save(stopped);
  assert.equal((await files.read_file("catalog.json")).toString(), JSON.stringify(raw));
  assert.deepEqual(await new ProjectStore(provider).load(), stopped);
});

test("过期实例在 CAS 失败时不能发布文件；损坏数据不被空目录覆盖", async t => {
  const { root, dir } = await fixture(t);
  const provider = new LocalStorageProvider(root);
  t.after(() => provider.dispose());
  const store = new ProjectStore(provider);
  const stale = new ProjectStore(provider);
  await Promise.all([store.load(), stale.load()]);
  await store.save(approved);
  await assert.rejects(stale.save(empty), /catalog_changed/);
  assert.equal(await readFile(join(dir, "index.ts"), "utf8"), project.files["index.ts"]);
  const records = provider.runtime_records(scope);
  const corrupted = structuredClone(approved);
  corrupted.versions[0].project.files["index.ts"] = "bad";
  await records.compare_exchange("generated", "catalog", approved, corrupted);
  await assert.rejects(store.load(), /version_invalid/);
  await assert.rejects(store.save(empty), /not_loaded/);
});

test("外部直接记录不依赖文件端口，已有 scope.records 不回读旧文件", async () => {
  let value = structuredClone(approved);
  let writes = 0;
  const records = {
    get: async () => structuredClone(value),
    compare_exchange: async (table, key, old, next) => {
      assert.deepEqual([table, key], ["generated", "catalog"]);
      assert.deepEqual(old, value);
      value = structuredClone(next);
      writes++;
      return true;
    },
  };
  const remote = new ProjectStore({
    records(...segments) { assert.deepEqual(segments, scope); return records; },
    open_scope() { throw new Error("records only"); },
  });
  assert.deepEqual(await remote.load(), approved);
  assert.throws(() => remote.data_scope(), /project_conditional_storage_required/);
  const disabled = { ...approved, active: {}, disabled: approved.active };
  await remote.save(disabled);
  assert.equal(writes, 1);
  const memory = new MemoryStorageProvider();
  await memory.open_scope(scope).files.write_file_atomically("catalog.json", "not a catalog");
  const scoped = new ProjectStore({ open_scope: path => ({ ...memory.open_scope(path), records }) });
  assert.deepEqual(await scoped.load(), disabled);
  assert.equal((await memory.open_scope(["blocks", "example"]).files.read_file("index.ts")).toString(), project.files["index.ts"]);
  assert.equal(writes, 1);
});

test("纯文件后端保留加锁目录；并发落败者不更新文件；同一工程不能声明两个入口", async () => {
  const memory = new MemoryStorageProvider();
  const first = new ProjectStore(memory);
  const other = new ProjectStore(memory);
  await Promise.all([first.load(), other.load()]);
  await first.save(approved);
  await assert.rejects(other.save(empty), /catalog_changed/);
  assert.deepEqual(await new ProjectStore(memory).load(), approved);
  const mixed = { ...project.files, "src/block.ts": project.files["index.ts"] };
  assert.throws(() => project_version({ ...project, files: mixed }), /Expected one entry/);
  assert.throws(() => compile_worker_module(mixed), /project_entry_invalid/);
  assert.throws(() => compile_worker_module({ ...project.files, "../bad.ts": "" }), /project_file_denied/);
});

test("新建文件不能安装；Worker 目录不会被宿主源码自动扫描或直接加载", async t => {
  const { root, dir, open } = await fixture(t);
  await mkdir(join(dir, "src"), { recursive: true });
  await writeFile(join(dir, "block.toml"), 'name = "example"');
  await writeFile(join(dir, "index.ts"), "draft");
  await writeFile(join(dir, "src/block.ts"), "another draft");
  const { city } = await open();
  assert.equal(city.host.blocks.get("example"), null);
  const platform = new LocalBlockPlatform(root, { list: () => [] });
  await platform.load_directory(join(root, "blocks"));
  await assert.rejects(platform.load_directory(dir), /preview and approval/);
  await assert.rejects(import_block_source(root, { kind: "local", location: dir }), /preview and approval/);
  assert.equal(platform.repository.get("example"), null);
  assert.equal(await readFile(join(dir, "index.ts"), "utf8"), "draft");
  await platform.dispose();
});

test("已批准的更新同步未编辑副本；拒绝跟随目录软链接和覆盖已有草稿", async t => {
  const { root, dir } = await fixture(t);
  const provider = new LocalStorageProvider(root);
  t.after(() => provider.dispose());
  const store = new ProjectStore(provider);
  await store.load();
  await store.save(approved);
  const next = structuredClone(project);
  next.files["src/lib/value.ts"] = "export function value() { return 7; }";
  const revision = { author: "owner", project: next, version: project_version(next) };
  await store.save({ versions: [...approved.versions, revision], active: { example: revision.version }, disabled: {} });
  assert.equal(await readFile(join(dir, "src/lib/value.ts"), "utf8"), next.files["src/lib/value.ts"]);
  await rm(join(dir, "src"), { recursive: true });
  await mkdir(join(root, "outside"));
  await symlink(join(root, "outside"), join(dir, "src"), "junction");
  await store.save(approved);
  await assert.rejects(readFile(join(root, "outside/lib/value.ts")), { code: "ENOENT" });
  assert.deepEqual(await new ProjectStore(provider).load(), approved);
});

test("损坏的旧 catalog 不得发布或写入 SQLite，修复后可重试", async t => {
  const { root } = await fixture(t);
  const provider = new LocalStorageProvider(root);
  t.after(() => provider.dispose());
  const files = provider.open_scope(scope).files;
  const invalid = { ...approved, disabled: approved.active };
  await files.write_file_atomically("catalog.json", JSON.stringify(invalid));
  const store = new ProjectStore(provider);
  await assert.rejects(store.load(), /project_state_conflict/);
  assert.equal(await provider.runtime_records(scope).get("generated", "catalog"), undefined);
  await files.write_file_atomically("catalog.json", JSON.stringify(approved));
  assert.deepEqual(await store.load(), approved);
});
