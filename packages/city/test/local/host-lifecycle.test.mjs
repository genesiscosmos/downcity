import { CityClient } from '../../../client/bin/index.js';
/** 本地宿主失败回滚、进程所有权与并发释放。只使用本测试的临时目录。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { City, read_city_host_state } from '@downcity/city';
import { start_local_host } from '@downcity/city/local/host';
import { RootLease } from '@downcity/city/local';

test('装配失败释放写租约，重试成功后只有宿主拥有关闭权', async t => {
  const root = await mkdtemp(join(tmpdir(), 'local-host-'));
  const previous = process.env.DC_PLATFORM_ROOT;
  process.env.DC_PLATFORM_ROOT = root;
  let runtime;
  t.after(async () => {
    if (previous === undefined) delete process.env.DC_PLATFORM_ROOT;
    else process.env.DC_PLATFORM_ROOT = previous;
    await runtime?.stop();
    await rm(root, { recursive: true, force: true });
  });
  const options = {
    create_builtin_block_registrations: () => [],
    read_block_agent_references: async () => [],
    read_block_configuration_agent_ids: () => [],
    create_sandbox_provider: () => assert.fail('不应创建项目'),
    shutdown: () => assert.fail('客户端断开不应请求退出'),
  };
  await assert.rejects(start_local_host({ ...options, create_builtin_block_registrations() { throw new Error('assembly failed'); } }), /assembly failed/);
  assert.equal(await read_city_host_state(root), null);
  RootLease.acquire_write(root).release();
  runtime = await start_local_host(options);
  const connection = new CityClient({ endpoint: root });
  const client = await connection.city();
  // Desktop 启动先订阅目录，再读取资源。关闭后旧视图不能重新订阅。
  const unsubscribe = await client.watch(() => {}, () => {}, true);
  assert.deepEqual(await client.agents.list(), []);
  unsubscribe();
  await connection.close();
  await assert.rejects(client.watch(() => {}, () => {}, true), { code: 'client_closed' });
  const state = await read_city_host_state(root);
  assert.equal(state.pid, process.pid);
  assert.equal(state.http_port, undefined);
  assert.equal(state.rpc_port, undefined);
  await assert.rejects(start_local_host(options), /already owns/);
  assert.equal(runtime.stop(), runtime.stop());
  await runtime.stop();
  assert.equal(await read_city_host_state(root), null);
  RootLease.acquire_write(root).release();
});
