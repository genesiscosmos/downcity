/** 通过注册表核对转换次数及审批副本隔离。 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { z } from 'zod';
import { BlockRegistry } from '../bin/block/core/BlockRegistry.js';
import { create_action } from '../bin/block/runtime.js';

import { ContextBlock } from '../bin/city/block/builtin/ContextBlock.js';
import { AgentBlock } from '../bin/city/block/builtin/AgentBlock.js';
import { AiBlock } from '../bin/city/block/builtin/AiBlock.js';
import { to_action_summary } from '../bin/block/core/BlockCompiler.js';

test('审批和执行都收到转换一次后的值，修改审批副本不影响执行', async () => {
  const log = [];
  const registry = new BlockRegistry();
  const save = create_action({
    access: 'write', approval: 'always', description: 'Save count',
    input_schema: z.object({ count: z.number().transform(value => {
      log.push(['parse', value]);
      return value + 1;
    }) }),
    execute({ input }) {
      log.push(['execute', input.count]);
      return { success: true, data: input };
    },
  });
  await registry.register({ name: 'counter', title: 'Counter', description: 'Counter', actions: { save } });
  const request = async ({ payload }) => {
    log.push(['approve', payload.validated_input.count]);
    payload.validated_input.count = 99;
    return { approved: true };
  };
  const run = count => registry.run_action({
    host: { context_for: (_, site) => site },
    site: { turn_id: 'turn', tool_call_id: 'tool', interactions: {
      approval: { request }, redact_secret_values: value => value,
    } },
    block: 'counter', action: 'save', payload: { count },
  });
  assert.equal((await run('invalid')).success, false);
  assert.deepEqual(log, []);
  const result = await run(1);
  assert.equal(result.success, true, result.error);
  assert.deepEqual(result.data, { count: 2 });
  assert.deepEqual(log, [['parse', 1], ['approve', 2], ['execute', 2]]);
});

test('内建动作审批在公开目录中可见', () => {
  const agent = new AgentBlock(() => assert.fail(), {}, async () => assert.fail());
  for (const [block, names] of [
    [agent, ['agent.create']],
    [new AiBlock(), ['image.create', 'image.result', 'sound.asr', 'sound.tts']],
  ]) {
    for (const name of names) {
      assert.equal(to_action_summary(name, block.actions[name]).approval, true);
    }
  }
  assert.ok(!agent.actions['agent.list'].approval);
});

test('Agent 创建只审批一次，拒绝或缺少身份不进入业务', async () => {
  const log = [];
  const registry = new BlockRegistry();
  const handle = { id: 'registered', name: 'Alice', description: 'helper' };
  await registry.register(new AgentBlock(() => assert.fail(), {}, async args => {
    log.push(['run', args.name, args.role]);
    return { id: handle.id };
  }));
  await registry.register(new ContextBlock({}));
  let approved = false;
  const interactions = {
    redact_secret_values: value => value,
    approval: { request: async ({ payload }) => {
      log.push(['approve', payload.validated_input.name]);
      return { approved, auto_approved: approved };
    } },
  };
  const run = (action, payload, overrides = {}) => registry.run_action({
    host: { context_for: (_, site) => ({ ...site, agent: { id: 'caller' },
      city: { agents: { get: id => id === handle.id ? handle : undefined } } }) },
    site: { turn_id: 'turn', tool_call_id: 'call', interactions, ...overrides },
    block: action.startsWith('agent.') ? 'agent' : 'context', action, payload,
  });
  for (const input of [{ extra: 1 }, []]) {
    assert.match((await run('agent.list', input)).error, /Invalid payload/);
  }
  assert.deepEqual((await run('usage.get', { scope: 'today' })).data, { scope: ['today', 'month', 'total'] });
  const input = { name: ' Alice ', role: [' dev ', '', 'dev'], description: 'helper',
    instruction: 'help', model: { downtown: 'local', id: 'fixture' } };
  assert.equal((await run('agent.create', {})).success, false);
  for (const overrides of [{ turn_id: '' }, { tool_call_id: '' }, { interactions: undefined },
    { abort_signal: AbortSignal.abort() }]) {
    assert.equal((await run('agent.create', input, overrides)).success, false);
  }
  assert.deepEqual(log, []);
  assert.equal((await run('agent.create', input)).success, false);
  approved = true;
  const result = await run('agent.create', input);
  assert.equal(result.success, true, result.error);
  assert.equal(result.data.agent.name, handle.name);
  assert.deepEqual(log, [['approve', 'Alice'], ['approve', 'Alice'], ['run', 'Alice', ['dev']]]);
});
