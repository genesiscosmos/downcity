/** 在真实内存文件域验证确认竞争、终态读取、撤销和重启收口。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { InteractionBlock } from '../bin/city/block/builtin/interaction/InteractionBlock.js';
import { MemoryStorageProvider } from '../bin/workspace/storage/MemoryStorageProvider.js';

test('Block decisions commit once, preserve history and cancel abandoned requests', async () => {
  const scope = new MemoryStorageProvider().open_scope(['blocks','interaction','data','shared']);
  const storage = { ...scope, path: scope.root_path };
  const context = {storage, system: { register_notification_receiver: () => () => {} }, block: {action() {}}};
  const service = new InteractionBlock(new Map());
  await service.definition.initialize(context);
  const source = new AbortController();
  async function ask() {
    const {promise, resolve} = Promise.withResolvers();
    const off = service.subscribe(resolve);
    const answer = service.request('sample', 'Confirm?', source.signal);
    await Promise.race([promise, answer]);
    off();
    const [item] = await service.list();
    return {answer, interaction_id: item.interaction_id};
  }
  const {answer, interaction_id} = await ask();
  const results = await Promise.allSettled(['resolved','denied'].map(outcome =>
    service.respond({interaction_id, response:{type:'confirm', payload:null, outcome}})));
  assert.equal(results.filter(x => x.status === 'fulfilled').length, 1);
  assert.equal(await answer, (await service.get(interaction_id)).status === 'resolved');
  const other = await ask();
  source.abort();
  assert.equal(await other.answer, false);
  assert.equal((await service.get(other.interaction_id)).status, 'cancelled');
  assert.deepEqual(await service.list(), []);
  await service.definition.dispose();
  const restored = new InteractionBlock(new Map());
  await restored.definition.initialize(context);
  assert.equal((await restored.get(other.interaction_id)).status, 'cancelled');
  await restored.definition.dispose();
});

import { City } from '../bin/city/City.js';
import { Agent } from '@downcity/agent';
import { MockModelClient } from '../../agent/scripts/ModelClientMock.mjs';
import { AskQuestionsTool } from '../../agent/bin/tools/ask/AskQuestionsTool.js';

test('City SDK resumes the originating Session and reads the committed decision', {timeout: 6000}, async t => {
  const model = new MockModelClient({id:'mock', generate: async call => {
    if (call.prompt.some(m => m.content.some(p => p.type === 'tool-result'))) return {text:'ok'};
    return {content:[{type:'tool_call', tool_name:'ask_user', tool_call_id:'test',
      input:{title:'input', questions:[{type:'text',question:'input'}]}}], finishReason:'tool-calls'};
  }});
  const agent = new Agent({id:'test', model, tools:{ask_user:AskQuestionsTool}});
  const city = new City({name:'fixture', agents:[agent]});
  await city.start();
  t.after(() => city.close());
  const service = city.blocks.interaction;
  const session = await agent.sessions.create({type:'chat'});
  const {promise, resolve} = Promise.withResolvers();
  const off = city.host.interaction.subscribe(resolve);
  const turn = await session.prompt({actor:{kind:'user', user_id:'local'}, query:'mock'});
  await Promise.race([promise, turn.finished]);
  off();
  const [item] = await service.list();
  assert.ok(item);
  const {interaction_id} = item;
  assert.equal((await service.get(interaction_id)).can_respond, true);
  await service.respond({interaction_id, response:{type:'question', outcome:'resolved', payload:{answers:[{
    question_id:item.interaction.request.payload.questions[0].question_id, value:'ok'}]}}});
  await turn.finished;
  assert.equal((await service.get(interaction_id)).status, 'resolved');
  assert.deepEqual(await service.list(), []);
});

test('Inbox keeps historical receipts and counts pending decisions independently', async t => {
  const storage = new MemoryStorageProvider();
  const history = storage.open_scope(['blocks', 'notification', 'data', 'shared']).files;
  const old = { notification_id: 'prior', block_id: 'sample', source_kind: 'block', topic_key: 'first',
    target: {kind:'block', block_id:'sample', route:{}}, title:'Previous', kind:'update',
    scope:'inbox', outcome:'success', created_at: 1, read:true };
  await history.write_file_atomically('notifications.json', JSON.stringify([old]));
  const city = new City({ name:'inbox', storage });
  await city.start();
  t.after(() => city.close());
  const api = city.blocks.interaction;
  assert.equal(city.host.blocks.get('interaction'), city.host.interaction.definition);
  assert.ok(!city.host.blocks.get('notification'));
  assert.equal((await api.inbox()).items[0].read, true);
  await api.notify({title:'Failed',topic_key:'job',outcome:'failure'});
  const {promise,resolve} = Promise.withResolvers();
  const off = city.host.interaction.subscribe(resolve);
  const decision = city.host.interaction.request('sample','Continue?',new AbortController().signal);
  await promise;
  off();
  const snapshot = await api.inbox();
  assert.equal(snapshot.items.length, 2);
  assert.equal(snapshot.badge_count, 2);
  const {notification_id, created_at} = snapshot.items.find(item => item.topic_key === 'job');
  assert.equal(await api.mark_read({notification_id, created_at}), true);
  assert.equal((await api.inbox()).badge_count, 1);
  await api.dismiss({notification_id, created_at});
  await api.dismiss({notification_id:'prior', created_at:1});
  const {interaction_id} = snapshot.confirmations[0];
  await city.host.blocks.invoke('interaction','interaction.decide_confirmation',{interaction_id,outcome:'resolved'});
  assert.equal(await decision,true);
  const empty = await api.inbox();
  assert.deepEqual(empty.items, []);
  assert.equal(empty.badge_count,0);
  assert.equal(new TextDecoder().decode(await history.read_file('notifications.json')),JSON.stringify([old]));
});

test('Private save failure is redacted and concurrent retries save only once', async () => {
  const scope = new MemoryStorageProvider().open_scope(['blocks','interaction','data','shared']);
  const service = new InteractionBlock(new Map());
  await service.definition.initialize({storage:{...scope,path:scope.root_path},system:{register_notification_receiver:()=>()=>{}},block:{action(){}}});
  const ready = Promise.withResolvers();
  const off = service.subscribe(ready.resolve);
  let attempts = 0;
  const result = service.request_secret('mail', 'Configure', 'App password', new AbortController().signal, async value => {
    if (++attempts === 1) throw new Error(value);
  });
  await ready.promise;
  off();
  const [{interaction_id}] = await service.list();
  const submit = () => service.submit_private({ interaction_id, response:{ type:'question', outcome:'resolved',
    payload:{answers:[{question_id:'secret',value:'private-fixture'}]} } });
  await assert.rejects(submit(), {message:'interaction_private_save_failed'});
  assert.equal((await service.get(interaction_id)).status, 'pending');
  const receipts = await Promise.allSettled([submit(), submit()]);
  assert.equal(receipts.filter(item => item.status === 'fulfilled').length, 1);
  assert.equal(attempts, 2);
  assert.equal(await result, true);
  assert.ok(!JSON.stringify(await service.get(interaction_id)).includes('private-fixture'));
  await service.definition.dispose();
});
