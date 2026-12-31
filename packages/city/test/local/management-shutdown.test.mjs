/** 使用真实管理通道和独立数据根验证停机门禁、取消与登记顺序。 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { LocalHostClient, ManagementChannel, local_status, RootLease } from '@downcity/city/local';
import { SessionResources } from '../../bin/local/resources/SessionResources.js';
import { bind_session_operations } from '../../bin/local/resources/SessionOperations.js';
import { read_city_host_state } from '@downcity/city';

async function fixture(t, method, run) {
  const root = await mkdtemp(join(tmpdir(), 'city-stop-'));
  const lease = RootLease.acquire_write(root);
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  let stopped = false;
  const channel = await ManagementChannel.publish(root, { owner: 'city', instance_id: randomUUID() }, {
    available_methods: ['city.stop', method],
    async dispatch(name, input, signal) {
      if (name === 'city.stop') {
        stopped = true;
        return { accepted: true };
      }
      entered.resolve();
      return run(signal, release.promise);
    },
  });
  const client = await LocalHostClient.connect({ root_path: root });
  t.after(async () => {
    release.resolve();
    await client.close();
    await channel.unpublish();
    lease.release();
    await rm(root, { recursive: true, force: true });
  });
  return { root, client, channel, entered: entered.promise, release: release.resolve, stopped: () => stopped };
}

test('客户端断开仍保留已接受写入，超时拒绝停机，写入结束后可以重试', { timeout: 12000 }, async t => {
  let writes = 0;
  const host = await fixture(t, 'write', async (signal, release) => {
    assert.equal(signal, undefined);
    await release;
    return ++writes;
  });
  const controller = new AbortController();
  const request = host.client.call('write', {}, { abort_signal: controller.signal });
  await host.entered;
  controller.abort();
  await assert.rejects(request, { code: 'cancelled' });
  await assert.rejects(host.client.call('city.stop'), { code: 'resource_busy', retryable: true });
  assert.equal(host.stopped(), false);
  assert.equal((await local_status(host.root)).state, 'ready');
  host.release();
  assert.deepEqual(await host.client.call('city.stop'), { accepted: true });
  assert.equal(writes, 1);
  assert.equal(host.stopped(), true);
  await host.channel.close();
  assert.deepEqual(await local_status(host.root), { state: 'stopping' });
  await host.channel.unpublish();
  assert.equal(await read_city_host_state(host.root), null);
});

test('等待回执时停机保留已提交的请求和轮次身份', { timeout: 5000 }, async t => {
  const submitted = Promise.withResolvers();
  const sessions = new SessionResources({ host: {}, coordinator: { mutate: operation => operation() } });
  const finished = Promise.withResolvers();
  t.after(() => finished.resolve({ success: true }));
  t.mock.method(sessions, 'resolve_session', async () => ({ get: () => 'model', interactions: async () => [] }));
  const submit = t.mock.method(sessions, 'submit', async () => {
    submitted.resolve();
    return { id: 'turn', finished: finished.promise };
  });
  const send = new Map(bind_session_operations(sessions, true)).get('session.send');
  const host = await fixture(t, 'session.send', signal => send({
    agent: 'writer', session_id: 'test', request_id: 'request', message: 'hello',
  }, signal));
  const waiting = assert.rejects(host.client.call('session.send'), {
    code: 'runtime_closing', details: {
      accepted: true, completed: false, turn_id: 'turn', request_id: 'request', result: null,
      session_address: { agent_id: 'writer', session_id: 'test', type: 'work' },
    },
  });
  await submitted.promise;
  await host.client.call('city.stop');
  await waiting;
  assert.equal(submit.mock.callCount(), 1);
});

test('停机取消只读搜索，排空期间拒绝第二次停机和业务请求', { timeout: 5000 }, async t => {
  const cancelled = Promise.withResolvers();
  const host = await fixture(t, 'workspace.find_ssh_files', async (signal, release) => {
    signal.addEventListener('abort', cancelled.resolve, { once: true });
    await release;
    return [];
  });
  const search = host.client.call('workspace.find_ssh_files');
  await host.entered;
  const stop = host.client.call('city.stop');
  await cancelled.promise;
  await assert.rejects(host.client.call('city.stop'), { code: 'runtime_closing' });
  await assert.rejects(host.client.call('workspace.find_ssh_files'), { code: 'runtime_closing' });
  host.release();
  await search;
  assert.deepEqual(await stop, { accepted: true });
});
