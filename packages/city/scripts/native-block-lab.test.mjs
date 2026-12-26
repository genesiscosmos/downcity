/** 离线原生安装实验：临时 City、模拟批准与内存行情源。只使用仓库内固定样例。 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { BlockRegistry } from '../bin/block/core/BlockRegistry.js';
import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setImmediate as tick } from 'node:timers/promises';
import test from 'node:test';
import { Agent, City, LocalStorageProvider, Workspace } from '../bin/index.js';
import { MockModelClient } from '../../agent/scripts/ModelClientMock.mjs';
import { install, preview } from './native-block-lab.mjs';

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'native-city-'));
  const agents = ['ada', 'ben'].map(id => new Agent({ id, model: new MockModelClient({ id: 'mock', generate: async () => ({ text: 'ok' }) }) }));
  const city = new City({ name: 'lab', agents, storage: new LocalStorageProvider(root), workspaces: [new Workspace({ id: 'demo', path: root })] });
  t.after(async () => { await city.close(); await rm(root, { recursive: true, force: true }); });
  await city.start();
  return city;
}

test('原生快照：旧授权、源码或产物不匹配时不执行顶层代码', async t => {
  const city = await fixture(t);
  const marker = Symbol.for('lab.triage');
  t.after(() => { delete globalThis[marker]; });
  const draft = await preview(t, 'triage', `import {Block,action} from '@downcity/city/block'
    Reflect.set(globalThis,Symbol.for('lab.triage'),true)
    export default class Triage extends Block {
      @action() classify(subject:string):'sales'|'skip' {return subject==='Quote'?'sales':'skip'}
    }`);
  const approval = { execution: 'native', version: draft.version };
  await assert.rejects(install(t, city, draft, { ...approval, execution: 'worker' }), /approval_mismatch/);
  for (const field of ['name','source','esm']) {
    await assert.rejects(install(t, city, { ...draft, [field]: draft[field] + 'x' }, approval), /approval_mismatch/);
  }
  assert.equal(globalThis[marker], undefined);
  await install(t, city, draft, approval);
  assert.equal(globalThis[marker], true);
  const result = await city.host.blocks.scope({ agent_id: 'ada', workspace_id: 'demo' }).run_action({
    block: 'triage', action: 'classify', payload: { subject: 'Quote' },
  });
  assert.equal(result.data, 'sales', JSON.stringify(result));
});

test('原生 Stock：宿主装配连接，移除时终止并丢弃迟到消息', { timeout: 15000 }, async t => {
  const city = await fixture(t);
  const source = await readFile(new URL('../examples/stock/feed.ts', import.meta.url), 'utf8');
  const draft = await preview(t, 'stock', source);
  // 启动失败必须退出目录，允许同一份已批准快照重新装配。
  await assert.rejects(install(t, city, draft, { execution: 'native', version: draft.version }), /lab_network_missing/);
  assert.ok(!city.host.blocks.get('stock'));
  const socket = Object.assign(new EventEmitter(), {
    send(frame, done) { this.emit('frame', JSON.parse(frame)); done(); },
    terminate() { this.closed = true; },
    push(seq) { this.emit('message', JSON.stringify({ symbol:'AAPL', currency:'USD', cents:100 + seq, seq }), false); },
  });
  const frame = once(socket, 'frame');
  const network = { async connect(target, name, version, signal) {
    socket.binding = { target, name, version, signal };
    setImmediate(() => socket.emit('open'));
    return socket;
  } };
  const block = await install(t, city, draft, { execution: 'native', version: draft.version }, network);
  assert.deepEqual(await frame, [{ symbol: 'AAPL' }]);
  assert.equal(socket.binding.target.url, 'wss://market.example.com/quotes');
  assert.equal(socket.binding.version, draft.version);
  socket.push(1);
  await tick();
  assert.equal(block.quote().cents, 101);
  await city.host.blocks.remove('stock');
  assert.ok(socket.binding.signal.aborted && socket.closed);
  socket.push(2);
  await tick();
  assert.equal(block.quote().cents, 101);
});

/** 有界探针：最多执行三次，观测 Registry 是否已有重复调用保护，不制造无限递归。 */
test('调用上下文：两个 Agent 并发、嵌套调用、独立取消和有界回环', { timeout: 10000 }, async t => {
  const city = await fixture(t);
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const seen = [];
  const cancelled = Promise.withResolvers();
  const action = execute => ({ access: 'read', description: 'Probe', execute });
  const call = (agent_id, action, abort_signal) => city.host.block_runtime.run_action({
    block: 'probe', action, payload: {}, site: { agent_id, abort_signal },
  });
  await city.host.blocks.add({ name: 'probe', title: 'Probe', description: 'Probe', actions: {
    relay: action(({ context }) => context.city.blocks.run_action({ block: 'observer', action: 'who', payload: {} })),
    loop: action(async ({ context }) => {
      seen.push(context.agent.id);
      if (seen.length === 3) return { success: true, data: 'bounded' };
      return context.city.blocks.run_action({ block: 'probe', action: 'loop', payload: {} });
    }),
  } });
  await city.host.blocks.add({ name: 'observer', title: 'Observer', description: 'Observer', actions: {
    who: action(async ({ context }) => {
      const id = context.agent.id;
      if (id === 'ada') {
        context.call.abort_signal.addEventListener('abort', () => cancelled.resolve(id), { once: true });
        entered.resolve();
        await release.promise;
      }
      return { success: true, data: context.agent.id };
    }),
  } });
  // 只对本测试临时安装调度探针，兄弟调用各自继承不可变路径，不共享全局忙碌标记。
  const paths = new AsyncLocalStorage();
  const dispatch = BlockRegistry.prototype.run_action;
  t.mock.method(BlockRegistry.prototype, 'run_action', async function (request) {
    const path = paths.getStore() ?? [];
    const key = JSON.stringify([request.block.trim(), request.action.trim()]);
    if (path.includes(key)) return { success: false, error: 'lab_action_cycle' };
    return paths.run([...path, key], () => dispatch.call(this, request));
  });
  const controller = new AbortController();
  const first = call('ada', 'relay', controller.signal);
  try {
    await entered.promise;
    const other = await call('ben', 'relay');
    assert.equal(other.data, 'ben', JSON.stringify(other));
    controller.abort(Error('lab_cancelled'));
    assert.equal(await cancelled.promise, 'ada');
  } finally { release.resolve(); }
  assert.equal((await first).success, false);
  const loop = await call('ben', 'loop');
  assert.equal(loop.success, false);
  assert.equal(loop.error, 'lab_action_cycle');
  assert.deepEqual(seen, ['ben']);
});
