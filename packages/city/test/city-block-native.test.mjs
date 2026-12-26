/** 原生工程：通过公开管理入口验证版本审批、生命周期、嵌套调用及隔离的模拟网络。 */
import { session_call_context } from '@downcity/type';
import { ProjectStore } from '../bin/block/projects/ProjectStore.js';
import { ProjectNetwork } from '../bin/block/projects/ProjectNetwork.js';
import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setImmediate as tick } from 'node:timers/promises';
import test from 'node:test';
import { Agent, City, LocalStorageProvider, Workspace } from '../bin/index.js';
import { MockModelClient } from '../../agent/scripts/ModelClientMock.mjs';


async function fixture(t, existing) {
  const root = existing ?? await mkdtemp(join(tmpdir(), 'native-city-'));
  const agents = ['ada', 'ben'].map(id => new Agent({ id, model: new MockModelClient({ id: 'mock', generate: async () => ({ text: 'ok' }) }) }));
  const city = new City({ name: 'lab', agents, storage: new LocalStorageProvider(root), workspaces: [new Workspace({ id: 'demo', path: root })] });
  t.after(async () => { await city.close(); if (!existing) await rm(root, { recursive: true, force: true }); });
  await city.start();
  return city;
}

test('原生快照：旧授权、源码或产物不匹配时不执行顶层代码', async t => {
  const city = await fixture(t);
  const marker = Symbol.for('lab.triage');
  t.after(() => { delete globalThis[marker]; });
  const project = { name: 'triage', execution: 'native', files: {
    'index.ts': `import {Block,action} from '@downcity/city/block'
      import { category } from './src/classify.js'
      Reflect.set(globalThis,Symbol.for('lab.triage'),true)
      export default class Triage extends Block {
        @action() classify(subject:string):'sales'|'skip' {return category(subject)}
      }`,
    'src/classify.ts': `import {basename} from 'node:path'
      export function category(subject:string){return basename(subject)==='Quote'?'sales':'skip'}`,
  } };
  await assert.rejects(city.blocks.preview({ project: { ...project, files: { 'index.ts': `import 'unlocked-package'` } } }), /native_dependency_unavailable/);
  const draft = await city.blocks.preview({ project });
  assert.equal(draft.static_only, true);
  assert.deepEqual(draft.imports, ['@downcity/city/block', 'node:path']);
  const approved_version = draft.version;
  const changed = { ...project, files: { ...project.files, 'src/classify.ts': project.files['src/classify.ts'] + ' ' } };
  await assert.rejects(city.blocks.install({ project: changed, approved_version }), /approval_mismatch/);
  await assert.rejects(city.blocks.install({ project, approved_version: 'a'.repeat(64) }), /preview_required|approval_mismatch/);
  assert.equal(globalThis[marker], undefined);
  await city.blocks.install({ project, approved_version });
  assert.equal(globalThis[marker], true);
  const result = await city.host.blocks.scope({ agent_id: 'ada', workspace_id: 'demo' }).run_action({
    block: 'triage', action: 'classify', payload: { subject: 'Quote' },
  });
  assert.equal(result.data, 'sales', JSON.stringify(result));
});

test('原生 Stock：宿主装配连接，移除时终止并丢弃迟到消息', { timeout: 15000 }, async t => {
  const city = await fixture(t);
  const source = await readFile(new URL('../examples/stock/feed.ts', import.meta.url), 'utf8');
  const project = { name: 'stock', execution: 'native', files: { 'index.ts': source } };
  const draft = await city.blocks.preview({ project });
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
  t.mock.method(ProjectNetwork.prototype, 'connect', network.connect);
  await city.blocks.install({ project, approved_version: draft.version });
  const block = city.host.blocks.get('stock');
  assert.deepEqual(await frame, [{ symbol: 'AAPL' }]);
  assert.equal(socket.binding.target.url, 'wss://market.example.com/quotes');
  assert.equal(socket.binding.version, draft.version);
  socket.push(1);
  await tick();
  assert.equal(block.quote().cents, 101);
  await city.blocks.remove({ id: 'stock', expected_version: draft.version, affected_rules: 0 });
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
  assert.equal(loop.error, 'block_action_cycle');
  assert.deepEqual(seen, ['ben']);
});


test('原生更新失败回滚、停用、恢复与重启只加载已批准快照', async t => {
  const root = await mkdtemp(join(tmpdir(), 'native-restore-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const city = await fixture(t, root);
  const make = body => ({ name: 'count', execution: 'native', files: { 'index.ts': `import {Block,action} from '@downcity/city/block'
    export default class Count extends Block {
      initialize(){${body}}
      @action({access:'read'}) value(){return 9}
    }` } });
  const project = make('');
  const old = await city.blocks.preview({ project: { name: 'count', execution: 'isolated', files: project.files }, inputs: {value:{}} });
  const { version } = await city.blocks.preview({ project });
  assert.notEqual(old.version, version);
  const saved = (await city.blocks.inspect({ id: 'count', version: old.version })).entries[0].project;
  assert.equal(saved.execution, 'isolated');
  assert.equal((await city.blocks.preview({ project: saved, inputs: {value:{}} })).version, old.version);
  await assert.rejects(city.blocks.install({ project, approved_version: old.version }), /approval_mismatch/);
  await city.blocks.install({ project, approved_version: version });
  const bad = make(`throw new Error('failed_start')`);
  const next = await city.blocks.preview({ project: bad });
  const change = { expected_version: version, affected_rules: 0 };
  await assert.rejects(city.blocks.update({ project: bad, approved_version: next.version, ...change }), /failed_start/);
  const good = make('void 1');
  const approved = await city.blocks.preview({ project: good });
  const update = { project: good, approved_version: approved.version, ...change };
  const failure = t.mock.method(ProjectStore.prototype, 'save', async () => { throw Error('save_failed'); });
  await assert.rejects(city.blocks.update(update), /save_failed/);
  failure.mock.restore();
  assert.equal(city.host.blocks.get('count').version, version);
  assert.equal(city.host.blocks.get('count').value(), 9);
  await city.blocks.disable({ id: 'count', ...change });
  assert.equal(city.host.blocks.get('count'), null);
  await city.blocks.enable({ id: 'count', approved_version: version });
  await city.blocks.update(update);
  await city.close();
  const restored = await fixture(t, root);
  assert.equal(restored.host.blocks.get('count').version, approved.version);
  await restored.blocks.remove({ id: 'count', ...change, expected_version: approved.version });
});

/** 只在临时 City 内构造 npm 缓存，真实 CLI 在断网模式下解析、安装及恢复。 */
test('原生 npm：依赖锁、延迟资源读取、重启与缺少缓存时拒绝加载', async t => {
  const { createRequire } = await import('node:module');
  const { mkdir, writeFile } = await import('node:fs/promises');
  const require = createRequire(import.meta.url);
  const bundled = createRequire(require.resolve('npm/package.json'));
  const tar = bundled('tar');
  const cacache = bundled('cacache');
  const root = await mkdtemp(join(tmpdir(), 'native-npm-'));
  const prior = process.env.npm_config_offline;
  process.env.npm_config_offline = 'true';
  t.after(async () => {
    if (prior === undefined) delete process.env.npm_config_offline;
    else process.env.npm_config_offline = prior;
    await rm(root, { recursive: true, force: true });
  });
  const cache = join(root, 'city', 'generated', 'npm-cache', '_cacache');
  const name = 'city-offline-fixture';
  const url = `https://registry.npmjs.org/${name}`;
  const pkg = { name, version: '1.0.0', type: 'module', main: 'index.js', types: 'index.d.ts' };
  await mkdir(join(root, 'package'));
  for (const [file, text] of Object.entries({
    'package.json': JSON.stringify(pkg),
    'index.js': `import {readFileSync} from 'node:fs'; export function label(){return readFileSync(new URL('./data.txt',import.meta.url),'utf8')}`,
    'index.d.ts': 'export declare function label(): string;',
    'data.txt': 'offline',
  })) await writeFile(join(root, 'package', file), text);
  const archive = await tar.create({ cwd: root, gzip: true }, ['package']).concat();
  const integrity = String(await cacache.put(cache, 'archive', archive));
  const dist = { integrity, tarball: `${url}/-/${name}-1.0.0.tgz` };
  await cacache.put(cache, `make-fetch-happen:request-cache:${url}`, JSON.stringify({
    name, 'dist-tags': { latest: '1.0.0' }, versions: { '1.0.0': { ...pkg, dist } },
  }), { metadata: { time: Date.now(), url, reqHeaders: { accept: 'application/json' }, resHeaders: { 'content-type': 'application/json' }, options: { compress: true } } });
  const city = await fixture(t, root);
  const project = { name: 'labels', execution: 'native', files: {
    'index.ts': `import {Block, action} from '@downcity/city/block'
      import {label} from 'city-offline-fixture'
      export default class Labels extends Block { @action() read(){return label()} }`,
    'package.json': JSON.stringify({ dependencies: { [name]: '^1.0.0' } }),
  } };
  for (const invalid of [{ dependencies: { [name]: 'file:../package' } }, { scripts: { install: 'ignored' }, dependencies: {} }]) {
    const files = { ...project.files, 'package.json': JSON.stringify(invalid) };
    await assert.rejects(city.blocks.preview({ project: { ...project, files } }), /native_dependency_invalid|unrecognized_keys/);
  }
  const draft = await city.blocks.preview({ project });
  assert.equal(draft.dependencies[`node_modules/${name}`], '1.0.0');
  await city.blocks.install({ project, approved_version: draft.version });
  assert.equal(city.host.blocks.get('labels').read(), 'offline');
  const bad = { ...project, files: { ...project.files,
    'index.ts': project.files['index.ts'].replace('@action()', `initialize(){throw Error('failed_start')} @action({access:'read'})`),
    'package.json': JSON.stringify({ dependencies: { [name]: '1.0.0' } }),
  } };
  const next = await city.blocks.preview({ project: bad });
  await assert.rejects(city.blocks.update({ project: bad, approved_version: next.version, expected_version: draft.version, affected_rules: 0 }), /failed_start/);
  assert.equal(city.host.blocks.get('labels').version, draft.version);
  assert.equal(city.host.blocks.get('labels').read(), 'offline');
  await city.close();
  const restored = await fixture(t, root);
  assert.equal(restored.host.blocks.get('labels').read(), 'offline');
  await restored.blocks.disable({ id: 'labels', expected_version: draft.version, affected_rules: 0 });
  await rm(cache, { recursive: true });
  await assert.rejects(restored.blocks.enable({ id: 'labels', approved_version: draft.version }), /native_dependency_cache_unavailable/);
});


/** 同一常驻实例同时服务两个调用者，每次借用的 City 句柄只在本次 Action 生效。 */
test('默认原生类：this.city 传递身份、拒绝过期调用并保留只读边界', async t => {
  const city = await fixture(t);
  const project = { name: 'relay', files: { 'index.ts': `
    import { Block, action } from '@downcity/city/block'
    export default class Relay extends Block {
      initialize() {}
      @action({access:'read'}) async ask(target:string, operation:string):Promise<string> {
        const blocks = this.city.blocks
        await Promise.resolve()
        const result = await blocks.run_action({block:target, action:operation})
        if (!result.success) return String(result.error)
        return String(result.data)
      }
      @action({access:'read'}) save():boolean {
        Reflect.set(globalThis,Symbol.for('relay.saved'),this.city.blocks.run_action)
        return true
      }
    }` } };
  const draft = await city.blocks.preview({ project });
  assert.equal(draft.execution, 'native');
  await city.blocks.install({ project, approved_version: draft.version });
  const entered = Promise.withResolvers();
  const resume = Promise.withResolvers();
  let available = true;
  let writes = 0;
  await city.host.blocks.add({ name: 'target', title: 'Target', description: 'Target',
    availability: () => ({ enabled: true, available, reasons: available ? [] : ['offline'] }),
    actions: {
      identity: { access: 'read', description: 'Identity', async execute({context}) {
        if (context.agent.id === 'ada') { entered.resolve(); await resume.promise; }
        return { success: true, data: context.agent.id };
      } },
      write: { access: 'write', description: 'Change', async execute() { writes++; return {success:true}; } },
    },
  });
  const call = (agent_id, operation, target = 'target') => city.host.block_runtime.run_action({
    block: 'relay', action: 'ask', payload: { target, operation }, site: { agent_id },
  });
  const first = call('ada', 'identity');
  try {
    await Promise.race([entered.promise, first.then(result => assert.fail(JSON.stringify(result)))]);
    assert.equal((await call('ben','identity')).data, 'ben');
  } finally { resume.resolve(); }
  assert.equal((await first).data, 'ada');
  assert.equal((await call('ada','write')).data, 'block_read_only');
  assert.equal(writes, 0);
  assert.equal((await call('ada','ask','relay')).data, 'block_action_cycle');
  available = false;
  assert.equal((await call('ben','identity')).data, 'offline');
  const key = Symbol.for('relay.saved');
  t.after(() => { delete globalThis[key]; });
  const saved = await city.host.block_runtime.run_action({ block:'relay', action:'save', payload:{}, site:{agent_id:'ada'} });
  assert.equal(saved.data, true);
  assert.throws(() => globalThis[key]({block:'target',action:'identity'}), /block_action_context_required/);
});

/** 调用方不声明目标的输入输出类型。预览从实际目录推断，运行时重新解析目标。 */
test('原生点调用：推断参数与结果，拒绝拼写错误，移除目标后不继续调用旧实例', async t => {
  const city = await fixture(t);
  const make = (name, body) => ({ name, files: { 'index.ts': `import {Block,action} from '@downcity/city/block'
    export default class Service extends Block { @action() ${body} }` } });
  const install = async project => {
    const { version } = await city.blocks.preview({ project });
    await city.blocks.install({ project, approved_version: version });
    return version;
  };
  const version = await install(make('calculator', 'add(a:number,b:number){return a+b}'));
  const billing = expression => make('billing', `async total(price:number,tax:number){ return this.city.blocks.${expression} }`);
  await assert.rejects(city.blocks.preview({ project: billing('calculator.add({a:price,b:"tax"})') }), /block_typecheck.*string.*number/s);
  await assert.rejects(city.blocks.preview({ project: billing('calculator.missing({})') }), /block_typecheck.*missing/s);
  await install(billing('calculator.add({a:price,b:tax})'));
  const total = () => city.host.blocks.scope({agent_id:'ada',workspace_id:'demo'}).run_action({
    block:'billing',action:'total',payload:{price:100,tax:8},
  });
  assert.equal((await total()).data,108);
  await city.blocks.remove({id:'calculator',expected_version:version,affected_rules:0});
  const failure = await total();
  assert.equal(failure.success,false);
  assert.match(failure.error,/calculator/);

  // 同一份源码换成隔离执行，调用方重新预览仍能推断数字，且已安装实例按名称解析新目标。
  const project = { ...make('calculator', 'add(a:number,b:number){return a+b}'), execution:'isolated' };
  const inputs = { add: { a:1,b:2 } };
  const preview = await city.blocks.preview({ project, inputs });
  await city.blocks.install({ project, approved_version:preview.version });
  await city.blocks.preview({ project:billing('calculator.add({a:price,b:tax})') });
  assert.match((await total()).error, /generated_work_session_required/);
  const agent = city.host.require_agent('ada');
  const workspace = city.host.require_workspace(agent.id, 'demo');
  const session = await agent.sessions.create({ workspace });
  const restored = await city.host.block_runtime.run_action({
    block:'billing', action:'total', payload:{price:100,tax:8},
    site:{agent_id:agent.id, workspace, session_id:session.id, ...session_call_context(session), turn_id:'turn'},
  });
  assert.equal(restored.success,true,restored.error);
  assert.equal(restored.data,108);
});
