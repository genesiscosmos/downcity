import { CityClient } from '../../client/bin/index.js';
import { local_status, ensure_local_city, shutdown_local_city } from '../bin/local/index.js';
/** 通过发布入口验证进程内、HTTP 和本地独立进程的所有权与隔离。 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { AgentMainWorkspaces, local, ResourceStore, ResourceCoordinator, ResourceService, RootLease,
  ManagementChannel, MANAGEMENT_VERSION, get_root_identity } from '@downcity/city/local';
import { Agent, City, Workspace, register_city_host, unregister_city_host } from '@downcity/city';
import { MockModelClient } from '../../agent/scripts/ModelClientMock.mjs';

import { Downtown } from '@downcity/downtown';

function fixture_owner(t, options) {
  const downtown = new Downtown({ url: 'https://fixture.invalid', fetch: async () => { throw Error('Unexpected model request'); } });
  const owner = new City({ ...options, downtown });
  t.after(async () => { await owner.stop(); await downtown.dispose(); });
  return owner;
}

async function reserve_port() {
  const server = createServer();
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

test('拒绝歧义来源、非法地址和本机凭据', () => {
  for (const input of [{}, null, { root: '/tmp' }, { name: ' ' }, { endpoint: '' },
    { name: 'a', endpoint: '~/a' }, { endpoint: '~/a', agents: [] }, { endpoint: '~/a', token: 'token' },
    { endpoint: 'ftp://example.org' }, { endpoint: 'https://a:b@example.org' }]) {
    assert.throws(() => new City(input));
    if (input === null || Object.keys(input).length) assert.throws(() => new CityClient(input));
  }
});

test('HTTP 客户端读取自建实例的授权目录，断开后创建者仍可访问', async t => {
  let allowed = true;
  let agent_checks = 0;
  const owner = fixture_owner(t, { name: 'demo', agents: [new Agent({ id: 'alice' })], runtime: {
    http: { authorize_agent: ({ request }) => { agent_checks++; return allowed && request.headers.get('authorization') === 'Bearer test'; } },
  } });
  t.after(() => owner.close());
  assert.equal(owner.name, 'demo');
  assert.equal((await owner.status()).state, 'offline');
  await Promise.all([owner.start(), owner.start()]);
  const server = await owner.http({ port: await reserve_port() });
  const endpoint = server.binding().url;
  const reader_client = new CityClient({ endpoint, token: 'test' });
  const guest_client = new CityClient({ endpoint });
  t.after(() => Promise.all([reader_client.close(), guest_client.close()]));
  const [reader, guest] = await Promise.all([reader_client.city(), guest_client.city()]);
  assert.equal(agent_checks, 0); // 连接不遍历 Agent。
  assert.deepEqual(await guest.agents.list(), []);
  assert.ok(agent_checks > 0);
  assert.deepEqual(await reader.agents.list(), await owner.agents.list());
  assert.equal((await reader.agents.get('alice')).id, 'alice');
  assert.equal(await reader.agents.get('unknown'), null);
  await assert.rejects(reader.workspaces.list(), { code: 'capability_missing' });
  allowed = false;
  assert.deepEqual(await reader.agents.list(), []);
  assert.equal(await reader.agents.get('alice'), null);
  allowed = true;
  assert.equal((await reader.agents.get('alice')).id, 'alice');
  assert.equal('host' in reader, false);
  assert.equal('stop' in reader, false);
  await reader_client.close();
  await assert.rejects(reader_client.city(), /closed/);
  assert.equal((await owner.agents.list()).length, 1);
});

test('Session references defer resolution, read once and recheck access', async t => {
  let allowed = true;
  const owner = fixture_owner(t, { name: 'refs', agents: [new Agent({ id: 'alice' })], runtime: {
    http: { authorize_agent: () => allowed },
  } });
  t.after(() => owner.close());
  await owner.start();
  const unknown = owner.agents.ref('missing').sessions.ref('unused');
  await assert.rejects(unknown.messages(), { code: 'resource_not_found' });
  const chat = await owner.agents.ref('alice').sessions.create();
  const page = await owner.agents.ref('alice').sessions.ref(chat.id).messages({ limit: 1 });
  const server = await owner.http({ port: await reserve_port() });
  const reader_client = new CityClient({ endpoint: server.binding().url });
  t.after(() => reader_client.close());
  const reader = await reader_client.city();
  const requests = [];
  const send = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    assert.equal(url.pathname, '/rpc');
    assert.equal(init.method, 'POST');
    requests.push(JSON.parse(decodeURIComponent(init.headers.get('X-Downcity-Rpc'))));
    return send(input, init);
  });
  const ref = reader.agents.ref('alice').sessions.ref(chat.id);
  assert.equal(requests.length, 0);
  assert.deepEqual(await ref.messages({ limit: 1 }), page);
  assert.equal(requests.length, 1);
  const { resource, id, method, args } = requests[0];
  assert.deepEqual([resource, id, method, args.params.session_id], ['sessions', 'alice', 'messages', chat.id]);
  assert.equal(new URLSearchParams(args.query).get('limit'), '1');
  assert.equal(new URLSearchParams(args.query).get('type'), 'chat');
  allowed = false;
  await assert.rejects(ref.messages(), { status: 404 });
  allowed = true;
  assert.deepEqual(await ref.messages({ limit: 1 }), page);
  await reader_client.close();
  await assert.rejects(ref.messages(), /closed/);
  assert.equal(requests.length, 3);
});

test('默认和显式路径并发启动只持有一个进程，断开、停止和重启相互独立', { timeout: 20000 }, async t => {
  const base = await mkdtemp(join(tmpdir(), 'city-sdk-'));
  const endpoint = join(base, 'local data');
  const previous = process.env.DC_PLATFORM_ROOT;
  process.env.DC_PLATFORM_ROOT = endpoint;
  const first_client = new CityClient();
  if (previous === undefined) delete process.env.DC_PLATFORM_ROOT;
  else process.env.DC_PLATFORM_ROOT = previous;
  const second_client = new CityClient({ endpoint });
  t.after(async () => {
    await Promise.all([first_client.close(), second_client.close()]);
    const current = await local_status(endpoint);
    if (current.state === 'ready') await shutdown_local_city(endpoint, current.instance_id);
    await rm(base, { recursive: true, force: true });
  });
  assert.deepEqual(await local_status(endpoint), { state: 'offline' });
  await assert.rejects(first_client.city(), { code: 'host_offline' });
  await assert.rejects(access(endpoint), { code: 'ENOENT' });
  await Promise.all([ensure_local_city(endpoint), ensure_local_city(endpoint)]);
  const [first, second] = await Promise.all([first_client.city(), second_client.city()]);
  assert.equal(await first_client.city(), first);
  const status = await local_status(endpoint);
  assert.notEqual(status.pid, process.pid);
  assert.equal(status.state, 'ready');
  assert.deepEqual(await local_status(endpoint), status);
  assert.deepEqual(await first.workspaces.list(), []);
  assert.ok((await second.blocks.list()).length > 0);
  const alice = await first.agents.create({ name: 'Alice', id: 'alice' });
  const chat = await alice.sessions.create();
  const peer = await second.agents.get('alice');
  assert.equal((await peer.sessions.list()).items[0].id, chat.id);
  const lazy = second.agents.ref('alice').sessions.ref(chat.id);
  assert.deepEqual((await lazy.messages()).items, []);
  const copy = await peer.sessions.get(chat.id);
  assert.deepEqual((await copy.messages()).items, []);
  assert.equal((await copy.stop()).stopped, false);
  const disconnected = Promise.withResolvers();
  await copy.watch(() => {}, disconnected.resolve);
  await assert.rejects(chat.send('你好'), /model/);
  assert.equal((await first.agents.get('alice')).name, 'Alice');
  await first_client.close();
  await assert.rejects(chat.messages(), /closed/);
  await assert.rejects(alice.sessions.list(), /closed/);
  assert.equal((await second.agents.list()).length, 1);
  await shutdown_local_city(endpoint, status.instance_id);
  assert.equal((await disconnected.promise).code, 'host_unreachable');
  const next_client = new CityClient({ endpoint });
  assert.equal((await local_status(endpoint)).state, 'offline');
  await ensure_local_city(endpoint);
  const next = await next_client.city();
  assert.notEqual((await local_status(endpoint)).instance_id, status.instance_id);
  assert.equal((await next.agents.get('alice')).name, 'Alice');
  await next_client.close();
  await shutdown_local_city(endpoint, (await local_status(endpoint)).instance_id);
});

/** 发送方释放后才允许模型返回，确保完成事件来自宿主。 */
async function verify_execution(sender, observer, release) {
  const agent = await (await sender.city()).agents.get('writer');
  const session = await agent.sessions.create();
  const reader = await observer.agents.get('writer');
  const copy = await reader.sessions.get(session.id);
  const done = Promise.withResolvers();
  const unwatch = await copy.watch(event => {
    if (event.variant === 'turn' && event.type === 'finish') done.resolve(event);
  }, done.reject);
  try {
    const receipt = await session.send('请继续');
    await sender.close();
    release();
    const result = await done.promise;
    assert.equal(result.turn_id, receipt.turn_id);
    assert.equal(result.status, 'completed');
    assert.match(JSON.stringify((await copy.messages()).items), /任务完成/);
    assert.equal((await reader.sessions.list()).items[0].id, session.id);
  } finally { unwatch(); }
}

test('HTTP 发送者退出后，自建 City 仍能订阅完成事件并读取历史', { timeout: 15000 }, async t => {
  const gate = Promise.withResolvers();
  const model = new MockModelClient({ generate: async () => { await gate.promise; return { text: '任务完成' }; } });
  const owner = fixture_owner(t, { name: 'demo', agents: [new Agent({ id: 'writer', model })] });
  const server = await owner.http({ port: await reserve_port() });
  const sender = new CityClient({ endpoint: server.binding().url });
  t.after(async () => { gate.resolve(); await sender.close(); await owner.close(); });
  await sender.city();
  await verify_execution(sender, owner, gate.resolve);
});

test('两个路径客户端共享执行实例，发送者断开不影响另一个客户端接收事件', { timeout: 15000 }, async t => {
  const endpoint = await mkdtemp(join(tmpdir(), 'city-events-'));
  const lease = RootLease.acquire_write(endpoint);
  const store = new ResourceStore(endpoint, true, false);
  const gate = Promise.withResolvers();
  const model = new MockModelClient({ generate: async () => { await gate.promise; return { text: '任务完成' }; } });
  store.agents.create({ agent_id: 'writer', name: 'Writer' });
  const owner = fixture_owner(t, { name: 'host', ...local(endpoint), agents: [new Agent({ id: 'writer', model })] });
  const sender = new CityClient({ endpoint });
  const observer = new CityClient({ endpoint });
  const main = new AgentMainWorkspaces(owner.host, endpoint, async config => new Workspace({ id: config.workspace_id, path: config.workspace_path }));
  const service = new ResourceService({ root_path: endpoint, agents: store.agents, workspaces: store.workspaces,
    coordinator: new ResourceCoordinator(), immutable: false, agent_references: async () => [],
    host: { city: owner.host, resolve_chat_workspace: id => main.require(id) } });
  const state = { owner: 'city', state: 'ready', instance_id: crypto.randomUUID(), pid: process.pid,
    started_at: new Date().toISOString(), management_version: MANAGEMENT_VERSION, root_identity: get_root_identity(endpoint) };
  let channel;
  t.after(async () => {
    gate.resolve();
    await Promise.all([sender.close(), observer.close()]);
    await channel?.close();
    await unregister_city_host(state.instance_id, endpoint);
    await service.dispose();
    await owner.close();
    store.database.close();
    lease.release();
    await rm(endpoint, { recursive: true, force: true });
  });
  await owner.start();
  channel = await ManagementChannel.listen(endpoint, state, service);
  await register_city_host({ ...state, management_endpoint: channel.endpoint }, endpoint);
  await Promise.all([sender.city(), observer.city()]);
  await verify_execution(sender, await observer.city(), gate.resolve);
});

test('HTTP 观察者按轮次停止自建 City 的执行，取消订阅和关闭连接均可重复', { timeout: 15000 }, async t => {
  const gate = Promise.withResolvers();
  const model = new MockModelClient({ generate: async () => { await gate.promise; return { text: '任务完成' }; } });
  const owner = fixture_owner(t, { name: 'demo', agents: [new Agent({ id: 'writer', model })] });
  const server = await owner.http({ port: await reserve_port() });
  const reader_client = new CityClient({ endpoint: server.binding().url });
  t.after(async () => { gate.resolve(); await reader_client.close(); await owner.close(); });
  const reader = await reader_client.city();
  const session = await (await owner.agents.get('writer')).sessions.create();
  const agent = await reader.agents.get('writer');
  assert.equal((await agent.sessions.list()).items[0].id, session.id);
  const copy = await agent.sessions.get(session.id);
  const started = Promise.withResolvers();
  const unsubscribe = await copy.watch(event => {
    if (event.variant === 'turn' && event.type === 'start') started.resolve(event.turn_id);
  }, started.reject);
  const { turn_id } = await session.send('开始');
  assert.equal(await started.promise, turn_id);
  assert.equal((await copy.stop(turn_id)).stopped, true);
  gate.resolve();
  unsubscribe();
  unsubscribe();
  await reader_client.close();
  await assert.rejects(copy.messages(), /closed/);
});
