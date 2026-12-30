/** 同一份受控示例分别经产品构建与工程审批，在真实 City 中验证公开契约。 */
import { fixture_downtown } from "./helpers/FixtureDowntown.mjs";
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { build_block } from '@downcity/city/block/build';
import { session_call_context } from '@downcity/type';
import { Agent, City, LocalStorageProvider, Workspace } from '../bin/index.js';
import { MockModelClient } from '../../agent/scripts/ModelClientMock.mjs';

const source = await readFile(new URL('../examples/calculator/index.ts', import.meta.url), 'utf8');
const project = { name: 'calculator', execution: 'isolated', files: { 'index.ts': source } };

test('Block：产品注册和隔离安装共享签名、结果和校验', async t => {
  const root = await mkdtemp(join(tmpdir(), 'city-block-'));
  const dir = await mkdtemp(new URL('./.block-', import.meta.url));
  let city, site;
  t.after(async () => {
    await city?.close();
    for (const path of [dir, root]) await rm(path, { recursive: true, force: true });
  });
  const file = join(dir, 'calculator.mjs');
  await writeFile(file, build_block('manual', source));
  const { default: Calculator } = await import(pathToFileURL(file));
  const open = async () => {
    await city?.close();
    const agent = new Agent({ id: 'ada', model: new MockModelClient({ id: 'mock', generate: async () => ({ text: 'ok' }) }) });
    const workspace = new Workspace({ id: 'demo', path: root });
    city = new City({ downtown: fixture_downtown(), workspaces: [workspace], name: 'fixture', storage: new LocalStorageProvider(root), agents: [agent], blocks: [new Calculator()] });
    await city.start();
    const session = await agent.sessions.create({ workspace });
    site = { agent_id: agent.id, workspace, session_id: session.id, ...session_call_context(session), turn_id: 'turn' };
  };
  await open();
  const inputs = { add: { a: 2, b: 3 } };
  const preview = await city.blocks.preview({ project, inputs });
  assert.equal(preview.outputs.add.data, 5);
  const changed = { ...project, files: { 'index.ts': source.replace('a + b', 'a - b') } };
  await assert.rejects(city.blocks.install({ project: changed, approved_version: preview.version }), /approval_mismatch/);
  await city.blocks.install({ project, approved_version: preview.version });
  await open();
  const schema = id => city.host.blocks.get(id).actions.add.input_schema.json_schema;
  assert.deepEqual(schema('manual'), schema('calculator'));
  assert.deepEqual(schema('manual').required, ['a', 'b']);
  assert.equal(schema('manual').additionalProperties, false);
  for (const block of ['manual', 'calculator']) {
    const run = payload => city.host.block_runtime.run_action({ block, action: 'add', payload, site });
    const result = await run({ b: 3, a: 2.5 });
    assert.equal(result.data, 5.5, JSON.stringify(result));
    for (const payload of [{ a: '2', b: 3 }, { a: 2 }, { a: 2, b: 3, c: 4 }, { a: 1e308, b: 1e308 }]) {
      assert.equal((await run(payload)).success, false);
    }
  }
});

test('Block：严格检查先于执行，未标注的辅助方法仅供内部调用', async () => {
  const { compile_worker_module } = await import('../bin/block/WorkerModule.js');
  const compile = text => compile_worker_module({ 'index.ts': text });
  for (const [old_text, next, error] of [
    ['a + b', 'a.missing', /TS2339/],
    ['@action()', 'count = 0; @action()', /stateless/],
    ['@action()', 'system() {} @action()', /stateless/],
    ['@action()', '', /action_count/],
    ['a: number', 'a: any', /type_invalid/],
    ['a + b', '{ a, b, fn: () => 1 }', /type_invalid/],
    ['export default', 'import "other"; export default', /block_/],
  ]) assert.throws(() => compile(source.replace(old_text, next)), error);
  assert.throws(() => compile_worker_module({ ...project.files, 'src/helper.ts': '' }), /single_file/);
  const math = compile(source.replace('  add(', '  async add(').replace('  @action()', '  helper() { return 1; }\n  @action()').replace('a + b', 'a - b + this.helper()'));
  assert.deepEqual(math.actions.map(action => action.name), ['add']);
  assert.equal(math.actions[0].signature.result, 'number');
});

test('Stock Block：预览仅使用样本，安装后按版本查询，宿主与 Worker 隔离并发参数', async t => {
  const { ProjectNetwork } = await import('../bin/block/projects/ProjectNetwork.js');
  const stock = await readFile(new URL('../examples/stock/index.ts', import.meta.url), 'utf8');
  const root = await mkdtemp(join(tmpdir(), 'stock-block-'));
  const dir = await mkdtemp(new URL('./.block-', import.meta.url));
  let city;
  t.after(async () => {
    await city?.close();
    for (const path of [dir, root]) await rm(path, { recursive: true, force: true });
  });
  const file = join(dir, 'stock.mjs');
  await writeFile(file, build_block('quotes', stock));
  const { default: Stock } = await import(pathToFileURL(file));
  const url = 'https://market.example.com/quote';
  const sample = { symbol: 'AAPL', currency: 'USD', cents: 12345, time: '2026-01-01T12:00:00Z' };
  const calls = [];
  const get = async (address, { symbol }, signal) => {
    assert.equal(address, url);
    signal.throwIfAborted();
    calls.push(symbol);
    await Promise.resolve();
    return { ...sample, symbol: symbol === 'BAD' ? 'OTHER' : symbol };
  };
  const port = t.mock.method(ProjectNetwork.prototype, 'get', (target, id, version, input, signal) => {
    assert.equal(id, 'stock');
    assert.equal(version, preview.version);
    return get(target.url, input, signal);
  });
  const agent = new Agent({ id: 'ada', model: new MockModelClient({ id: 'mock', generate: async () => ({ text: 'ok' }) }) });
  const workspace = new Workspace({ id: 'demo', path: root });
  city = new City({ downtown: fixture_downtown(), name: 'test', blocks: [new Stock(get)], agents: [agent], workspaces: [workspace], storage: new LocalStorageProvider(root) });
  await city.start();
  const session = await agent.sessions.create({ workspace });
  const site = { agent_id: agent.id, workspace, session_id: session.id, ...session_call_context(session), turn_id: 'turn' };
  const project = { name: 'stock', execution: 'isolated', files: { 'index.ts': stock } };
  const inputs = { quote: { symbol: 'AAPL' } };
  await assert.rejects(city.blocks.preview({ project, inputs }), /sample_missing/);
  const preview = await city.blocks.preview({ project, inputs, samples: { 'http.quote': sample } });
  assert.equal(preview.http.quote.url, url);
  assert.equal(preview.outputs.quote.data.cents, sample.cents);
  assert.equal(port.mock.callCount(), 0);
  await city.blocks.install({ project, approved_version: preview.version });
  for (const block of ['quotes', 'stock']) {
    const run = symbol => city.host.block_runtime.run_action({ block, action: 'quote', payload: { symbol }, site });
    const results = await Promise.all(['AAPL', 'MSFT'].map(run));
    assert.deepEqual(results.map(result => result.data?.symbol), ['AAPL', 'MSFT'], JSON.stringify(results));
    assert.equal((await run('BAD')).success, false);
    assert.equal((await run('!')).success, false);
  }
  assert.equal(calls.length, 6);
  assert.equal(port.mock.callCount(), 3);
});

test('Block：嵌套对象、数组与可选字段在输入输出两侧都严格校验', async t => {
  const root = await mkdtemp(join(tmpdir(), 'block-shape-'));
  const city = new City({ downtown: fixture_downtown(), name: 'shape', storage: new LocalStorageProvider(root) });
  t.after(async () => { await city.close(); await rm(root, { recursive: true, force: true }); });
  await city.start();
  const source = `import { Block, action } from '@downcity/city/block';
    interface Item { symbol: string; market?: string }
    type Filter = { items: Item[] };
    export default class Lookup extends Block {
      @action() async select(filter: Filter, limit?: number): Promise<Item[]> {
        return filter.items.slice(0, limit);
      }
    }`;
  const preview = (items, text = source) => city.blocks.preview({
    project: { name: 'lookup', execution: 'isolated', files: { 'index.ts': text } }, inputs: { select: { filter: { items } } },
  });
  const items = [{ symbol: 'AAPL' }, { symbol: 'MSFT', market: 'US' }];
  assert.deepEqual((await preview(items)).outputs.select.data, items);
  await assert.rejects(preview([{ symbol: 'AAPL', extra: true }]), /unrecognized_keys/);
  await assert.rejects(preview([{ symbol: 'AAPL', market: 1 }]), /invalid_type/);
  await assert.rejects(preview(items, source.replace('filter.items.slice(0, limit)', '[{symbol: 1}] as any')), /invalid_type/);
  assert.throws(() => build_block('lookup', source.replace('market?: string', 'market?: Item')), /shape_limit/);
  assert.throws(() => build_block('lookup', source.replace('@action()', '@action({http:"https://market.example.com/quote"})')), /query_scalar_required/);
});
