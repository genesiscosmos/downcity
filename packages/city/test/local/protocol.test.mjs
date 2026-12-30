import { CityClient } from '../../../client/bin/index.js';
/** 协议在业务请求之前判定；诊断和构建差异不应造成误启动或自动重放。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tmpdir } from 'node:os';
import { realpathSync } from 'node:fs';
import { once } from 'node:events';
import { WebSocketServer } from 'ws';
import { City } from '../../bin/index.js';
import { LocalHostClient, MANAGEMENT_VERSION, get_root_identity } from '../../bin/local/index.js';
import { runtime_identity } from '../../bin/city/rpc/Protocol.js';

const root_path = realpathSync(tmpdir());
const state = { instance_id: 'fixture', root_identity: get_root_identity(root_path), owner: 'city', pid: 100,
  state: 'ready', management_version: MANAGEMENT_VERSION, management_endpoint: 'fixture', capabilities: ['sdk.rpc'] };
function options(runtime) {
  return { root_path, transport: {
    discover: async () => state,
    request: async (_host, _root, method) => {
      assert.equal(method, 'handshake');
      return { ...state, runtime };
    },
  } };
}

test('legacy and incompatible hosts allow diagnostics but reject business calls', async () => {
  for (const runtime of [undefined, ...['protocol', 'session', 'interaction'].map(key => ({ ...runtime_identity, [key]: 99 }))]) {
    await assert.rejects(LocalHostClient.connect(options(runtime)), { code: 'protocol_incompatible' });
    const probe = await LocalHostClient.inspect(options(runtime));
    assert.equal(probe.runtime.compatible, false);
    await assert.rejects(probe.call('sdk.rpc'), { code: 'protocol_incompatible' });
    await probe.close();
  }
});

test('different builds with compatible contracts connect', async () => {
  const client = await LocalHostClient.connect(options({ ...runtime_identity, build_id: 'a'.repeat(64), version: '99.0.0' }));
  assert.equal(client.runtime.build_differs, true);
  assert.equal(client.runtime.compatible, true);
  await client.close();
});

test('missing WebSocket contract rejects before sending any RPC', async () => {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  let calls = 0;
  server.on('connection', peer => peer.on('message', () => calls++));
  await once(server, 'listening');
  const city = new CityClient({ endpoint: `http://127.0.0.1:${server.address().port}` });
  try { await assert.rejects(city.city(), { code: 'protocol_incompatible' }); }
  finally { await city.close(); await new Promise(resolve => server.close(resolve)); }
  assert.equal(calls, 0);
});
