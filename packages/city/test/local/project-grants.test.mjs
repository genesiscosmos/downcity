/** Exercise issued resource grants across an isolated owner and a persistent SDK connection. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { City } from '../../bin/index.js';

test('project creation, archive and record scope checks use current grants', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'city-grants-')));
  const local = new City({ endpoint: root });
  const host = '127.0.0.1';
  const probe = net.createServer();
  let remote;
  try {
    await new Promise((resolve, reject) => probe.once('error', reject).listen(0, host, resolve));
    const { port } = probe.address();
    await new Promise(resolve => probe.close(resolve));
    await local.start();
    await local.config.remote.configure({ enabled: true, host, port });
    await local.agents.create({ id: 'alice', name: 'Alice' });
    fs.mkdirSync(path.join(root, 'project'));
    await local.workspaces.register(path.join(root, 'project'), 'Fixture');
    const config = { name: 'fixture', agent_ids: ['alice'], all_agents: false, expires_at: null, permissions: ['workspaces.list'] };
    const { token_id, token } = await local.config.tokens.create(config);
    remote = new City({ endpoint: `http://${host}:${port}`, token });
    await remote.start();
    const { id: workspace_id } = (await remote.workspaces.list()).find(item => item.name === 'Fixture');
    const sessions = remote.agents.ref('alice').sessions;
    const input = { type: 'work', workspace_id };
    const records = remote.storage.scope('demo').records;
    await assert.rejects(sessions.create(input));
    await assert.rejects(records.list('items'));
    const grants = { workspaces: [workspace_id], records: ['demo'] };
    await local.config.tokens.update(token_id, { ...config, grants });
    assert.deepEqual(await records.list('items'), []);
    await assert.rejects(remote.storage.scope('other').records.list('items'));
    await assert.rejects(sessions.create({ ...input, type: 'chat' }));
    const work = await sessions.create(input);
    assert.equal(work.workspace_id, workspace_id);
    assert.equal(work.type, 'work');
    await sessions.ref(work.id, 'work').messages();
    await sessions.archive({ id: work.id, type: 'work' });
    const archived = await sessions.list({ type: 'work', archived: true });
    assert.ok(archived.items.some(item => item.id === work.id));
    await sessions.ref(work.id, 'work', { archived: true }).messages();
    await local.config.tokens.update(token_id, { ...config, grants: { workspaces: [], records: [] } });
    await assert.rejects(records.list('items'));
    await assert.rejects(sessions.create(input));
    assert.equal((await remote.workspaces.list()).length, 1);
  } finally {
    if (probe.listening) probe.close();
    await remote?.close();
    await local.stop();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
