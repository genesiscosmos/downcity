/** Group 单一循环的输入竞争回归：过期判断失效、整轮收齐、补充消息持久化。 */

import { fixture_downtown } from "./helpers/FixtureDowntown.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { Agent, Group, Session } from "@downcity/agent";
import { City } from "../bin/index.js";

/** 手动控制异步边界，避免使用时间延迟猜测执行顺序。 */
function deferred() {
  let resolve;
  const promise = new Promise((finish) => { resolve = finish; });
  return { promise, resolve };
}

/** 等待一个指定的共享消息或阶段事件。 */
function wait_event(session, predicate) {
  return new Promise((resolve) => {
    const unsubscribe = session.subscribe((event) => {
      if (!predicate(event)) return;
      unsubscribe();
      resolve(event);
    });
  });
}

/** 统一注册测试群聊与成员。 */
async function create_group_session(accept, members) {
  const city = new City({ downtown: fixture_downtown(), name: "test", models: { decision: { source: "judge@town" } },
    decision_client(selection) {
      assert.equal(selection.source, "judge@town");
      return { async decision({ state, questions }, signal) {
        const { self, incoming } = JSON.parse(state.text);
        const value = await accept(self.id, incoming.map(message => message.text), signal);
        return { answers: [{ question_id: questions[0].id, value }] };
      } };
    },
  }).host;
  for (const member of members) city.agents.add(member);
  const group = new Group({ id: "input-group", members });
  city.groups.add(group);
  const session = await group.sessions.create();
  return { city, group, session };
}

test("New input aborts the old decision and prevents its selected members from executing", { timeout: 3000 }, async (context) => {
  const started = deferred();
  const stale_result = deferred();
  const executions = [];
  const batches = [];
  let old_signal;
  class ReplySession extends Session {
    async prompt(input) {
      executions.push({ agent_id: this.agent_id, query: input.query });
      return { id: "reply", result: null, finished: Promise.resolve({ success: true, text: "updated result" }) };
    }
  }
  const { city, group, session } = await create_group_session(async (id, texts, signal) => {
    if (id === "updated") return texts.includes("only discuss the plan");
    batches.push(texts);
    if (batches.length !== 1) return false;
    old_signal = signal;
    started.resolve();
    await stale_result.promise;
    return true;
  }, [
    new Agent({ id: "old", session_class: ReplySession }),
    new Agent({ id: "updated", session_class: ReplySession }),
  ]);
  context.after(async () => { stale_result.resolve(); await city.close(); });
  await session.prompt({ query: "implement the plan" });
  await started.promise;
  await session.prompt({ query: "only discuss the plan" });
  assert.equal(old_signal.aborted, true);
  assert.deepEqual(executions, []);
  const idle = wait_event(session, (event) => event.type === "status" && event.phase === "idle");
  stale_result.resolve();
  await idle;
  assert.deepEqual(batches[1], ["implement the plan", "only discuss the plan"]);
  assert.deepEqual(executions.map((entry) => entry.agent_id), ["updated"]);
  assert.match(executions[0].query, /only discuss the plan/);
  const store = group.get_session_store().session(session.id);
  assert.equal("models" in group, false);
  assert.deepEqual((await store.read_metadata()).pending_message_ids, []);
  assert.equal((await session.messages()).some((message) => message.sender_type === "system"), false);
});

test("Input during member execution waits for every member and joins the next decision batch", { timeout: 3000 }, async (context) => {
  const all_started = deferred();
  const gates = { fast: deferred(), slow: deferred() };
  const queries = [];
  const batches = [];
  class BlockingSession extends Session {
    async prompt(input) {
      queries.push(input.query);
      if (queries.length === 2) all_started.resolve();
      return { id: this.agent_id, result: null, finished: gates[this.agent_id].promise };
    }
  }
  const { city, group, session } = await create_group_session((id, texts) => {
    batches.push([id, ...texts]);
    return texts.includes("initial request");
  }, [
    new Agent({ id: "fast", session_class: BlockingSession }),
    new Agent({ id: "slow", session_class: BlockingSession }),
  ]);
  context.after(async () => {
    gates.fast.resolve({ success: true, text: "fast reply" });
    gates.slow.resolve({ success: true, text: "slow reply" });
    await city.close();
  });
  await session.prompt({ query: "initial request" });
  await all_started.promise;
  await session.prompt({ query: "additional constraint" });
  await session.prompt({ query: "another constraint" });
  assert.equal(batches.length, 2);
  assert.equal(queries.length, 2);
  assert.equal(queries.some((query) => query.includes("additional constraint")), false);
  const store = group.get_session_store().session(session.id);
  assert.equal((await store.read_metadata()).pending_message_ids.length, 3);

  const fast_reply = wait_event(session, (event) => event.type === "message" && event.message.text === "fast reply");
  gates.fast.resolve({ success: true, text: "fast reply" });
  await fast_reply;
  assert.equal(batches.length, 2);
  const idle = wait_event(session, (event) => event.type === "status" && event.phase === "idle");
  gates.slow.resolve({ success: true, text: "slow reply" });
  await idle;
  assert.deepEqual(batches, [
    ["fast", "initial request"], ["slow", "initial request"],
    ["fast", "additional constraint", "another constraint", "slow reply"],
    ["slow", "additional constraint", "another constraint", "fast reply"],
  ]);
  assert.deepEqual((await store.read_metadata()).pending_message_ids, []);
});
