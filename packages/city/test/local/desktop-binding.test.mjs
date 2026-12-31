/** 在临时数据根验证实际 SQLite 装配和本机管理查询，不开启服务或访问外部模型。 */
import { desktop_model_catalog } from '../../bin/local/runtime/DesktopModelCatalog.js';
import { create_local_agent_model } from '../../bin/local/runtime/AgentAssembly.js';
import { prepare_channel_migration } from '../../bin/local/runtime/ChannelMigration.js';
import { format_model_source, parse_model_source } from '@downcity/type';
import { TownImageJobRepository } from '../../bin/local/repositories/TownImageJobRepository.js';
import { Downtown } from "@downcity/downtown";
import { DowntownServices } from "../../bin/city/runtime/DowntownServices.js";
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { open_runtime_data } from '../../bin/local/runtime/LocalData.js';
import { migrate_desktop_deployment } from '../../bin/local/runtime/DesktopDeployment.js';
import { LocalTownHost } from '../../bin/local/runtime/LocalTownHost.js';

test('Desktop 的服务和模型共享同一内置实例，刷新或重新打开不改变身份', async t => {
  const root = await mkdtemp(join(tmpdir(), 'city-binding-'));
  t.after(() => rm(root, { force: true, recursive: true }));
  await writeFile(join(root, 'desktop-models.request'), '', { mode: 0o600 });
  let id;
  for (let attempt = 0; attempt < 2; attempt++) {
    const cleanup = new AsyncDisposableStack();
    try {
      const data = await open_runtime_data(root);
      cleanup.defer(data.close);
      await migrate_desktop_deployment(data);
      const host = new LocalTownHost(data);
      cleanup.defer(() => host.dispose());
      const binding = await host.open();
      cleanup.defer(() => binding.close());
      cleanup.defer(() => host.close_responses());
      id ??= data.settings.get('desktop.model_deployment').downtown_id;
      assert.match(id, /^local:/);
      await host.local.refresh_desktop();
      for (const method of ['downtown.services', 'downtown.models']) {
        const result = await host.dispatch(method, { refresh: true });
        assert.deepEqual(result.sources.map(s => [s.downtown_id, s.status]), [[id, 'available']]);
        await assert.rejects(host.dispatch(method, { downtown_id: 'other' }));
      }
      assert.deepEqual((await binding.services.list()).sources.map(s => s.downtown_id), [id]);
      await assert.rejects(host.open(), /already_open/);
    } finally { await cleanup.disposeAsync(); }
  }
});

/** 独立宿主测试使用临时库，仅登记无网络客户端，观察实际读取了哪些来源。 */
async function isolated_root(t) {
  for (const key of ['DOWNCITY_DOWNTOWN_ID', 'DOWNCITY_DOWNTOWN_URL', 'DOWNCITY_USER_TOKEN']) {
    const prior = process.env[key];
    delete process.env[key];
    t.after(() => { if (prior === undefined) delete process.env[key]; else process.env[key] = prior; });
  }
  const root = await mkdtemp(join(tmpdir(), 'city-target-'));
  const data = await open_runtime_data(root);
  t.after(async () => { await data.close(); await rm(root, { force: true, recursive: true }); });
  return data;
}

test('未配置目标的本机根首次创建内置部署，离线再打开复用同一身份', async t => {
  const data = await isolated_root(t);
  let id;
  for (let i = 0; i < 2; i++) {
    const host = new LocalTownHost(data);
    const binding = await host.open();
    try {
      id ??= data.settings.get('desktop.model_deployment').downtown_id;
      assert.deepEqual((await binding.models.list()).sources.map(s => s.downtown_id), [id]);
    } finally { await binding.close(); await host.dispose(); }
  }
});

test('多个候选只允许明确指定一个，未选择和已停用目标不读取凭据', async t => {
  const data = await isolated_root(t);
  const repo = data.town_connections;
  const first = repo.add({ url: 'https://first.invalid' });
  const second = repo.add({ url: 'https://second.invalid' });
  const seen = [];
  repo.credentials = id => { seen.push(id); return null; };
  assert.throws(() => new LocalTownHost(data), /DOWNCITY_DOWNTOWN_ID/);
  process.env.DOWNCITY_DOWNTOWN_ID = 'missing';
  assert.throws(() => new LocalTownHost(data), /unavailable/);
  assert.deepEqual(seen, []);
  process.env.DOWNCITY_DOWNTOWN_ID = second.downtown_id;
  const host = new LocalTownHost(data);
  const binding = await host.open();
  try {
    assert.deepEqual(seen, [second.downtown_id]);
    assert.deepEqual(host.require_sources().list().map(s => s.downtown_id), [second.downtown_id]);
    await assert.rejects(host.dispatch('downtown.services', { downtown_id: first.downtown_id }));
    const listed = await host.dispatch('model_imports.connections.list', { include_removed: true });
    assert.deepEqual(listed.items.map(item => item.downtown_id), [second.downtown_id]);
    await assert.rejects(host.dispatch('model_imports.connections.rename', { downtown_id: first.downtown_id, name: 'other' }), /fixed Downtown/);
    assert.equal(repo.get(first.downtown_id).revision, first.revision);
    await assert.rejects(host.dispatch('model_imports.connections.add', { url: 'https://third.invalid' }), /fixed Downtown/);
    await assert.rejects(host.dispatch('model_imports.connections.remove', { downtown_id: second.downtown_id }), /fixed Downtown/);
    assert.equal(repo.list().length, 2);
  } finally { await binding.close(); await host.dispose(); }
  repo.remove(second.downtown_id, second.revision);
  assert.throws(() => new LocalTownHost(data), /unavailable/);
  assert.deepEqual(seen, [second.downtown_id]);
});

test('两个远端导入同名模型只发布模型，不向上游查询或转发服务', async t => {
  const data = await isolated_root(t);
  const cleanup = new AsyncDisposableStack();
  const paths = [];
  try {
    const clients = ['first', 'second'].map(id => {
      const client = new Downtown({ id, url: `https://${id}.invalid`, user_token: 'fixture',
        fetch: async url => {
          paths.push(new URL(url).pathname);
          return Response.json({ items: [{ id: 'same', name: 'Same', model_type: 'language',
            description: '', modalities: ['stream'], tags: [], meta: {} }] });
        },
      });
      cleanup.defer(() => client.dispose());
      return client;
    });
    const host = new LocalTownHost(data);
    cleanup.defer(() => host.dispose());
    const binding = await host.open();
    cleanup.defer(() => binding.close());
    cleanup.defer(() => host.close_responses());
    const imports = host.require_sources();
    for (const client of clients) imports.add(client.id, client, { auth_scope_id: `account-${client.id}` });
    assert.equal('services' in imports, false);
    assert.throws(() => new DowntownServices(imports), { code: 'downtown_binding_required' });
    await host.local.refresh_desktop();
    const id = data.settings.get('desktop.model_deployment').downtown_id;
    const models = await binding.models.list();
    assert.deepEqual(models.items.map(item => item.source_id), [id, id]);
    assert.equal(new Set(models.items.map(item => item.id)).size, 2);
    assert.deepEqual((await binding.services.list()).sources.map(item => item.downtown_id), [id]);
    // 本机调用无需地址；后续读取仍核验宿主返回的目标和租约，拒绝跨来源读取。
    const request_id = crypto.randomUUID();
    const opened = await host.dispatch('downtown.call.open', { request_id, service_id: 'ai', action_id: 'models' });
    assert.equal(opened.downtown_id, id);
    const lease = { request_id, handle: opened.handle, downtown_id: id };
    await assert.rejects(host.dispatch('downtown.call.next', { ...lease, downtown_id: 'first' }));
    const parts = [];
    for (;;) {
      const chunk = await host.dispatch('downtown.call.next', lease);
      if (chunk.done) break;
      parts.push(Buffer.from(chunk.data, 'base64'));
    }
    assert.equal(JSON.parse(Buffer.concat(parts).toString()).items.length, 2);
    await assert.rejects(host.dispatch('downtown.call.next', lease), { code: 'response_expired' });
    await assert.rejects(binding.services.describe('first', 'private'), { code: 'town_connection_not_found' });
    await assert.rejects(binding.services.call({ downtown_id: 'second', service_id: 'private', action_id: 'invoke' }), { code: 'town_connection_not_found' });
    assert.deepEqual(paths, ['/v1/ai/models', '/v1/ai/models']);
  } finally { await cleanup.disposeAsync(); }
});


test('Desktop 首次迁移保留绑定和原图片任务，孤立登记仅手动启用且重开不再停用', async t => {
  const data = await isolated_root(t);
  const repo = data.town_connections;
  const [unused, bound, image, disabled] = ['unused', 'bound', 'image', 'disabled'].map(name => {
    const entry = repo.add({ url: `https://${name}.invalid:12314` });
    return repo.save_account(entry.downtown_id, { user_id: name, user_token: 'fixture', session_id: name });
  });
  repo.remove(disabled.downtown_id);
  const ref = item => ({ downtown: item.downtown_id, id: 'same' });
  data.settings.set('city.models', { chat: { source: format_model_source(ref(bound)), binding_id: bound.auth_scope_id } });
  data.settings.set('desktop.recent-successful-models', [ref(unused)]);
  const jobs = new TownImageJobRepository(data.database);
  const origin = { job_id: `town_image_${crypto.randomUUID()}`, downtown_id: image.downtown_id, model: ref(image),
    auth_scope_id: image.auth_scope_id, endpoint_url: image.url, created_at: new Date().toISOString(), state: 'submitted', original_job_id: 'upstream' };
  await jobs.put(origin);
  await writeFile(join(data.root_path, 'desktop-models.request'), '', { mode: 0o600 });
  await migrate_desktop_deployment(data);
  assert.deepEqual(new Set(repo.list().map(item => item.downtown_id)), new Set([bound.downtown_id, image.downtown_id]));
  assert.equal(repo.credentials(unused.downtown_id), null);
  assert.deepEqual(await jobs.get(origin.job_id), origin);
  repo.restore(unused.downtown_id);
  await migrate_desktop_deployment(data);
  assert.equal(repo.credentials(unused.downtown_id).auth_scope_id, unused.auth_scope_id);
  assert.equal(repo.get(disabled.downtown_id).status, 'removed');
});

test('未绑定的旧配置保留渠道、推理参数和会话继承，缺失的来源不按同名模型替换', async t => {
  const data = await isolated_root(t);
  const remote = data.town_connections.add({ url: 'https://test.invalid' });
  const model = { downtown: remote.downtown_id, id: 'same' };
  const source = format_model_source(model);
  data.settings.set('city.models', { chat: { source } });
  await writeFile(join(data.root_path, 'desktop-models.request'), '');
  await migrate_desktop_deployment(data);
  assert.equal(data.town_connections.list().length, 1);
  const target = data.settings.get('desktop.model_deployment').downtown_id;
  const migration = prepare_channel_migration(target, [], [remote]);
  const next = data.settings.get('city.models').chat;
  assert.equal(parse_model_source(next.source).downtown, target);
  assert.equal(next.binding_id, undefined);
  const params = { reasoning_effort: 'high' };
  assert.deepEqual(migration.execution({ model, ...params }).models.chat, { ...next, params });
  assert.deepEqual(migration.session({ config: { source, params }, binding_id: null }),
    { config: { source: next.source, params }, binding_id: null });
  const inherited = { config: { source: '@agent' }, binding_id: null };
  assert.deepEqual(migration.session(inherited), inherited);
  const absent = { downtown: 'gone', id: 'same' };
  assert.deepEqual(migration.reference(absent), absent);
});

test('同一模型切号后未绑定配置使用新授权，显式绑定与旧请求拒绝换号，离线时仍可恢复', async t => {
  const data = await isolated_root(t);
  const calls = [];
  const service = account => new Downtown({ url: 'https://test.invalid', user_token: 'fixture', fetch: async (url, init) => {
    if (new URL(url).pathname === '/v1/ai/models') return Response.json({ items: [{ id: 'same', name: 'Same',
      model_type: 'language', description: '', modalities: ['stream'], tags: [], meta: {},
      reasoning: { efforts: [{ id: 'high', name: 'High' }] } }] });
    const body = JSON.parse(init.body);
    calls.push([account, body.model_id, body.call.reasoning?.effort]);
    const events = [{ type: 'model_start', request_id: 'fixture', model_id: 'same' },
      { type: 'model_usage', usage: { input_tokens: 0, output_tokens: 0, total_tokens: 0 } },
      { type: 'model_finish', finish_reason: 'stop' }];
    return new Response(events.map(event => `data: ${JSON.stringify({ protocol_version: 1, event })}\n\n`).join(''),
      { headers: { 'content-type': 'text/event-stream' } });
  } });
  const a = service('a'), b = service('b');
  const host = new LocalTownHost(data);
  const runtime = await host.open();
  try {
    const target = data.settings.get('desktop.model_deployment').downtown_id;
    const migration = prepare_channel_migration(target, [], [{ downtown_id: 'origin', source: 'remote' }]);
    const source = format_model_source({ downtown: 'origin', id: 'same' });
    const selected = migration.models({ chat: { source, binding_id: 'a' } }).chat;
    const model = parse_model_source(selected.source);
    const follow = create_local_agent_model({ execution: { model, reasoning_effort: 'high' } }, runtime);
    const fixed = create_local_agent_model({ execution: { model, binding_id: selected.binding_id } }, runtime);
    assert.equal(follow.binding_id, undefined);
    assert.equal(fixed.binding_id, 'a');
    await assert.rejects(follow.resolve(), { code: 'town_model_not_found' });
    const imports = host.require_sources();
    imports.add('origin', a, { auth_scope_id: 'a' });
    await host.local.refresh_desktop();
    const old = await fixed.resolve();
    const call = { messages: [{ role: 'user', content: [{ type: 'text', text: 'Hello' }] }] };
    const run = async () => {
      const events = await Array.fromAsync(await follow.stream(call));
      assert.equal(events.at(-1)?.type, 'model_finish');
    };
    await run();
    await imports.replace('origin', { client: b, auth_scope_id: 'b' });
    await host.local.refresh_desktop();
    const changed = { code: 'town_model_identity_confirmation_required' };
    await assert.rejects(fixed.resolve(), changed);
    await assert.rejects(old.stream(call), changed);
    await run();
    assert.deepEqual(calls, [['a', 'same', 'high'], ['b', 'same', 'high']]);
  } finally { await runtime.close(); await host.dispose(); await a.dispose(); await b.dispose(); }
});

test('恢复本地模型目录无需解锁钥匙串，显式保存仍校验密钥', async () => {
  const channel = { id: crypto.randomUUID(), protocol: 'completions', enabled: true, base_url: 'https://test.invalid',
    models: [{ id: crypto.randomUUID(), name: 'Test', upstream_model: 'test' }], sealed_key: 'fixture' };
  let reads = 0;
  const store = { async get() { reads++; throw Error('locked'); } };
  const catalog = required => desktop_model_catalog([channel], store, async () => {}, {}, [], required);
  assert.equal((await catalog([])).models.length, 1);
  assert.equal(reads, 0);
  assert.deepEqual((await catalog([channel.id])).unavailable, [channel.id]);
  assert.equal(reads, 1);
});
