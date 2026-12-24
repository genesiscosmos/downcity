/** 订阅回归：真实 City 及隔离 Worker，共用一份事件源与临时持久化目录。 */
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { Agent, City, LocalStorageProvider, Workspace } from '../bin/index.js';
import { MockModelClient } from '../../agent/scripts/ModelClientMock.mjs';
import test from 'node:test';
import { hook_actions } from '../bin/hooks/HookActions.js';
import { subscription_module } from '../bin/hooks/SubscriptionModule.js';

const source = `export default subscribe({
  name: 'alert', description: 'price', on: feed.events.changed({symbol:'AAPL'}),
  async execute({event, city, agent}) {
    if (event.price>95) return;
    const quote = await city.blocks.feed.quote({price: event.price});
    await agent.run({instruction: 'Analyze price', data: quote});
  }
})`;

test('静态声明不允许顶层代码、覆盖字段或来自外部事件的指令', () => {
    for (const invalid of [
        `throw Error('unexpected'); ${source}`,
        source.replace('name:', "name: 'duplicate', name:"),
        source.replace("name: 'alert'", "get name(){return 'alert'}"),
        source.replace("symbol:'AAPL'", 'symbol: get_symbol()'),
        source.replace("'Analyze price'", 'event.text'),
        source.replace('data: quote', '...event'),
    ]) assert.throws(() => subscription_module(invalid), /subscription_/);
});

test('管理入口：静态预览、五种变更要求确认、工作区隔离', async () => {
    const owner = { subscriptions: { get: async () => ({ workspace_id: 'other' }) } };
    const actions = hook_actions(() => owner);
    for (const op of ['add', 'update', 'pause', 'resume', 'remove']) {
        assert.equal(actions[`subscriptions.${op}`].approval, 'always');
    }
    const input = { workspace_id: 'test', source };
    const { data } = await actions['subscriptions.preview'].execute({ input });
    assert.deepEqual(data.on, { watch: 'feed.changed', symbol: 'AAPL' });
    assert.deepEqual(data.reads, [{ block: 'feed', action: 'quote' }]);
    assert.equal(data.instruction, 'Analyze price');
    await assert.rejects(actions['subscriptions.get'].execute({ input: { workspace_id: 'test', name: 'alert' } }), /subscription_not_found/);
});

test('同源双订阅：独立暂停与更新、重启去重及模型交接', async () => {
    const root = await mkdtemp(join(tmpdir(), 'subscription-check-'));
    const sources = new Set(), calls = [], reads = [];
    const block = {
        name: 'feed', title: 'Feed', description: 'demo', events: { changed: {
                description: 'price', input: { type: 'object', properties: { symbol: { type: 'string' } }, required: ['symbol'] }, output: { type: 'object', properties: { price: { type: 'number' } } }, start(listener) {
                    sources.add(listener);
                    return () => sources.delete(listener);
                }
            } },
        actions: {
            quote: { access: 'read', description: 'price', execute: async ({ context, input }) => { reads.push(context.agent.id); return { success: true, data: { price: input.price } }; } },
            sell: { access: 'write', description: 'no', execute: async () => { throw Error('unreachable'); } }
        }
    };
    let city, ada, bob;
    async function open() {
        [ada, bob] = ['ada', 'bob'].map(id => new Agent({ id, model: new MockModelClient({ id: 'local', generate: async () => { calls.push(id); return { text: 'ok' }; } }) }));
        city = new City({ name: 'demo', agents: [ada, bob], storage: new LocalStorageProvider(root), workspaces: [new Workspace({ id: 'test', path: root })], blocks: [block] }).host;
        await city.blocks.settled();
        await Promise.all([ada.subscriptions.list(), bob.subscriptions.list()]);
    }
    async function emit(id, price) {
        await Promise.all([...sources].map(s => s.emit({ id, occurred_at: Date.now(), fields: { price } })));
    }
    async function done(agent, id) {
        for (let i = 0; i < 250; i++) {
            const entry = (await agent.subscriptions.get('alert')).runs[0];
            if (entry?.occurrence === id && ['done', 'failed'].includes(entry.status)) {
                assert.equal(entry.status, 'done', JSON.stringify(entry));
                return;
            }
            await delay(40);
        }
        throw Error('timeout ' + JSON.stringify(await agent.subscriptions.list()));
    }
    try {
        await open();
        const sub = ada.subscriptions;
        await assert.rejects(sub.add(source.replace('feed.quote', 'feed.sell'), 'test'), /read_denied/);
        await assert.rejects(sub.add(source.replace("'Analyze price'", 'event.price'), 'test'), /static_text/);
        await assert.rejects(sub.add(source.replace('event.price>95', 'bad_symbol'), 'test'), /compile_error/);
        await assert.rejects(sub.add(source.replace("symbol:'AAPL'", ''), 'test'));
        const a = await sub.add(source, 'test');
        const b = await bob.subscriptions.add(source, 'test');
        assert.equal(sources.size, 2);
        await emit('normal', 100);
        await Promise.all([done(ada, 'normal'), done(bob, 'normal')]);
        assert.deepEqual(calls, []);
        assert.deepEqual(reads, []);
        const paused = await sub.pause(a.name, a.version);
        assert.equal(sources.size, 1);
        await assert.rejects(sub.resume(a.name, a.version), /version_conflict/);
        await assert.rejects(sub.update(a.name, source.replace('alert', 'other'), paused.version), /name_immutable/);
        await assert.rejects(sub.update(a.name, source.replace('event.price>95', 'bad_symbol'), paused.version), /compile_error/);
        await emit('below', 94);
        await done(bob, 'below');
        assert.deepEqual(calls, ['bob']);
        assert.deepEqual(reads, ['bob']);
        await city.close();
        await open();
        assert.equal(sources.size, 1);
        assert.equal((await ada.subscriptions.get(a.name)).paused, true);
        const next = await ada.subscriptions.update(a.name, source.replace('>95', '>90'), paused.version);
        const active = await ada.subscriptions.resume(a.name, next.version);
        assert.equal(sources.size, 2);
        await emit('below', 94);
        await done(ada, 'below');
        assert.deepEqual(calls, ['bob']);
        await emit('both', 89);
        await Promise.all([done(ada, 'both'), done(bob, 'both')]);
        assert.deepEqual(calls.sort(), ['ada', 'bob', 'bob']);
        assert.deepEqual(reads.sort(), ['ada', 'bob', 'bob']);
        await ada.subscriptions.remove(a.name, active.version);
        await bob.subscriptions.remove(b.name, b.version);
        assert.equal(sources.size, 0);
        const clock = await ada.subscriptions.add(`export default subscribe({
          name: 'daily', description: 'Weekdays', on: clock.events.daily({time:'09:00', timezone:'Asia/Shanghai'}),
          async execute({event, agent}) { if (event.weekday <= 5) await agent.run({instruction:'Summarize', data:event}); }
        })`, 'test');
        assert.equal(clock.state, 'watching');
    }
    finally {
        await city?.close();
        await rm(root, { recursive: true, force: true });
    }
});
