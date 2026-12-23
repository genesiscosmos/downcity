/**
 * @file 验证 SessionTurnContext 的状态边界与生命周期所有权。
 *
 * 关键点（中文）
 * - 动态输入和输出只能通过领域行为读写。
 * - Step 切换和 Context dispose 都会闭合 Block Hook 作用域。
 * - Block 只获得独立的只读快照，不能访问根上下文能力。
 */

import assert from "node:assert/strict";
import test from "node:test";

import { create_session_turn_context } from "../bin/session/loop/SessionTurnContext.js";

test("SessionTurnContext 在检查点消费输入并封装输出缓冲", async () => {
  let commit_count = 0;
  const internal_messages = [];
  const context = create_session_turn_context({
    session_id: "session-context-test",
    session_origin: { category: "work", type: "work" },
    turn_id: "turn-context-test",
    project_root: "/workspace",
    commit_step_input: async () => {
      commit_count += 1;
    },
    append_input: async (input) => {
      internal_messages.push(input);
    },
  });
  await context.input.append_input({ kind: "session_input", content: [{ type: "text", text: "injected" }] });
  context.output.enqueue_assistant_parts([{
    type: "file",
    media_type: "text/plain",
    url: "/workspace/result.txt",
  }]);

  await context.input.checkpoint();
  await context.input.checkpoint();
  assert.equal(internal_messages[0].content[0].text, "injected");
  assert.equal(context.input.user_messages().length, 0);
  assert.equal(commit_count, 2);
  assert.equal(context.output.take_assistant_parts().length, 1);
  assert.equal(context.output.take_assistant_parts().length, 0);
});

test("SessionTurnContext 只按顺序收集当前 Turn 的 Tool effects", () => {
  const context = create_session_turn_context({
    session_id: "session-context-test",
    session_origin: { category: "work", type: "work" },
    turn_id: "turn-context-test",
  });
  context.effects.append([{
    type: "example.first",
    data: { value: 1 },
  }]);
  const first_snapshot = context.effects.snapshot();
  context.effects.append([{
    type: "example.second",
    data: { value: 2 },
  }]);

  assert.equal(Object.isFrozen(first_snapshot), true);
  assert.deepEqual(first_snapshot.map((effect) => effect.type), ["example.first"]);
  assert.deepEqual(
    context.effects.snapshot().map((effect) => effect.type),
    ["example.first", "example.second"],
  );
});

test("SessionTurnContext 把 Workspace env 与 Agent systems 固化为只读快照", () => {
  const context = create_session_turn_context({
    session_id: "session-context-test",
    session_origin: { category: "chat", type: "group", group_id: "group-1" },
    turn_id: "turn-context-test",
    project_root: "/workspace",
  });
  // commit 前是初始空值（尚未采集），commit 后是冻结快照。
  assert.equal(context.step.workspace_env, undefined);
  assert.deepEqual(context.step.agent_systems, []);

  context.step.commit({
    workspace_env: { REGION: "cn" },
    agent_systems: ["system"],
  });

  assert.deepEqual(context.step.workspace_env, { REGION: "cn" });
  assert.deepEqual(context.step.agent_systems, ["system"]);
  // 快照必须冻结：Block 拿到的是值，不是可以回写内核的引用。
  assert.equal(Object.isFrozen(context.step.workspace_env), true);
  assert.equal(Object.isFrozen(context.step.agent_systems), true);
});

/**
 * Block hook 不再经 SessionTurnContext 装配。
 *
 * 旧实现里 Step 通过 `step.replace_hooks()` 打开 hook 作用域、通过
 * `step.hook_context()` 取执行上下文。重构后 Block 产物由 City 编译并推送给 Agent，
 * 这两个入口连同作用域类一起被删了（见 063d6cd1e）。
 *
 * 这条断言守的是「别再把它们长回来」：Session 层不再认识 hook 作用域。
 */
test("SessionTurnContext 不再承担 Block hook 装配", () => {
  const context = create_session_turn_context({
    session_id: "session-context-test",
    session_origin: { category: "work", type: "work" },
    turn_id: "turn-context-test",
  });
  for (const removed of ["replace_hooks", "hook_context", "release_extensions", "hooks"]) {
    assert.equal(removed in context.step, false, `SessionTurnContext.step 又长回了 ${removed}`);
  }
});

test("SessionTurnContext 每步解析 Block Context 并提交独立只读结果", async () => {
  const context = create_session_turn_context({
    session_id: "session-context-test",
    session_origin: { category: "work", type: "work" },
    turn_id: "turn-context-test",
  });
  let resolve_count = 0;
  const resolver = async () => {
    resolve_count += 1;
    return [{
      source_block: "memory",
      name: "recall",
      content: "stable recall",
      trust_level: "reference",
      citations: ["memory:1"],
    }];
  };

  const first = await context.step.resolve_block_context_fragments(resolver);
  const second = await context.step.resolve_block_context_fragments(resolver);

  assert.equal(resolve_count, 2);
  assert.notEqual(first, second);
  assert.equal(second, context.step.block_context_fragments);
  assert.equal(Object.isFrozen(first), true);
  assert.equal(Object.isFrozen(first[0]), true);
  assert.equal(Object.isFrozen(first[0].citations), true);
});
