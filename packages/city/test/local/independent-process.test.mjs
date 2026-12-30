import { local_status, ensure_local_city, shutdown_local_city } from '../../bin/local/index.js';
import { CityClient } from '../../../client/bin/index.js';
/** 验证真正的启动方退出后，第二个进程能重新连接原实例；只使用临时目录。 */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { cp, writeFile, mkdtemp, realpath, rm, stat } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { City } from '../../bin/index.js';

test('local City survives launcher exit and accepts a new connection', async () => {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'dc-life-')));
  const city_client = new CityClient({ endpoint: root });
  try {
    const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', `
      import { ensure_local_city, local_status, local_endpoint } from './bin/local/index.js';
      const root = local_endpoint();
      await ensure_local_city(root);
      console.log(JSON.stringify({ launcher: process.pid, status: await local_status(root) }));
    `], { cwd: new URL('../../', import.meta.url), env: { ...process.env, DC_PLATFORM_ROOT: root }, timeout: 40000 });
    const { launcher, status } = JSON.parse(stdout.trim().split('\n').at(-1));
    assert.equal(status.state, 'ready');
    assert.notEqual(status.pid, launcher);
    const city = await city_client.city();
    assert.deepEqual(await local_status(root), status);
    assert.deepEqual(await city.workspaces.catalog(), []);
    assert.deepEqual(await city.agents.import_candidates(), []);
    await assert.rejects(city.agents.import_existing([]), /Expected Agent IDs/);
    const { deployment, ...imports } = await city.model_imports.local.list();
    assert.deepEqual(imports, { items: [], partial: false, issues: [] });
    assert.match(deployment.downtown_id, /^local:/);
    await assert.rejects(city.model_imports.local.save({ channels: [] }), /local_downtown_invalid_config/);
    await assert.rejects(city.model_imports.local.remove('missing', 1), /local_downtown_conflict/);
    const catalog = await city.blocks.builtin_catalog();
    assert.ok(catalog.some(entry => entry.block.name === 'interaction' && entry.status === 'ready'));
    await assert.rejects(city.blocks.invoke('not-registered', 'workspace.snapshot'));
    assert.deepEqual(await city.model_imports.recent_models(), []);
    const peer_client = new CityClient({ endpoint: root });
    try {
      const peer = await peer_client.city();
      await check_source_renderer(root, city, peer);
      // 客户端的文件访问依据必须跟随另一条连接的登记和撤销，不依赖窗口刷新。
      const directory = await mkdtemp(path.join(root, 'project-'));
      const { workspace } = await city.workspaces.register(directory, 'Files');
      const id_for_files = workspace.workspace_id;
      assert.equal((await peer.workspaces.registration(id_for_files)).workspace_path, directory);
      assert.equal((await peer.workspaces.location(id_for_files)).workspace_path, directory);
      assert.deepEqual(await peer.workspaces.local_roots(), [directory]);
      // 用无签名能力的临时 socket 验证授权只绑定到指定项目，遗漏字段绝不能误撤销。
      if (process.platform !== 'win32') {
        const socket_path = path.join(root, 'test.sock');
        const socket = createServer(connection => connection.destroy());
        await new Promise((resolve, reject) => socket.once('error', reject).listen(socket_path, resolve));
        try {
          assert.equal((await peer.workspaces.ssh_status(id_for_files)).state, 'disabled');
          await city.workspaces.change_ssh(id_for_files, { socket_path, known_hosts: 'test.invalid ssh-ed25519 AAAA' });
          assert.equal((await peer.workspaces.ssh_status(id_for_files)).state, 'ready');
          await assert.rejects(peer.workspaces.change_ssh(id_for_files, undefined));
          await assert.rejects(peer.workspaces.change_ssh(id_for_files, { socket_path, known_hosts: 'invalid' }));
          assert.equal((await city.workspaces.ssh_status(id_for_files)).state, 'ready');
        } finally { await new Promise(resolve => socket.close(resolve)); }
        assert.equal((await city.workspaces.ssh_status(id_for_files)).state, 'needs_authorization');
        await peer.workspaces.change_ssh(id_for_files, null);
        assert.equal((await city.workspaces.ssh_status(id_for_files)).state, 'disabled');
      }
      await city.workspaces.remove(id_for_files);
      assert.equal(await peer.workspaces.registration(id_for_files), null);
      assert.equal(await peer.workspaces.location(id_for_files), null);
      assert.deepEqual(await peer.workspaces.local_roots(), []);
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
      const connections = city.model_imports.connections;
      const { downtown_id: id, revision } = await connections.add({ url: 'https://example.invalid', name: 'Example' });
      const town_deadline = setTimeout(() => town_notice.reject(new Error('Missing Town notification')), 5000);
      try {
        assert.deepEqual(await town_notice.promise, { event: 'resource', change: { kind: 'town', id, operation: 'created', revision: String(revision) } });
      } finally { clearTimeout(town_deadline); stop_town(); }
      const current = async () => (await peer.model_imports.connections.list({ include_removed: true })).find(item => item.downtown_id === id);
      assert.deepEqual(await connections.accounts(id), []);
      await assert.rejects(connections.select_account(id, 'missing', revision), { code: 'validation_error' });
      await assert.rejects(connections.logout(id, revision + 1), { code: 'dependency_conflict' });
      assert.equal((await current()).revision, revision);
      await connections.remove(id, revision);
      await assert.rejects(peer.model_imports.connections.current(id), { code: 'resource_not_found' });
      await assert.rejects(peer.model_imports.connections.providers(id), { code: 'resource_not_found' });
      await assert.rejects(peer.model_imports.connections.resources(id, 'credits'), { code: 'resource_not_found' });
      await assert.rejects(peer.model_imports.connections.login(id, 'email'), { code: 'resource_not_found' });
      await assert.rejects(peer.model_imports.connections.login_result('missing'), { code: 'resource_not_found' });
      await assert.rejects(peer.model_imports.connections.continue_login('missing', {}), { code: 'resource_not_found' });
      await peer.model_imports.connections.cancel_login('missing');
      await peer.model_imports.connections.cancel_logins('test-window');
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
      assert.equal(await peer.agents.exists(agent.id), true);
      assert.ok(Array.isArray((await peer.downtown.ai.list({ refresh: true })).items));
      assert.ok(Array.isArray((await peer.downtown.services.list()).items));
      await assert.rejects(peer.model_imports.change_model({ purpose: "chat" }, null));
      await assert.rejects(peer.model_imports.change_model({ purpose: "chat", selection: undefined }, undefined));
      for (const scope of [null, agent.id]) {
        const before = await city.model_imports.get_model_set(scope);
        await peer.model_imports.change_model({ purpose: 'chat', selection: undefined }, scope);
        assert.deepEqual(await city.model_imports.get_model_set(scope), before);
      }
      const scope = { name: 'Temporary', all_agents: false, agent_ids: [agent.id], expires_at: null };
      const issued = await city.config.tokens.create(scope);
      const token_id = issued.token_id;
      const [summary] = await peer.config.tokens.list();
      assert.equal(summary.token_id, token_id);
      assert.ok(!('token' in summary) && !('token_hash' in summary));
      await peer.config.tokens.update(token_id, { ...scope, name: 'Renamed' });
      const rotated = await city.config.tokens.regenerate(token_id);
      assert.ok(rotated.token !== issued.token && rotated.name === 'Renamed');
      await peer.config.tokens.remove(token_id);
      assert.deepEqual(await city.config.tokens.list(), []);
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
      assert.equal(await peer.groups.exists(group.group_id), true);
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
      assert.equal(await city.groups.exists(group.group_id), false);
      assert.deepEqual(await city.groups.catalog(), []);
      const inspection = await peer.agents.deletion.inspect(agent.id);
      assert.equal(inspection.revision, saved_agent.revision);
      const operation_id = crypto.randomUUID();
      assert.equal((await city.agents.remove(agent.id, { operation_id, if_revision: inspection.revision, if_incarnation: inspection.incarnation })).deleted, true);
      assert.equal((await peer.agents.deletion.result(agent.id, operation_id)).operation?.operation_id, operation_id);
      assert.equal(await peer.agents.exists(agent.id), false);
      assert.equal(await peer.agents.get(agent.id), null);
    } finally { await peer_client.close(); }
  } finally {
    await city_client.close();
    const active = await local_status(root);
    if (active.state === 'ready') await shutdown_local_city(root, active.instance_id);
    assert.equal((await local_status(root)).state, 'offline');
    await rm(root, { recursive: true, force: true });
  }
});

/** A standalone host must publish renderers to later Desktop clients. */
async function check_source_renderer(root, city, peer) {
  const source = path.join(root, 'notes_fixture');
  const template = new URL('../../../../templates/notes-block/', import.meta.url);
  await cp(new URL('src/', template), path.join(source, 'src'), { recursive: true });
  await writeFile(path.join(source, 'README.md'), 'Notes fixture');
  const icon = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  await writeFile(path.join(source, 'icon.png'), icon);
  await writeFile(path.join(source, 'block.json'), JSON.stringify({ icon: 'icon.png' }));
  const installed = await city.blocks.sources.add({ source });
  assert.equal(installed.status, 'ready', installed.error?.message);
  const id = installed.block_id;
  const view = (await peer.blocks.source_catalog()).views.find(item => item.block_id === id);
  assert.ok(view?.selected_renderer);
  const protocol = view.selected_renderer.protocol_id;
  assert.equal(await peer.blocks.source_readme(id), 'Notes fixture');
  const asset = await peer.blocks.source_resource(id, view.generation, decodeURIComponent(new URL(view.icon_url).pathname.split('/').at(-1)), null);
  assert.equal(asset.headers['content-type'], 'image/png');
  assert.deepEqual(Buffer.from(asset.body, 'base64'), icon);
  assert.equal((await peer.blocks.source_resource(id, view.generation, view.entry, protocol)).status, 200);
  const notes = await peer.blocks.invoke_renderer(id, protocol, view.generation, 'mainview', 'notes.list');
  assert.equal(notes.notes[0].title, 'Welcome');
  await city.blocks.sources.remove({ block_id: id });
  assert.equal((await peer.blocks.source_resource(id, view.generation, view.entry, protocol)).status, 410);
  await assert.rejects(peer.blocks.invoke_renderer(id, protocol, view.generation, 'mainview', 'notes.list'));
}
