/** 临时 City 与模拟来源：同一份 Stock 在两种执行环境下不依赖创建者及订阅数量。 */
import { fixture_downtown } from "./helpers/FixtureDowntown.mjs";
import { session_call_context } from '@downcity/type';
import { ProjectStore } from '../bin/block/projects/ProjectStore.js';
import { WorkerEngine } from '../bin/city/block/builtin/runtime/engine/WorkerEngine.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { EventEmitter } from "node:events";
import { ProjectNetwork } from "../bin/block/projects/ProjectNetwork.js";
import { readFile, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { Agent, City, LocalStorageProvider, Workspace } from '../bin/index.js';
import { MockModelClient } from '../../agent/scripts/ModelClientMock.mjs';
import { ServiceInstances } from '../bin/block/projects/ServiceInstance.js';
import { build_block } from '@downcity/city/block/build';

const stock = `import { Block, action, Event, event } from '@downcity/city/block'
type Quote = { cents: number }
export default class Stock extends Block {
  private latest = -1
  @event() readonly changed = new Event<Quote>()
  async initialize() { this.latest = 0 }
  @action({ access: "read" }) quote() { return this.latest }
  async receive(cents: number) {
    this.latest = cents
    await this.changed.emit({ cents }, { id: 'q' + cents })
  }
  async dispose() { this.latest = -1 }
}`;

test('常驻访问声明：旧快照可恢复，新声明进入宿主审批，Worker 拒绝内存写入', async t => {
  const { assert_readable } = await import('../bin/block/projects/BlockProjects.js');
  const { compile_worker_module } = await import('../bin/block/WorkerModule.js');
  const old = stock.replace('{ access: "read" }', '');
  const files = { 'index.ts': old };
  assert.throws(() => build_block('stock', old), /block_access_required: quote/);
  assert.throws(() => compile_worker_module(files), /block_access_required: quote/);
  assert.equal(compile_worker_module(files, 'approved').actions[0].access, 'read');
  const source = stock.replace('async receive', '@action({ access: "write" }) next() { return ++this.latest }\n  async receive');
  assert.throws(() => compile_worker_module({ 'index.ts': source }), /block_service_write_unsupported: next/);
  const dir = await mkdtemp(new URL('./.access-', import.meta.url));
  const root = await mkdtemp(join(tmpdir(), 'block-access-'));
  let city;
  t.after(async () => {
    await city?.close();
    for (const path of [root, dir]) await rm(path, { recursive: true, force: true });
  });
  const file = join(dir, 'counter.mjs');
  await writeFile(file, build_block('counter', source));
  const { default: Counter } = await import(pathToFileURL(file));
  const block = new Counter();
  assert_readable(block, 'quote');
  assert.throws(() => assert_readable(block, 'next'), /generated_read_denied/);
  assert.equal(block.actions.next.approval, 'always');
  city = new City({ downtown: fixture_downtown(), name: 'access', storage: new LocalStorageProvider(root), blocks: [block] }).host;
  await city.blocks.settled();
  const result = await city.block_runtime.run_action({ block: 'counter', action: 'next', payload: {}, site: { agent_id: 'ben' } });
  assert.equal(result.success, false);
  assert.match(result.error, /requires approval/);
  assert.equal(block.quote(), 0);
});

async function delivered(agent, id) {
  for (let i = 0; i < 250; i++) {
    const run = (await agent.subscriptions.get('watch')).runs[0];
    if (run?.occurrence === id && ['failed', 'done'].includes(run.status)) {
      assert.equal(run.status, 'done', JSON.stringify(run));
      return;
    }
    await delay(40);
  }
  assert.fail(JSON.stringify(await agent.subscriptions.get('watch')));
}

for (const mode of ['host', 'worker']) test(`Stock ${mode}: City 持有服务，Agent 独立退订和离开`, async t => {
  const root = await mkdtemp(join(tmpdir(), 'service-'));
  const dir = await mkdtemp(new URL('./.stock-', import.meta.url));
  let city, block, receive;
  t.after(async () => {
    await city?.close();
    for (const path of [root, dir]) await rm(path, { recursive: true, force: true });
  });
  if (mode === 'host') {
    const file = join(dir, 'stock.mjs');
    await writeFile(file, build_block('stock', stock));
    const { default: Stock } = await import(pathToFileURL(file));
    block = new Stock();
    receive = value => block.receive(value);
  }
  const agents = ['ada', 'ben'].map(id => new Agent({ id, model: new MockModelClient({ id: 'mock', generate: async () => ({ text: 'ok' }) }) }));
  const workspace = new Workspace({ id: 'demo', path: root });
  city = new City({ downtown: fixture_downtown(), name: 'test', storage: new LocalStorageProvider(root), agents, workspaces: [workspace] });
  await city.start();
  if (mode === 'worker') ({ block, receive } = ServiceInstances.for_city(city.host.blocks).prepare('stock', stock));
  await city.host.blocks.add(block);
  const quote = async () => {
    const result = await city.host.block_runtime.run_action({ block: 'stock', action: 'quote', payload: {}, site: { agent_id: 'ben' } });
    assert.equal(result.success, true, JSON.stringify(result));
    return result.data;
  };
  assert.deepEqual(Object.keys(block.actions), ['quote']);
  assert.equal(await quote(), 0);
  await receive(100);
  assert.equal(await quote(), 100);
  const filter = block.version ? `{version:'${block.version}'}` : '{}';
  const source = `export default subscribe({name:'watch',description:'quote',on:stock.events.changed(${filter}), async execute({event,city}) { const quote = await city.blocks.stock.quote({}); if (quote !== event.cents) throw Error('stale quote'); return event.cents }})`;
  const [, ben] = await Promise.all(agents.map(agent => agent.subscriptions.add(source, 'demo')));
  await receive(101);
  await Promise.all(agents.map(agent => delivered(agent, 'q101')));
  await city.host.agents.remove('ada');
  await receive(102);
  await delivered(agents[1], 'q102');
  await agents[1].subscriptions.pause(ben.name, ben.version);
  await receive(103);
  assert.equal(await quote(), 103);
  assert.equal((await agents[1].subscriptions.get('watch')).runs.length, 2);
  await city.host.blocks.remove('stock');
  await assert.rejects(receive(104), /stopped|unavailable/);
});

test('常驻实例：预览隔离、初始化失败、事件校验、挂起时强制回收', async t => {
  const root = await mkdtemp(join(tmpdir(), 'service-'));
  const city = new City({ downtown: fixture_downtown(), name: 'test', storage: new LocalStorageProvider(root) });
  t.after(async () => { await city.close(); await rm(root, { recursive: true, force: true }); });
  await city.start();
  const directory = city.host.blocks;
  const pool = ServiceInstances.for_city(directory);
  const project = { name: 'stock', execution: 'isolated', files: { 'index.ts': stock } };
  const preview = await city.blocks.preview({ project, inputs: { quote: {} } });
  assert.equal(preview.persistent, true);
  assert.equal(directory.get('stock'), null);
  await assert.rejects(city.blocks.preview({ project, inputs: { receive: {} } }), /action_mismatch/);
  assert.throws(() => build_block('stock', stock.replace('readonly changed', 'changed')), /event_invalid/);
  assert.throws(() => build_block('stock', stock.replace('initialize()', 'initialize(value: string)')), /lifecycle_invalid/);
  const failed = pool.prepare('failed', stock.replace('this.latest = 0', 'throw Error("init_failed")'));
  await assert.rejects(directory.add(failed.block), /init_failed/);
  await assert.rejects(failed.receive(1), /stopped/);
  const events_only = stock.replace('Block, action, Event', 'Block, Event').replace('@action({ access: "read" }) quote() { return this.latest }', '');
  const pure = { name: 'ticks', execution: 'isolated', files: { 'index.ts': events_only } };
  const draft = await city.blocks.preview({ project: pure });
  assert.deepEqual(draft.actions, []);
  await city.blocks.install({ project: pure, approved_version: draft.version });
  assert.ok(directory.get('ticks').events.changed);
  await city.blocks.remove({ id: 'ticks', expected_version: draft.version, affected_rules: 0 });
  const bad = pool.prepare('bad', events_only.replace('{ cents },', '{ cents: "bad" as any },'));
  await directory.add(bad.block);
  assert.deepEqual(Object.keys(bad.block.actions), []);
  await assert.rejects(bad.receive(1), /invalid_type/);
  await directory.remove('bad');
  const slow = pool.prepare('slow', stock.replace('this.latest = cents', 'await new Promise<void>(() => {}); this.latest = cents'));
  await directory.add(slow.block);
  const pending = assert.rejects(slow.receive(1), /cancelled|stopped|closed/);
  await delay(100);
  await directory.remove('slow');
  await pending;
  await assert.rejects(slow.receive(2), /stopped/);
});

test('批准服务：调用身份、异常退出、保存失败回滚、更新与重启', async t => {
  const root = await mkdtemp(join(tmpdir(), 'approved-service-'));
  let city, site, thread;
  const execute = WorkerEngine.prototype.execute;
  t.mock.method(WorkerEngine.prototype, 'execute', function (input, port) {
    if (input.code.includes('state.dispatch =')) thread = this.worker;
    return execute.call(this, input, port);
  });
  t.after(async () => { await city?.close(); await rm(root, { recursive: true, force: true }); });
  const open = async () => {
    await city?.close();
    const agent = new Agent({ id: 'ben', model: new MockModelClient({ id: 'mock', generate: async () => ({ text: 'ok' }) }) });
    const workspace = new Workspace({ id: 'demo', path: root });
    city = new City({ downtown: fixture_downtown(), workspaces: [workspace], name: 'fixture', storage: new LocalStorageProvider(root), agents: [agent] });
    await city.start();
    const session = await agent.sessions.create({ workspace });
    site = { agent_id: agent.id, workspace, session_id: session.id, ...session_call_context(session), turn_id: 'turn' };
  };
  await open();
  const request = { block: 'stock', action: 'quote', payload: {} };
  const run = () => city.host.block_runtime.run_action({ ...request, site });
  const make = initial => ({ name: 'stock', execution: 'isolated', files: { 'index.ts': stock.replace('this.latest = 0', `this.latest = ${initial}`).replace('return this.latest', 'return ++this.latest') } });
  const preview = project => city.blocks.preview({ project, inputs: { quote: {} } });
  const project = make(0);
  const { version, outputs } = await preview(project);
  assert.equal(outputs.quote.data, 1);
  await assert.rejects(city.blocks.install({ project: make(9), approved_version: version }), /approval_mismatch/);
  await city.blocks.install({ project, approved_version: version });
  assert.equal((await city.host.block_runtime.run_action({ ...request, site: { agent_id: 'ben', workspace: site.workspace } })).success, false);
  assert.equal((await run()).data, 1);
  assert.equal((await run()).data, 2);
  await thread.terminate();
  for (let i = 0; i < 100; i++) {
    const response = await run();
    if (response.success) { assert.equal(response.data, 1); break; }
    assert.ok(i < 99, JSON.stringify(response));
    await delay(50);
  }
  const next = make(10);
  const revised = await preview(next);
  const update = () => city.blocks.update({ project: next, expected_version: version, approved_version: revised.version, affected_rules: 0 });
  const save = t.mock.method(ProjectStore.prototype, 'save', async () => { throw Error('disk_failed'); });
  await assert.rejects(update(), /disk_failed/);
  save.mock.restore();
  assert.equal((await run()).data, 1);
  await update();
  assert.equal((await run()).data, 11);
  await open();
  assert.equal((await run()).data, 11);
  const change = { id: 'stock', expected_version: revised.version, affected_rules: 0 };
  await city.blocks.disable(change);
  await open();
  assert.equal(city.host.blocks.get('stock'), null);
  await city.blocks.enable({ id: 'stock', approved_version: revised.version });
  assert.equal((await run()).data, 11);
  const once = { name: 'stock', execution: 'isolated', files: { 'index.ts': `import { Block, action } from '@downcity/city/block'
    export default class Fixed extends Block { @action() quote() { return 30 } }` } };
  const fixed = await preview(once);
  await city.blocks.update({ project: once, approved_version: fixed.version, expected_version: revised.version, affected_rules: 0 });
  assert.equal((await run()).data, 30);
  await city.blocks.update({ project: next, approved_version: revised.version, expected_version: fixed.version, affected_rules: 0 });
  assert.equal((await run()).data, 11);
  const status = async () => (await city.blocks.inspect({ id: 'stock', version: revised.version })).entries[0].service_state;
  for (const state of ['running', 'running', 'running', 'failed']) {
    await thread.terminate();
    for (let i = 0; i < 100 && await status() === 'recovering'; i++) await delay(50);
    assert.equal(await status(), state);
  }
  assert.equal((await run()).success, false);
  await city.blocks.remove(change);
  assert.equal(city.host.blocks.get('stock'), null);
});

test('常驻 Stock：离线样本、批准后连接、退订不停止、重连与撤销', async t => {
  const root = await mkdtemp(join(tmpdir(), 'stock-feed-'));
  const agent = new Agent({ id: 'ben', model: new MockModelClient({ id: 'mock', generate: async () => ({ text: 'ok' }) }) });
  const workspace = new Workspace({ id: 'demo', path: root });
  const city = new City({ downtown: fixture_downtown(), workspaces: [workspace], name: 'fixture', storage: new LocalStorageProvider(root), agents: [agent] });
  t.after(async () => { await city.close(); await rm(root, { recursive: true, force: true }); });
  let thread;
  const execute = WorkerEngine.prototype.execute;
  t.mock.method(WorkerEngine.prototype, 'execute', function (input, port) {
    if (input.code.includes('state.dispatch =')) thread = this.worker;
    return execute.call(this, input, port);
  });
  const sockets = [];
  t.mock.method(ProjectNetwork.prototype, 'connect', async (target, block, version, signal) => {
    const socket = Object.assign(new EventEmitter(), { target, block, version, signal,
      send(frame, done) { this.frame = JSON.parse(frame); done(); },
      terminate() { this.closed = true; },
      push(value) { this.emit('message', JSON.stringify(value), false); },
    });
    sockets.push(socket);
    setImmediate(() => socket.emit('open'));
    return socket;
  });
  await city.start();
  const session = await agent.sessions.create({ workspace });
  const site = { agent_id: agent.id, workspace, session_id: session.id, ...session_call_context(session), turn_id: 'turn' };
  const quote = () => city.host.block_runtime.run_action({ block: 'stock', action: 'quote', payload: {}, site });
  const source = await readFile(new URL('../examples/stock/feed.ts', import.meta.url), 'utf8');
  const url = 'wss://market.example.com/quotes';
  assert.throws(() => build_block('stock', source.replace(url, 'ws://example.com/path')));
  assert.throws(() => build_block('stock', source.replace('"' + url + '"', 'String("' + url + '")')), /literal_required/);
  const project = { name: 'stock', execution: 'isolated', files: { 'index.ts': source } };
  const tick = seq => ({ seq, symbol: 'AAPL', currency: 'USD', cents: 100 + seq });
  const inputs = { quote: {} };
  await assert.rejects(city.blocks.preview({ project, inputs }));
  const draft = await city.blocks.preview({ project, inputs, samples: { websocket: [tick(9), tick(8)] } });
  assert.equal(draft.outputs.quote.data.cents, 109);
  assert.equal(draft.websocket.url, url);
  assert.deepEqual(draft.websocket.events.map(batch => batch.length), [1, 0]);
  assert.equal(sockets.length, 0);
  await city.blocks.install({ project, approved_version: draft.version });
  const until = async fn => {
    for (let i = 0; i < 100; i++) { if (await fn()) return; await delay(40); }
    assert.fail(String(fn));
  };
  await until(() => sockets[0]?.frame);
  const [first] = sockets;
  assert.equal(first.version, draft.version);
  assert.deepEqual(first.target, { url });
  assert.deepEqual(first.frame, { symbol: 'AAPL' });
  assert.equal((await quote()).success, false);
  first.push(tick(1));
  await until(async () => (await quote()).data?.cents === 101);
  const sub = await agent.subscriptions.add(`export default subscribe({name:'watch',description:'quote',on:stock.events.changed(), async execute({event}) { return event.cents }})`, 'demo');
  assert.equal((await agent.hooks.list()).find(row => row.id === sub.name).on.version, draft.version);
  first.push(tick(2));
  await delivered(agent, 'aapl:2');
  await agent.subscriptions.pause(sub.name, sub.version);
  first.push(tick(3));
  await until(async () => (await quote()).data?.cents === 103);
  assert.equal(sockets.length, 1);
  first.emit('close');
  await until(() => sockets[1]?.frame);
  assert.equal(first.closed, true);
  first.push(tick(99));
  sockets[1].push(tick(4));
  await until(async () => (await quote()).data?.cents === 104);
  await thread.terminate();
  await until(() => sockets[2]?.frame);
  assert.equal(sockets[1].closed, true);
  assert.equal((await quote()).success, false);
  sockets[2].push(tick(5));
  await until(async () => (await quote()).data?.cents === 105);
  await city.blocks.disable({ id: 'stock', expected_version: draft.version, affected_rules: 1 });
  assert.equal(sockets[2].closed, true);
  assert.equal(sockets[2].signal.aborted, true);
  assert.equal(sockets[1].signal.aborted, true);
});

test('可信 Stock：同一示例绑定产品连接端口，移除后拒绝迟到输入', async t => {
  const dir = await mkdtemp(new URL('./.stock-', import.meta.url));
  const city = new City({ downtown: fixture_downtown(), name: 'fixture', storage: new LocalStorageProvider(dir) });
  t.after(async () => { await city.close(); await rm(dir, { recursive: true, force: true }); });
  const source = await readFile(new URL('../examples/stock/feed.ts', import.meta.url), 'utf8');
  const file = join(dir, 'stock.mjs');
  await writeFile(file, build_block('stock', source));
  const { default: Stock } = await import(pathToFileURL(file));
  let receive, signal;
  const block = new Stock(undefined, (url, frame, message, lifetime) => {
    assert.equal(url, 'wss://market.example.com/quotes');
    assert.deepEqual(frame, { symbol: 'AAPL' });
    receive = message;
    signal = lifetime;
  });
  await city.start();
  await city.host.blocks.add(block);
  await receive({ symbol: 'AAPL', currency: 'USD', cents: 120, seq: 1 });
  assert.equal(block.quote().cents, 120);
  await city.host.blocks.remove('stock');
  assert.equal(signal.aborted, true);
  assert.throws(() => receive({}), /abort/i);
});
