/** 真实 Worker 和临时存储验证同一工程的加载、审批、恢复与安全边界。 */
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { City, LocalStorageProvider } from "../bin/index.js";
import { bind_block_source } from "../bin/local/blocks/BlockSourceEntry.js";
import { compile_worker_module } from "../bin/block/WorkerModule.js";
import { project_version, source_version } from "../bin/block/projects/BlockProject.js";

const entry = `export const title = "Stock";
export const actions = {
  count: {access: "read", description: "Count", async execute({input}) {return {success:true, data:input.length}}},
  first: {access: "read", description: "First", async execute({input}) {return {success:true, data:input[0]}}}
};`;
const project = { name: "stock", files: { "src/block.ts": entry }, reads: [] };
const inputs = { count: [1,2], first: [false] };

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), "city-project-"));
  let city;
  t.after(async () => { await city?.close(); await rm(root, { recursive: true, force: true }); });
  return async (prepare) => {
    await city?.close();
    const storage = new LocalStorageProvider(root);
    await prepare?.(storage);
    city = new City({ name: "fixture", storage });
    await city.start();
    return city;
  };
}

test("本地具名导出和 Worker 返回相同结果；批准版本、停用、恢复及更新跨重启保持", async t => {
  const open = await fixture(t);
  const city = await open();
  const host = bind_block_source(await import(`data:text/javascript,${encodeURIComponent(entry)}`), { block_id: project.name });
  const preview = await city.blocks.preview({ project, inputs });
  for (const [name, action] of Object.entries(host.actions)) {
    assert.deepEqual(preview.outputs[name], await action.execute({ input: inputs[name] }));
  }
  const approved_version = preview.version;
  const id = project.name;
  const next = { ...project, files: { "src/count.ts": "export function count(items) { return items.length + 1; }",
    "src/block.ts": `import { count } from './count.js';\n${entry.replace('input.length','count(input)')}` } };
  await assert.rejects(city.blocks.install({ project: next, approved_version }), /approval_mismatch/);
  const installed = await city.blocks.install({ project, approved_version });
  assert.deepEqual(installed.actions, ["count", "first"]);
  const change = { id, expected_version: approved_version, affected_rules: 0 };
  const restored = await open();
  assert.equal((await restored.blocks.list()).find(item => item.name === id).version, approved_version);
  await restored.blocks.disable(change);
  const resumed = await open();
  assert.equal(resumed.host.blocks.get(id), null);
  await resumed.blocks.enable({ id, approved_version });
  const revised = await resumed.blocks.preview({ project: next, inputs });
  assert.equal(revised.outputs.count.data, 3);
  await resumed.blocks.update({ project: next, approved_version: revised.version, expected_version: approved_version, affected_rules: 0 });
  await assert.rejects(resumed.blocks.remove(change), /version_conflict/);
  await resumed.blocks.remove({ ...change, expected_version: revised.version });
  const removed = await open();
  assert.equal(removed.host.blocks.get(id), null);
  assert.deepEqual((await removed.blocks.inspect({ id, version: approved_version })).entries[0].project, project);
});

test("拒绝宿主导出、执行依赖与非静态声明；摘要覆盖所有文件、依赖和指令", () => {
  for (const source of [entry + 'export const watches = {};', entry + 'export function initialize(){}',
    entry.replace('"read"','"write"'), entry.replace('access:', 'approval:"always", access:'),
    entry.replace('access:', '...other, access:'), `import {readFile} from 'node:fs';${entry}`]) {
    assert.throws(() => compile_worker_module({ "src/block.ts": source }), /project_/);
  }
  const a = { ...project, files: { ...project.files, "README.md": "read" } };
  assert.equal(project_version(a), project_version({ ...a, files: { "README.md": "read", ...project.files } }));
  for (const changed of [a, { ...project, instructions: { first: "Report" } }, { ...project, reads: [{ block: "stock", action: "first" }] }]) {
    assert.notEqual(project_version(changed), project_version(project));
  }
});

test("历史审批目录原样恢复并允许停用，不因目录增加字段改变原摘要", async t => {
  const open = await fixture(t);
  const source = { id: "gen_fixture", description: "History", reads: [], code: 'return {kind:"done", value:data};' };
  const version = source_version(source);
  const city = await open(async storage => {
    const scope = storage.open_scope(["city", "generated"]);
    const catalog = { versions: [{ source, version, author: "owner" }], active: { [source.id]: version } };
    if (scope.records) await scope.records.compare_exchange("generated", "catalog", undefined, catalog);
    else await scope.files.write_file_atomically("catalog.json", JSON.stringify(catalog));
  });
  assert.deepEqual(city.host.projects.legacy_target({ id: source.id, version }), { block: source.id, action: "run", version });
  await city.blocks.disable({ id: source.id, expected_version: version, affected_rules: 0 });
  const restored = await open();
  assert.equal((await restored.blocks.inspect({ id: source.id, version })).entries[0].disabled_version, version);
});
