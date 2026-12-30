/** 订阅回归：真实 City 及隔离 Worker，共用一份事件源与临时持久化目录。 */
import { fixture_downtown } from "./helpers/FixtureDowntown.mjs";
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
    const price = { type: 'object', properties: { price: { type: 'number' } }, required: ['price'] };
    const read = { input_schema: { json_schema:price }, output_schema:price };
    const feed = { events:{ changed:{ input:{}, output:price } }, actions:{ quote:read, 'feed.market.quote':read } };
    const context = { city: { blocks: { get: () => feed } } };
    const input = { workspace_id: 'test', source };
    const { data } = await actions['subscriptions.preview'].execute({ context, input });
    assert.deepEqual(data.on, { watch: 'feed.changed', symbol: 'AAPL' });
    assert.deepEqual(data.reads, [{ block: 'feed', action: 'quote' }]);
    const grouped = source.replace('feed.quote', 'feed.market.quote');
    const preview = await actions['subscriptions.preview'].execute({ context, input: { ...input, source: grouped } });
    assert.deepEqual(preview.data.reads, [{ block: 'feed', action: 'feed.market.quote' }]);
    assert.throws(() => subscription_module(grouped.replace('if (event.price', 'await city.blocks.feed.market(); if (event.price')), /read_path_conflict/);
    for (const invalid of [source.replace('event.price>','event.missing>'),
        source.replace('price: event.price', 'price: "bad"'), source.replace('data: quote','data: quote.missing')]) {
        await assert.rejects(actions['subscriptions.preview'].execute({ context, input:{...input,source:invalid} }), /compile_error/);
    }
    assert.equal(data.instruction, 'Analyze price');
    await assert.rejects(actions['subscriptions.get'].execute({ input: { workspace_id: 'test', name: 'alert' } }), /subscription_not_found/);
});

test('同源双订阅：独立暂停与更新、重启去重及模型交接', async () => {
    const root = await mkdtemp(join(tmpdir(), 'subscription-check-'));
    const sources = new Set(), calls = [], reads = [];
    const block = {
        name: 'feed', title: 'Feed', description: 'demo', events: { changed: {
                description: 'price', input: { type: 'object', properties: { symbol: { type: 'string' } }, required: ['symbol'] }, output: { type: 'object', properties: { price: { type: 'number' } }, required: ['price'] }, start(listener) {
                    sources.add(listener);
                    return () => sources.delete(listener);
                }
            } },
        actions: {
            quote: { access: 'read', description: 'price', execute: async ({ context, input }) => { reads.push(context.agent.id); return { success: true, data: { price: input.price } }; } },
            sell: { access: 'write', description: 'no', execute: async () => { throw Error('unreachable'); } }
        }
    };
    block.actions['feed.market.quote'] = block.actions.quote;
    block.actions['feed.market.sell'] = block.actions.sell;
    let city, ada, bob;
    async function open() {
        [ada, bob] = ['ada', 'bob'].map(id => new Agent({ id, model: new MockModelClient({ id: 'local', generate: async () => { calls.push(id); return { text: 'ok' }; } }) }));
        city = new City({ downtown: fixture_downtown(), name: 'demo', agents: [ada, bob], storage: new LocalStorageProvider(root), workspaces: [new Workspace({ id: 'test', path: root })], blocks: [block] }).host;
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
        await assert.rejects(bob.subscriptions.add(source.replace('feed.quote', 'feed.market.sell'), 'test'), /read_denied/);
        const b = await bob.subscriptions.add(source.replace('feed.quote', 'feed.market.quote'), 'test');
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
        // 新增同名精确动作，已经批准的短名仍须指向原来的 feed.market.quote。
        block.actions['market.quote'] = { access:'read', description:'new', execute: async () => {
            reads.push('replacement'); return { success:true, data:{price:1} };
        } };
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
        const waiting = await bob.subscriptions.pause(b.name, b.version);
        const resumed = await bob.subscriptions.resume(b.name, waiting.version);
        await emit('resumed', 89);
        await done(bob, 'resumed');
        assert.equal(reads.at(-1), 'bob');
        const updated = await bob.subscriptions.update(b.name, b.source, resumed.version);
        await emit('updated', 89);
        await done(bob, 'updated');
        assert.equal(reads.at(-1), 'replacement');
        await bob.subscriptions.remove(b.name, updated.version);
        assert.equal(sources.size, 0);
        // 暂停期间事件源升级：重启和恢复不能静默接受新版本，显式更新才重新绑定。
        const change_version = version => {
            const event = block.events.changed;
            block.events.changed = { ...event, input: { ...event.input,
                properties: { ...event.input.properties, version: { type: 'string', const: version } },
                required: ['symbol', 'version'] } };
        };
        await city.close();
        change_version('v1');
        await open();
        const pinned = await ada.subscriptions.add(source, 'test');
        const stopped = await ada.subscriptions.pause(pinned.name, pinned.version);
        await city.close();
        change_version('v2');
        await open();
        const binding = async () => (await ada.hooks.list()).find(row => row.id === pinned.name).on;
        assert.equal((await binding()).version, 'v1');
        await assert.rejects(ada.subscriptions.resume(pinned.name, stopped.version), /hook_watch_input_invalid/);
        const rebound = await ada.subscriptions.update(pinned.name, source, stopped.version);
        assert.equal((await binding()).version, 'v2');
        await ada.subscriptions.resume(pinned.name, rebound.version);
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
