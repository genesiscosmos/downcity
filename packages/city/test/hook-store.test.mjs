/** 临时目录和内存夹具：已批准记录是唯一执行依据。 */
import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile, symlink, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { parse } from "smol-toml";
import { AgentDeletionStore } from "../bin/local/resources/AgentDeletionStore.js";
import { hook_actions } from "../bin/hooks/HookActions.js";
import { HookStore } from "../bin/hooks/HookStore.js";
import { LocalStorageProvider } from "../bin/workspace/storage/LocalStorageProvider.js";
import { MemoryStorageProvider } from "../bin/workspace/storage/MemoryStorageProvider.js";

const scope = ["agents", "owner", "hooks"];
const rule = { id: "stock", workspace_id: "work", on: { watch: "inventory.changed", sku: "雪" }, action: { block: "inventory", action: "count", version: "pinned-1" } };
const entry = () => ({ rule: structuredClone(rule), version: randomUUID(), runs: [] });
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), "city-hook-store-"));
  const provider = new LocalStorageProvider(root);
  const dir = provider.open_scope(scope).root_path;
  t.after(async () => { provider.dispose(); await rm(root, { recursive: true, force: true }); });
  return { provider, root, dir, file: join(dir, "stock.toml"), store: new HookStore(provider, "owner") };
}

test("本地 TOML 不含审批 UUID 和投递状态；进度进入 city.db，重启隔离主体", async t => {
  const { provider, root, file, dir, store } = await fixture(t);
  assert.deepEqual(await store.load(), []);
  const item = entry();
  await store.commit([item]);
  const text = await readFile(file, "utf8");
  assert.deepEqual(structuredClone(parse(text)), rule);
  item.cursor = 91;
  item.runs.push({ occurrence: "event", occurred_at: 42, request_id: "private-id", status: "done", version: item.version, snapshot: { private: true } });
  await store.commit([item]);
  assert.equal(await readFile(file, "utf8"), text);
  assert.deepEqual(await provider.runtime_records(scope).get("hooks", "rules"), [item]);
  await assert.rejects(readFile(join(dir, "rules.json")), { code: "ENOENT" });
  provider.dispose();
  const reopened = new LocalStorageProvider(root);
  try {
    assert.deepEqual(await new HookStore(reopened, "owner").load(), [item]);
    assert.deepEqual(await new HookStore(reopened, "other").load(), []);
  } finally { reopened.dispose(); }
});

test("伪造 TOML 不能自批；编辑固定版本不能改变生效规则，运行与删除不覆盖草稿", async t => {
  const { provider, file, dir, store } = await fixture(t);
  await writeFile(file, `id = "stock"\nworkspace_id = "work"\nversion = "${randomUUID()}"\naction = "forged"\n[on]\nwatch = "inventory.changed"\n`);
  assert.deepEqual(await store.load(), []);
  await rm(file);
  const item = entry();
  await store.commit([item]);
  const draft = (await readFile(file, "utf8")).replace("pinned-1", "other-version");
  await writeFile(file, draft);
  await writeFile(join(dir, "notes.toml"), "unrelated");
  await store.commit([{ ...item, cursor: 3 }]);
  const next = new HookStore(provider, "owner");
  assert.deepEqual(await next.load(), [{ ...item, cursor: 3 }]);
  await next.commit([]);
  assert.equal(await readFile(file, "utf8"), draft);
  assert.equal(await readFile(join(dir, "notes.toml"), "utf8"), "unrelated");
  assert.deepEqual(await new HookStore(provider, "owner").load(), []);
});

test("旧 JSON 保留审批版本、游标与历史；过期实例不改投影，删除后不复活", async t => {
  const { provider, file, dir, store } = await fixture(t);
  const item = { ...entry(), cursor: 12, failures: 1 };
  item.rule.action = { id: "gen_daily", version: "legacy-version" };
  item.runs.push({ status: "done", occurrence: "old", request_id: "previous", occurred_at: 7, version: item.version });
  const backup = JSON.stringify([item]);
  await writeFile(join(dir, "rules.json"), backup);
  const stale = new HookStore(provider, "owner");
  item.rule.action = { block: "gen_daily", action: "run", version: "legacy-version" };
  assert.deepEqual(await store.load(), [item]);
  assert.deepEqual(await stale.load(), [item]);
  const edited = { ...entry(), rule: { ...rule, action: "new version" } };
  await store.commit([edited]);
  await assert.rejects(stale.commit([]), /hook_store_changed/);
  assert.deepEqual(structuredClone(parse(await readFile(file, "utf8"))), edited.rule);
  await store.commit([]);
  await assert.rejects(readFile(file), { code: "ENOENT" });
  assert.equal(await readFile(join(dir, "rules.json"), "utf8"), backup);
  assert.deepEqual(await new HookStore(provider, "owner").load(), []);
});

test("内存域保留 null 输入，外部记录端口优先，损坏记录不可按空库提交", async () => {
  const memory = new MemoryStorageProvider();
  const store = new HookStore(memory, "owner");
  await store.load();
  const item = entry();
  item.rule.action.input = null;
  await store.commit([item]);
  const text = parse((await memory.open_scope(scope).files.read_file("stock.toml")).toString());
  assert.deepEqual(JSON.parse(text.action_json), item.rule.action);
  assert.deepEqual(await new HookStore(memory, "owner").load(), [item]);
  let data = [item];
  const routed = { records: (...parts) => {
    assert.deepEqual(parts, scope);
    return { get: async () => structuredClone(data), compare_exchange: async (_table, _key, old, next) => {
      assert.deepEqual(old, data); data = structuredClone(next); return true;
    } };
  }, open_scope() { throw new Error("record only"); } };
  const remote = new HookStore(routed, "owner");
  assert.deepEqual(await remote.load(), [item]);
  await remote.commit([]);
  assert.deepEqual(data, []);
  data = null;
  await assert.rejects(remote.load());
  await assert.rejects(remote.commit([]), /not_loaded/);
});

test("旧库损坏、目录软链接和非法规则名拒绝写入", async t => {
  const { provider, root, dir, store } = await fixture(t);
  await writeFile(join(dir, "rules.json"), "bad");
  await assert.rejects(store.load());
  assert.equal(await provider.runtime_records(scope).get("hooks", "rules"), undefined);
  await mkdir(join(root, "agents", "other"));
  await symlink(dir, join(root, "agents", "other", "hooks"), "junction");
  assert.throws(() => new HookStore(provider, "other"), /symbolic link/);
  const valid = new HookStore(provider, "third");
  await valid.load();
  await assert.rejects(valid.commit([{ ...entry(), rule: { ...rule, id: "../bad" } }]));
});

test("永久删除后复用 Agent ID 不会继承审批，旧操作重试不清空新规则", async t => {
  const { root, provider, store } = await fixture(t);
  let registered = true;
  const deletion = new AgentDeletionStore(root, {
    get_summary: () => registered ? { agent_id: "owner" } : null,
    unregister: () => { registered = false; },
    deletion_committed: () => !registered,
  });
  await store.load();
  await store.commit([entry()]);
  const op = await deletion.prepare("owner", "fixture", randomUUID());
  const committed = await deletion.commit(op);
  assert.equal(committed.error, undefined);
  assert.deepEqual(await provider.runtime_records(scope).get("hooks", "rules"), []);
  registered = true;
  const replacement = new LocalStorageProvider(root);
  try {
    const fresh = new HookStore(replacement, "owner");
    assert.deepEqual(await fresh.load(), []);
    const current = entry();
    await fresh.commit([current]);
    await deletion.cleanup(committed);
    assert.deepEqual(await fresh.load(), [current]);
  } finally { replacement.dispose(); }
});

test("聊天保存和移除仍须审批，文件不能指定自己的审批 UUID 或运行状态", () => {
  const actions = hook_actions(() => { throw new Error("no live agent"); });
  const save = actions["hooks.save"];
  assert.equal(save.approval, "always");
  assert.equal(actions["hooks.remove"].approval, "always");
  const schema = save.input_schema.zod;
  assert.deepEqual(schema.parse({ rule }), { rule });
  assert.throws(() => schema.parse({ rule: { ...rule, version: randomUUID() } }));
  assert.throws(() => schema.parse({ rule: { ...rule, runs: [] } }));
  assert.throws(() => schema.parse({ rule: { ...rule, action: { block: "inventory", action: "count" } } }));
});

test("作用域记录优先于文件，投影写入失败不重试已经提交的事务", async () => {
  const memory = new MemoryStorageProvider();
  const local = memory.open_scope(scope);
  let value;
  let writes = 0;
  const records = {
    get: async () => structuredClone(value),
    compare_exchange: async (table, key, old, next) => {
      assert.equal(table, "hooks");
      assert.equal(key, "rules");
      assert.deepEqual(old, value);
      value = structuredClone(next);
      writes++;
      return true;
    },
  };
  await local.files.write_file_atomically("rules.json", "invalid legacy state");
  const storage = { open_scope: () => ({ ...local, records }) };
  const store = new HookStore(storage, "owner");
  assert.deepEqual(await store.load(), []);
  const item = entry();
  const original = local.files.write_file_atomically;
  local.files.write_file_atomically = async () => { throw new Error("fixture write failure"); };
  try { await store.commit([item]); }
  finally { local.files.write_file_atomically = original; }
  assert.equal(writes, 1);
  assert.deepEqual(await new HookStore(storage, "owner").load(), [item]);
  assert.equal(writes, 1);
  assert.equal(await local.files.path_exists("stock.toml"), true);
});
