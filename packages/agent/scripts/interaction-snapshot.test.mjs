/** 校验私密提交、重试与后续脱敏审批使用展示时的快照。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { SessionInteractions } from '../bin/session/messages/SessionInteractions.js';

test('private retries and later approvals use the visible request', async () => {
  let shown;
  const saved = [];
  const session = new SessionInteractions({ session_id: 's', messages: {
    request_interaction(request) { shown = JSON.stringify(request); },
    resolve_interaction(id, response) { saved.push({ id, response }); },
  } });
  const value = 'sample-private-answer';
  const { interaction_id } = await session.request({ type: 'question', turn_id: 't', tool_call_id: 'a',
    payload: { questions: [{ type: 'secret', question_id: 'q', question: 'Value', name: 'sample' }] } });
  const answer = { interaction_id, expected_turn_id: 't', expected_request: shown,
    response: { type: 'question', outcome: 'resolved', payload: { answers: [{ question_id: 'q', value }] } } };
  const stale = { ...answer, expected_request: '{}' };
  await assert.rejects(session.respond(answer), /private submission/);
  await assert.rejects(session.submit_private_question(stale), /changed/);
  assert.equal(saved.length, 0);
  const receipt = await session.submit_private_question(answer);
  await assert.rejects(session.submit_private_question(stale), /changed/);
  await assert.rejects(session.submit_private_question({ ...answer, expected_turn_id: 'other' }), /mismatch/);
  assert.deepEqual(await session.submit_private_question(answer), receipt);
  assert.equal(saved.length, 1);
  assert.equal(JSON.stringify([saved, receipt]).includes(value), false);
  const approval = await session.request({ type: 'approval', turn_id: 'next', tool_call_id: 'b', payload: { description: value } });
  assert.equal(shown.includes(value), false);
  await session.respond({ interaction_id: approval.interaction_id, expected_turn_id: 'next', expected_request: shown,
    response: { type: 'approval', outcome: 'denied', payload: { decision: 'denied' } } });
  assert.equal(saved.length, 2);
});


test('precise cancellation serially closes the same tool requests', async () => {
  const pending = new Map();
  const closed = [];
  const session = new SessionInteractions({ session_id: 's', messages: {
    request_interaction(request) {
      pending.set(request.interaction_id, { interaction_id: request.interaction_id, request, status: 'pending' });
    },
    list_pending_interactions() { return [...pending.values()]; },
    close_interaction(id, input) {
      closed.push({ id, reason: input.reason });
      pending.delete(id);
    },
    resolve_interaction() { throw new Error('response should not win cancellation'); },
  } });
  const first = await session.request({ type: 'question', turn_id: 't', tool_call_id: 'tool-a', payload: { questions: [] } });
  const second = await session.request({ type: 'question', turn_id: 't', tool_call_id: 'tool-a', payload: { questions: [] } });
  const unrelated = await session.request({ type: 'question', turn_id: 't', tool_call_id: 'tool-b', payload: { questions: [] } });

  await assert.rejects(session.cancel(first.interaction_id, 'other-turn'), /mismatch/);
  await session.cancel(first.interaction_id, 't');
  assert.deepEqual(closed.map(item => item.id), [first.interaction_id, second.interaction_id]);
  assert.equal((await first.result).status, 'cancelled');
  assert.equal((await second.result).status, 'cancelled');
  assert.equal(session.can_respond(unrelated.interaction_id, 't'), true);
  await session.cancel_all('turn_stopped');
  assert.equal((await unrelated.result).status, 'cancelled');
});

test('orphaned canonical interactions are closed without a runtime waiter', async () => {
  const pending = [{ interaction_id: 'interaction:orphan', request: {
    interaction_id: 'interaction:orphan', turn_id: 't', type: 'question',
    source: { type: 'tool', tool_call_id: 'tool-a' }, payload: {}, created_at: 1,
  }, status: 'pending' }];
  let closed;
  const session = new SessionInteractions({ session_id: 's', messages: {
    list_pending_interactions() { return pending; },
    close_interaction(id, input) { closed = { id, reason: input.reason }; },
  } });
  await session.close_orphaned();
  assert.deepEqual(closed, { id: 'interaction:orphan', reason: 'runtime_interrupted' });
});
