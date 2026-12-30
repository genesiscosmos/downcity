/** 原生工程：通过公开管理入口验证版本审批、生命周期、嵌套调用及隔离的模拟网络。 */
import { fixture_downtown } from "./helpers/FixtureDowntown.mjs";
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


async function fixture(t, existing, block_host) {
  const root = existing ?? await mkdtemp(join(tmpdir(), 'native-city-'));
  const agents = ['ada', 'ben'].map(id => new Agent({ id, model: new MockModelClient({ id: 'mock', generate: async () => ({ text: 'ok' }) }) }));
  const city = new City({ downtown: fixture_downtown(), name: 'lab', agents, block_host, storage: new LocalStorageProvider(root), workspaces: [new Workspace({ id: 'demo', path: root })] });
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
      private snapshot = ''
      async initialize(){
        const saved = await this.storage.get('account:work')
        this.snapshot = typeof saved === 'string' ? saved : ''
        ${body}
      }
      @action({access:'read'}) restored(){return this.snapshot}
      @action({access:'read'}) value(){return 9}
    }` } });
  const project = make('');
  const isolated = { 'index.ts': `import {Block,action} from '@downcity/city/block'
    export default class Count extends Block { @action() value(){return 9} }` };
  const old = await city.blocks.preview({ project: { name: 'count', execution: 'isolated', files: isolated }, inputs: {value:{}} });
  const { version } = await city.blocks.preview({ project });
  assert.notEqual(old.version, version);
  const saved = (await city.blocks.inspect({ id: 'count', version: old.version })).entries[0].project;
  assert.equal(saved.execution, 'isolated');
  assert.equal((await city.blocks.preview({ project: saved, inputs: {value:{}} })).version, old.version);
  await assert.rejects(city.blocks.install({ project, approved_version: old.version }), /approval_mismatch/);
  await city.blocks.install({ project, approved_version: version });
  const store = city.host.blocks.get('count').storage;
  await store.set('account:work', 'sales');
  await store.set('other', null);
  assert.equal(await store.get('other'), null);
  assert.equal(await store.delete('other'), true);
  assert.equal(await store.delete('other'), false);
  assert.equal(await store.get('other'), undefined);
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
  assert.equal(city.host.blocks.get('count').restored(), 'sales');
  await city.blocks.disable({ id: 'count', ...change });
  assert.equal(city.host.blocks.get('count'), null);
  await city.blocks.enable({ id: 'count', approved_version: version });
  assert.equal(city.host.blocks.get('count').restored(), 'sales');
  await city.blocks.update(update);
  assert.equal(city.host.blocks.get('count').restored(), 'sales');
  await city.close();
  const restored = await fixture(t, root);
  assert.equal(restored.host.blocks.get('count').version, approved.version);
  const current = restored.host.blocks.get('count');
  assert.equal(current.storage.path, store.path);
  assert.equal(current.restored(), 'sales');
  await restored.blocks.remove({ id: 'count', ...change, expected_version: approved.version });
  await restored.blocks.install({ project: good, approved_version: approved.version });
  const fresh = restored.host.blocks.get('count');
  assert.notEqual(fresh.storage.path, store.path);
  assert.equal(fresh.restored(), '');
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

test('原生 Node 全局类型与启动事件：既有订阅恢复，新订阅不回放', async t => {
  const root = await mkdtemp(join(tmpdir(), 'native-startup-'));
  let city = await fixture(t, root);
  t.after(async () => { await city.close(); await rm(root, { recursive: true, force: true }); });
  const make = body => ({ name: 'inbox', files: { 'index.ts': `
    import { Block, Event, event } from '@downcity/city/block'
    export default class Inbox extends Block {
      @event() readonly received = new Event<{value:number}>()
      async initialize() { ${body} }
    }` } });
  await assert.rejects(city.blocks.preview({ project: make('document.title') }), /document/);
  const project = make(`
    const value = Buffer.byteLength(process.version)
    if (!fetch || !WebSocket || !setInterval) throw Error('node globals missing')
    await this.received.emit({value},{id:'startup'})`);
  const draft = await city.blocks.preview({ project });
  await city.blocks.install({ project, approved_version: draft.version });
  const handlers = () => ['ada','ben'].map(id => city.host.require_agent(id).subscriptions);
  const source = `export default subscribe({name:'listen', description:'Startup', on:inbox.events.received(), execute({event}){return event.value}})`;
  for (const sub of handlers()) await sub.add(source, 'demo');
  for (const sub of handlers()) assert.deepEqual((await sub.get('listen')).runs, []);
  await city.close();
  city = await fixture(t, root);
  for (const sub of handlers()) {
    const { setTimeout: delay } = await import('node:timers/promises');
    for (let i = 0; i < 200 && (await sub.get('listen')).runs[0]?.status !== 'done'; i++) await delay(20);
    const row = await sub.get('listen');
    assert.deepEqual(row.runs.map(run => [run.occurrence, run.status]), [['startup', 'done']], JSON.stringify(row));
  }
});


test('原生凭据：模拟私密输入、按账号删除、拒绝回传与同名重装', async t => {
  const vaults = new Map();
  let cancel = false;
  const host = { secrets({ block_id, installation }) {
    assert.equal(block_id, 'mailbox');
    assert.ok(installation);
    const values = vaults.get(installation) ?? new Map();
    vaults.set(installation, values);
    return {
      async set(key, value) { values.set(key, value); },
      async get(key) { return values.get(key); },
      async delete(key) { return values.delete(key); },
    };
  } };
  const city = await fixture(t, undefined, host);
  const project = { name:'mailbox',files:{'index.ts':`import {Block,action} from '@downcity/city/block'
    export default class Mailbox extends Block {
      async initialize(){await this.secrets.get('work')}
      @action({access:'write'}) save(key:string){return this.interaction.secret({key,title:'Configure',question:'Enter credential'})}
      @action({access:'write'}) remove(key:string){return this.secrets.delete(key)}
      @action({access:'read'}) forbidden(key:string){return this.secrets.delete(key)}
      @action({access:'read'}) async present(key:string){return !!await this.secrets.get(key)}
      @action({access:'read'}) async accidental(key:string){return {value:await this.secrets.get(key) ?? ''}}
    }`}};
  const {version} = await city.blocks.preview({project});
  assert.equal(vaults.size,0);
  const install = () => city.blocks.install({project, approved_version:version});
  await install();
  const agent = city.host.require_agent('ada');
  const workspace = city.host.require_workspace(agent.id, 'demo');
  const session = await agent.sessions.create({workspace});
  const call = async (action,key='work',approved=true) => {
    const pending = city.host.block_runtime.run_action({block:'mailbox',action,payload:{key},site:{
      agent_id:agent.id,workspace,session_id:session.id,...session_call_context(session),turn_id:'turn',tool_call_id:crypto.randomUUID(),
      interactions:{approval:{request:async()=>({approved})},redact_secret_values:value=>value},
    }});
    if (action === 'save' && approved) {
      const api = city.blocks.interaction;
      let item;
      for (let n = 0; n < 200 && !item; n++) {
        await new Promise(resolve => setTimeout(resolve, 10));
        item = (await api.inbox()).confirmations.find(row => row.block_id === 'mailbox');
      }
      assert.equal(item?.question, 'Enter credential');
      const { interaction_id } = item;
      await assert.rejects(city.host.blocks.invoke('interaction','interaction.decide_confirmation',{interaction_id,outcome:'resolved'}));
      if (cancel) await api.cancel(interaction_id);
      else {
        const input = { interaction_id, response:{type:'question',outcome:'resolved',payload:{answers:[{question_id:'secret',value:'fixture-private-'+key}]}} };
        await api.submit_private(input);
        await assert.rejects(api.submit_private(input));
        assert.ok(!JSON.stringify(await api.get(interaction_id)).includes('fixture-private-'));
      }
    }
    const result = await pending;
    assert.ok(!JSON.stringify(result).includes('fixture-private-'));
    return result;
  };
  assert.equal((await call('save','work',false)).success,false);
  assert.equal((await call('present')).data,false);
  for(const key of ['work','home']) {
    const result = await call('save',key);
    assert.equal(result.data,true,result.error);
  }
  cancel=true;
  assert.equal((await call('save')).data,false);
  assert.equal((await call('forbidden')).success,false);
  assert.equal((await call('present')).data,true);
  assert.equal((await call('accidental')).success,false);
  assert.equal((await call('remove')).data,true);
  assert.equal((await call('present')).data,false);
  assert.equal((await call('present','home')).data,true);
  const old = city.host.blocks.get('mailbox').secrets;
  const change = {id:'mailbox',expected_version:version,affected_rules:0};
  await city.blocks.disable(change);
  await assert.rejects(old.get('home'));
  await city.blocks.enable({id:'mailbox',approved_version:version});
  assert.equal((await call('present','home')).data,true);
  await city.blocks.remove(change);
  await install();
  assert.equal((await call('present','home')).data,false);
  assert.equal(vaults.size,2);
});

test('实例目录与 City 共享公开查询；后台、并发 Action 和释放各自保留身份边界', async t => {
  const city = await fixture(t);
  const key = Symbol.for('owner.directory');
  t.after(() => { delete globalThis[key]; });
  const project = {name:'directoryprobe', files:{'index.ts':`import {Block,action} from '@downcity/city/block'
    export default class DirectoryProbe extends Block {
      async initialize(){
        const directory = this.city
        const agents = await directory.agents.list()
        Reflect.set(globalThis, Symbol.for('owner.directory'), {directory, agents, context:this.context})
      }
      @action({access:'read'}) async who(){
        const id = this.context?.agent?.id
        const agent = await this.city.agents.get(id ?? 'missing')
        Reflect.set(Reflect.get(globalThis,Symbol.for('owner.directory')),'borrowed',this.city.agents)
        return [id ?? '', agent?.id ?? '', this.context?.agent?.id ?? '']
      }
    }`}};
  const {version} = await city.blocks.preview({project});
  assert.equal(globalThis[key], undefined);
  await city.blocks.install({project,approved_version:version});
  const state = globalThis[key];
  assert.equal(state.context,undefined);
  assert.deepEqual(state.agents,await city.agents.list());
  assert.deepEqual(await state.directory.workspaces.list(),await city.workspaces.list());
  assert.equal(await state.directory.agents.get('missing'),null);
  assert.deepEqual((await state.directory.blocks.run_action({block:'directoryprobe',action:'who'})).data,['','','']);
  await Promise.all(['ada','ben'].map(async agent_id=>{
    const result=await city.host.block_runtime.run_action({block:'directoryprobe',action:'who',payload:{},site:{agent_id}});
    assert.deepEqual(result.data,[agent_id,agent_id,agent_id]);
  }));
  await assert.rejects(state.borrowed.list(),/block_action_context_required/);
  await city.blocks.disable({id:project.name,expected_version:version,affected_rules:0});
  await assert.rejects(state.directory.agents.list(),/block_city_unavailable/);
});

test('实例调用：来源由注册闭包绑定，拒绝写入与递归，来源停用时取消', {timeout:20000}, async t => {
  const city = await fixture(t);
  const ready = Promise.withResolvers();
  const key = Symbol.for('service.probe');
  globalThis[key] = {started:ready.resolve};
  t.after(()=>{delete globalThis[key]});
  async function install(name, body) {
    const project = {name,files:{'index.ts':`import { Block, action } from '@downcity/city/block'
      const state = Reflect.get(globalThis, Symbol.for('service.probe'))
      export default class Probe extends Block { ${body} }`}};
    const {version} = await city.blocks.preview({project});
    await city.blocks.install({project,approved_version:version});
    return version;
  }
  await install('provider', `
    initialize() {}
    @action({access:'read'}) who(){return this.context?.caller_block ?? 'missing'}
    @action({access:'write'}) write(){state.written=true;return true}
    @action({access:'read'}) async loop(){return (await this.city.blocks.run_action({block:'provider',action:'loop'})).error ?? ''}
    @action({access:'read'}) async wait_for_abort(){
      const signal = this.context!.abort_signal
      await new Promise<void>(resolve=>{signal.addEventListener('abort',()=>resolve(),{once:true});state.started()})
      return true
    }
  `);
  const version = await install('consumer', `
    async initialize(){state.blocks=this.city.blocks;state.id=await this.city.blocks.provider.who({})}
    @action({access:'read'}) status(){return true}
  `);
  const state=globalThis[key];
  assert.equal(state.id,'consumer');
  const call=action=>state.blocks.run_action({block:'provider',action,site:{caller_block:'other'}});
  assert.equal((await call('who')).data,'consumer');
  assert.equal((await call('write')).success,false);
  assert.equal(state.written,undefined);
  assert.equal((await call('loop')).data,'block_action_cycle');
  const pending=call('wait_for_abort');
  await ready.promise;
  await city.blocks.disable({id:'consumer',expected_version:version,affected_rules:0});
  assert.equal((await pending).success,false);
  assert.throws(()=>call('who'),/block_city_unavailable/);
});

test('Block Session：实例归属、运行时输入、重启恢复、旧引用和同名重装隔离',async t=>{
  const root=await mkdtemp(join(tmpdir(),'block-session-'));
  const key=Symbol.for('session.owner.probe');
  let city;
  t.after(async()=>{delete globalThis[key];await city?.close();await rm(root,{recursive:true,force:true})});
  city=await fixture(t,root);
  const project={name:'sessionprobe',files:{'index.ts':`import {Block,action} from '@downcity/city/block'
    export default class Probe extends Block {
      async initialize(){
        const agent = await this.city.agents.get('ada')
        if (!agent) throw Error('missing agent')
        if (this.city.blocks.interaction) throw Error('unexpected channel authority')
        Reflect.set(globalThis, Symbol.for('session.owner.probe'),agent.sessions)
      }
      @action({access:'read'}) async invalid(){
        const agent = await this.city.agents.get('ada')
        return (await agent!.sessions.create()).id
      }
    }`}};
  const {version}=await city.blocks.preview({project});
  await city.blocks.install({project,approved_version:version});
  const sessions=globalThis[key];
  const ordinary=await (await city.agents.get('ada')).sessions.create();
  await assert.rejects(sessions.get(ordinary.id),/block_session_not_owned/);
  await assert.rejects(sessions.create({kind:'channel'}),/block_session_kind_denied/);
  const invalid=await city.host.block_runtime.run_action({block:project.name,action:'invalid',payload:{},site:{agent_id:'ada'}});
  assert.equal(invalid.success,false);
  const session=await sessions.create();
  await assert.rejects(session.prompt({query:'fake',actor:{kind:'user',user_id:'fake'}}),/block_actor_denied/);
  const first=await session.prompt({query:'offline',request_id:'fixture-one'});
  assert.equal((await first.finished).success,true);
  const replay=await session.send('offline','fixture-one');
  assert.equal(first.turn_id,replay.turn_id);
  await city.close();
  await assert.rejects(session.send('late'),/released|unavailable/);
  await assert.rejects(first.stop(),/released|unavailable/);
  assert.throws(()=>first.subscribe(()=>{}),/released|unavailable/);
  city=await fixture(t,root);
  const reopened=await globalThis[key].get(session.id);
  assert.equal(reopened.id,session.id);
  await city.blocks.remove({id:project.name,expected_version:version,affected_rules:0});
  await city.blocks.install({project,approved_version:version});
  await assert.rejects(globalThis[key].get(session.id),/block_session_not_owned/);
});
