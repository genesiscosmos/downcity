/** 真实 City、持久化与隔离处理器，IMAP 端口使用内存替身，不接触个人邮箱。 */
import { fixture_downtown } from "../../../city/test/helpers/FixtureDowntown.mjs";
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { Agent, City, Workspace, LocalStorageProvider } from '@downcity/city';
import { MockModelClient } from '../../../agent/scripts/ModelClientMock.mjs';
import { EmailBlock } from '../bin/email/Block.js';

async function until(check) {
  for (let i = 0; i < 400; i++) {
    if (await check()) return;
    await delay(20);
  }
  assert.fail(`Timed out: ${check}`);
}

test('同一邮箱共享只读连接，断线与重启按各自 UID 补读，暂停与换代不重放', async t => {
  const root = await mkdtemp(join(tmpdir(), 'city-email-'));
  let city, agents, connection, position = 10, validity = 7n, opened = 0, closed = 0, scans = 0;
  const ranges = [], calls = [];
  function connect() {
    connection = Object.assign(new EventEmitter(), {
      async connect() { opened++; },
      async mailboxOpen(name, options) {
        assert.equal(name, 'INBOX');
        assert.equal(options.readOnly, true);
        this.mailbox = { uidValidity: validity };
        return this.mailbox;
      },
      async status() { scans++; return { uidNext: position + 1, uidValidity: validity }; },
      async fetchAll(range, query, options) {
        assert.equal(this.mailbox.uidValidity, validity);
        assert.deepEqual(query, { uid: true, envelope: true });
        assert.equal(options.uid, true);
        ranges.push(range);
        const [first, last] = range.split(':').map(Number);
        return Array.from({ length: last - first + 1 }, (_, i) => ({ uid: first + i,
          envelope: { subject: 'Quote', from: [{ address: 'buyer@example.org' }] } }));
      },
      close() { closed++; this.emit('close'); },
    });
    return connection;
  }
  async function open() {
    const mail = new EmailBlock();
    assert.deepEqual(Object.keys(mail.events), ['received']);
    assert.equal(mail.events.received, mail.received.event);
    assert.notEqual(mail.events.received, new EmailBlock().events.received);
    assert.equal(mail.events.received.close, undefined);
    t.mock.method(mail.received, 'resolve', id => ({ id, imap: { host: 'test', user: 'fixture', port: 993 } }));
    t.mock.method(mail.received, 'connect', connect);
    agents = ['ada', 'ben'].map(id => new Agent({ id, model: new MockModelClient({ id: 'mock',
      generate: async () => { calls.push(id); return { text: 'ok' }; } }) }));
    city = new City({ downtown: fixture_downtown(), name: 'test', agents, storage: new LocalStorageProvider(root), workspaces: [new Workspace({ id: 'test', path: root })],
      blocks: [mail] }).host;
    await city.blocks.settled();
    await Promise.all(agents.map(agent => agent.subscriptions.list()));
  }
  const done = async (i, count) => {
    const { runs } = await agents[i].subscriptions.get('inbox');
    return runs.length === count && runs.every(row => row.status === 'done');
  };
  t.after(async () => { await city?.close(); await rm(root, { recursive: true, force: true }); });
  await open();
  const source = `export default subscribe({name:'inbox',description:'Quote',on:email.events.received({account_id:'sales'}),
    async execute({event,agent}) {
      if (event.from !== 'buyer@example.org' || event.subject !== 'Quote' || event.mailbox !== 'INBOX') throw Error('invalid');
      await agent.run({instruction:'Review',data:event});
    }})`;
  const [a] = await Promise.all(agents.map(agent => agent.subscriptions.add(source, 'test')));
  await until(() => scans > 0);
  const sync = async () => {
    const before = scans;
    connection.emit('exists');
    await until(() => scans > before);
    await Promise.all(agents.map(agent => agent.subscriptions.list()));
  };
  await sync();
  assert.equal(opened, 1);
  assert.deepEqual(ranges, []);
  position++;
  connection.emit('exists');
  connection.emit('exists');
  await until(async () => await done(0, 1) && await done(1, 1));
  assert.deepEqual(ranges, ['11:11']);
  const paused = await agents[0].subscriptions.pause('inbox', a.version);
  assert.equal(closed, 0);
  position++;
  connection.close();
  await until(() => done(1, 2));
  assert.equal(opened, 2);
  await city.close();
  position++;
  await open();
  await until(() => done(1, 3));
  await agents[0].subscriptions.resume('inbox', paused.version);
  await sync();
  validity++;
  position = 2;
  await sync();
  assert.equal(connection.mailbox.uidValidity, validity);
  position++;
  connection.emit('exists');
  await until(async () => await done(0, 2) && await done(1, 4));
  assert.deepEqual(ranges, ['11:11', '12:12', '13:13', '3:3']);
  assert.deepEqual(calls.sort(), ['ada', 'ada', 'ben', 'ben', 'ben', 'ben']);
  await city.close();
  city = undefined;
  assert.equal(opened, closed);
});
