/** 在临时数据根验证实际 SQLite 装配和本机管理查询，不开启服务或访问外部模型。 */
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
      for (const method of ['town.services', 'town.models']) {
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
    await assert.rejects(host.dispatch('town.services', { downtown_id: first.downtown_id }));
    await assert.rejects(host.dispatch('town.connection.add', { url: 'https://third.invalid' }), /fixed Downtown/);
    await assert.rejects(host.dispatch('town.connection.remove', { downtown_id: second.downtown_id }), /fixed Downtown/);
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
    await assert.rejects(binding.services.describe('first', 'private'), { code: 'town_connection_not_found' });
    await assert.rejects(binding.services.call({ downtown_id: 'second', service_id: 'private', action_id: 'invoke' }), { code: 'town_connection_not_found' });
    assert.deepEqual(paths, ['/v1/ai/models', '/v1/ai/models']);
  } finally { await cleanup.disposeAsync(); }
});
