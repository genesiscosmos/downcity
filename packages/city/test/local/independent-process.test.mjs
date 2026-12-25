/** 验证真正的启动方退出后，第二个进程能重新连接原实例；只使用临时目录。 */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, realpath, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { City } from '../../bin/index.js';

test('local City survives launcher exit and accepts a new connection', async () => {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'dc-life-')));
  const city = new City({ endpoint: root });
  try {
    const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', `
      import { City } from './bin/index.js';
      const city = new City();
      try {
        await city.start();
        console.log(JSON.stringify({ launcher: process.pid, status: await city.status() }));
      } finally { await city.close(); }
    `], { cwd: new URL('../../', import.meta.url), env: { ...process.env, DC_PLATFORM_ROOT: root }, timeout: 40000 });
    const { launcher, status } = JSON.parse(stdout.trim().split('\n').at(-1));
    assert.equal(status.state, 'ready');
    assert.notEqual(status.pid, launcher);
    await city.start(async () => { throw new Error('Unexpected replacement process'); });
    assert.deepEqual(await city.status(), status);
    assert.deepEqual(await city.workspaces.catalog(), []);
    const peer = new City({ endpoint: root });
    try {
      await peer.start(async () => { throw new Error('Unexpected replacement process'); });
      const notice = Promise.withResolvers();
      const unsubscribe = await peer.watch(notice.resolve, notice.reject);
      const baseline = await city.config.env.read();
      const saved = await city.config.env.replace('# comment\r\nEXAMPLE=1\r\n', baseline);
      assert.equal(saved, '# comment\nEXAMPLE=1\n');
      const deadline = setTimeout(() => notice.reject(new Error('Missing environment notification')), 5000);
      try {
        assert.deepEqual(await notice.promise, { event: 'resource', change: { kind: 'environment', id: 'global', operation: 'updated' } });
      } finally { clearTimeout(deadline); unsubscribe(); }
      assert.equal(await peer.config.env.read(), saved);
      if (process.platform !== 'win32') assert.equal((await stat(path.join(root, '.env'))).mode & 0o777, 0o600);
      const writes = await Promise.allSettled([city.config.env.replace('EXAMPLE=2', saved), peer.config.env.replace('EXAMPLE=3', saved)]);
      assert.equal(writes.filter(item => item.status === 'fulfilled').length, 1);
      assert.equal(writes.find(item => item.status === 'rejected').reason.code, 'dependency_conflict');
      assert.equal(await city.config.env.replace('', await peer.config.env.read()), '');

      const town_notice = Promise.withResolvers();
      const stop_town = await peer.watch(town_notice.resolve, town_notice.reject);
      const connections = city.town.connections;
      const { downtown_id: id, revision } = await connections.add({ url: 'https://example.invalid', name: 'Example' });
      const town_deadline = setTimeout(() => town_notice.reject(new Error('Missing Town notification')), 5000);
      try {
        assert.deepEqual(await town_notice.promise, { event: 'resource', change: { kind: 'town', id, operation: 'created', revision: String(revision) } });
      } finally { clearTimeout(town_deadline); stop_town(); }
      const current = async () => (await peer.town.connections.list({ include_removed: true })).find(item => item.downtown_id === id);
      assert.deepEqual(await connections.accounts(id), []);
      await connections.remove(id, revision);
      await assert.rejects(connections.accounts(id));
      await assert.rejects(connections.rename(id, 'Stale', revision), { code: 'dependency_conflict' });
      await connections.rename(id, 'Renamed', (await current()).revision);
      assert.equal((await current()).name, 'Renamed');
      await connections.restore(id);
      const active = await current();
      assert.equal(active.status, 'active');
      await connections.restore(id);
      assert.deepEqual(await current(), active);
      await connections.remove(id);
      await connections.delete_disabled(id, (await current()).revision);
      assert.equal(await current(), undefined);

      const agent = await city.agents.create({ name: 'Local Writer', instruction: 'Private instruction' });
      assert.equal(agent.summary.agent_id, agent.id);
      assert.equal('instruction' in agent.summary, false);
      const original = await peer.agents.definition(agent.id);
      const saved_agent = await peer.agents.update(agent.id, { name: 'Editor', if_revision: original.revision });
      assert.equal(saved_agent.revision, (await city.agents.definition(agent.id)).revision);
      await assert.rejects(city.agents.update(agent.id, { name: 'Stale', if_revision: original.revision }));
      const generated = await city.agents.set_avatar(agent.id, 'generate');
      assert.match(generated.avatar_file.file_path, /avatar\.svg$/u);
      await assert.rejects(peer.agents.set_avatar(agent.id, Buffer.from('<svg />')));
      await assert.rejects(peer.agents.set_avatar(agent.id, Buffer.alloc(2097153)));
      const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
      const uploaded = await peer.agents.set_avatar(agent.id, png);
      assert.notEqual(uploaded.avatar_file.version, generated.avatar_file.version);
      const read = async () => (await city.agents.catalog()).find(item => item.agent_id === agent.id);
      assert.deepEqual(await read(), uploaded);
      await peer.agents.set_avatar(agent.id, 'remove');
      assert.equal((await read()).avatar_file, undefined);
      const definition = { name: 'Writers', instruction: 'Review drafts', member_agent_ids: [agent.id, agent.id] };
      const group = await city.groups.create(definition);
      assert.deepEqual(group.member_agent_ids, [agent.id]);
      assert.deepEqual(await peer.groups.get(group.group_id), group);
      const edited = await peer.groups.update(group.group_id, { ...definition, name: 'Editors', if_revision: group.revision });
      await assert.rejects(city.groups.update(group.group_id, { ...definition, if_revision: group.revision }), { code: 'dependency_conflict' });
      await assert.rejects(city.groups.remove(group.group_id, group.revision), { code: 'dependency_conflict' });
      await assert.rejects(city.groups.update(group.group_id, { ...definition, member_agent_ids: ['missing'] }), { code: 'dependency_conflict' });
      assert.deepEqual(await city.groups.catalog(), [edited]);
      const chats = city.groups.sessions(group.group_id);
      const other = peer.groups.sessions(group.group_id);
      const self = await chats.self();
      assert.equal(self, group.group_id);
      await assert.rejects(other.create('group-main:another'));
      const thread = await chats.create();
      const title = Promise.withResolvers();
      const stop_group = await other.watch(change => {
        if (change.session_id === thread && change.event.type === 'title') title.resolve(change.event.title);
      }, title.reject);
      const timer = setTimeout(() => title.reject(new Error('Missing group title')), 5000);
      try {
        await chats.rename(thread, 'Planning');
        assert.equal(await title.promise, 'Planning');
      } finally { clearTimeout(timer); stop_group(); }
      assert.deepEqual((await other.messages(thread, { limit: 1 })).messages, []);
      await chats.archive(thread);
      await assert.rejects(other.stop(thread), { code: 'dependency_conflict' });
      await assert.rejects(other.messages(thread), { code: 'resource_not_found' });
      assert.equal((await other.archived()).length, 1);
      assert.equal(await chats.clean_archive(), 1);
      await other.remove(self);
      await chats.archive(await other.create());
      assert.deepEqual(await city.clean_session_archives(), { removed_count: 1, failed_count: 0 });
      assert.deepEqual(await other.archived(), []);
      assert.equal(await peer.groups.remove(group.group_id, edited.revision), true);
      assert.deepEqual(await city.groups.catalog(), []);
      assert.equal((await city.agents.remove(agent.id, { if_revision: saved_agent.revision })).deleted, true);
      assert.equal(await peer.agents.get(agent.id), null);
    } finally { await peer.close(); }
  } finally {
    await city.stop();
    await city.close();
    const probe = new City({ endpoint: root });
    try { assert.equal((await probe.status()).state, 'offline'); }
    finally { await probe.close(); }
    await rm(root, { recursive: true, force: true });
  }
});
