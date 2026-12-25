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
