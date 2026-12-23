/**
 * @file 验证统一 SessionComposer 只读取快照并返回模型输入或压缩计划。
 */

import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { MockModelClient } from "../../agent/scripts/ModelClientMock.mjs";
import {
  Agent,
  DefaultSessionComposer,
  FullHistorySessionComposer,
  Session,
} from "../../agent/bin/index.js";
import { Workspace } from "@downcity/city";

function create_input(model) {
  const canonical_messages = [{
    message_id: "user-1",
    session_id: "composer-session",
    turn_id: "turn-1",
    sequence: 1,
    revision: 1,
    visibility: "visible",
    created_at: 1,
    updated_at: 1,
    role: "user",
    parts: [{
      part_id: "text-1",
      type: "text",
      text: "hello",
    }],
  }];
  return {
    session: {
      agent_id: "composer-agent",
      session_id: "composer-session",
      project_root: "/tmp/composer-project",
      created_at: 1,
      timezone: "UTC",
    },
    state: {
      model,
      env: {},
      systems: ["Base instruction"],
      tools: {},
      instruction_system_blocks: [{
        source: "instruction",
        name: "agent",
        content: "Base instruction",
      }],
      managed_block_system_fragments: [],
      block_system_fragments: [],
      block_context_fragments: [],
    },
    purpose: "step",
    read_history: async from_sequence => structuredClone(canonical_messages.filter(message => from_sequence === undefined || message.sequence >= from_sequence)),
    derived: {
      read_checkpoint: async () => null,
      insert_checkpoint: async () => undefined,
    },
    turn: { turn_id: "turn-1", advance_count: 0 },
  };
}

test("DefaultSessionComposer 从 canonical 快照组装 Step 输入", async () => {
  const model = new MockModelClient({ modelId: "composer-model" });
  const input = create_input(model);
  const step = await new FullHistorySessionComposer().compose(input);

  assert.equal(step.messages.length, 1);
  assert.equal(step.messages[0].content[0].text, "hello");
  assert.equal(step.system_blocks[0].content, "Base instruction");
  assert.match(step.system.at(-1).content, /composer-session/);
});

test("DefaultSessionComposer 只把 Block Context 注入模型副本", async () => {
  const model = new MockModelClient({ modelId: "composer-context-model" });
  const input = create_input(model);
  input.state.block_context_fragments = [{
    source_block: "memory",
    name: "recall",
    content: "用户偏好使用中文。",
    trust_level: "reference",
  }];
  const step = await new FullHistorySessionComposer().compose(input);

  assert.match(step.messages[0].content[0].text, /extension-context/);
  assert.match(step.messages[0].content[0].text, /用户偏好使用中文/);
  assert.equal(step.messages[0].content[1].text, "hello");
});

test("Custom Composer 可以覆盖组装结果而不接触持久化", async () => {
  class CustomComposer extends DefaultSessionComposer {
    async compose(input) {
      const step = await super.compose(input);
      return {
        ...step,
        system: [
          ...step.system,
          { role: "system", content: "Custom behavior" },
        ],
      };
    }
  }

  const model = new MockModelClient({ modelId: "custom-composer-model" });
  const input = create_input(model);
  const step = await new CustomComposer().compose(input);

  assert.equal(step.system.at(-1).content, "Custom behavior");
});

test("Session system 快照与 Custom Composer 的实际模型输入一致", async () => {
  class CustomComposer extends DefaultSessionComposer {
    async compose(input) {
      const step = await super.compose(input);
      return {
        ...step,
        system: [
          ...step.system,
          { role: "system", content: "Custom snapshot behavior" },
        ],
      };
    }
  }

  class CustomSession extends Session {
    constructor(options) {
      super({ ...options, composer: new CustomComposer() });
    }
  }

  const project_root = await fs.mkdtemp(
    path.join(os.tmpdir(), "downcity-session-composer-system-"),
  );
  const agent = new Agent({
    id: "custom_composer_agent",
    model: new MockModelClient({ modelId: "custom-composer-model" }),
    session_class: CustomSession,
  });
  const workspace = new Workspace({ id: "test_workspace", path: project_root, data_root_path: path.join(project_root, "data") });
  try {
    const session = await agent.sessions.create({
      session_id: "custom_composer_session",
      workspace,
    });
    const snapshot = await session.system();
    assert.equal(snapshot.blocks.at(-1).content, "Custom snapshot behavior");
    assert.equal(snapshot.blocks.at(-1).source, "session");
  } finally {
    await agent.dispose();
    await fs.rm(project_root, { recursive: true, force: true });
  }
});

test("checkpoint 窗口包含边界 Message 并保留同 Message 后续 Part", async () => {
  const input = create_input();
  const requested = [];
  const boundary = {
    message_id: "boundary", session_id: "composer-session", sequence: 7, revision: 1,
    created_at: 1, updated_at: 1, role: "user",
    parts: [{ part_id: "covered", sequence: 1, type: "text", text: "covered" },
      { part_id: "retained", sequence: 2, type: "text", text: "retained" }],
  };
  input.derived.read_checkpoint = async () => ({
    checkpoint_id: "cp", through_message_id: "boundary", through_message_sequence: 7,
    through_part_sequence: 1, summary: JSON.stringify({ summary: "summary", retained: [] }), schema_version: 3, created_at: 1,
  });
  input.read_history = async from_sequence => { requested.push(from_sequence); return structuredClone([boundary]); };
  const composer = new DefaultSessionComposer();
  const base = await composer.compose({ ...input, purpose: "system" });
  assert.deepEqual(requested, []);
  assert.deepEqual(base.messages, []);
  const step = await composer.compose(input);
  assert.deepEqual(requested, [7]);
  assert.equal(step.messages[0].content[0].text, "retained");
  assert.equal(step.messages[0].content.length, 1);
  assert.match(step.context_system_blocks[0].content, /summary/);
});

test("自定义 Composer 的基础 system 可读取完整历史", async () => {
  class HistoryComposer extends DefaultSessionComposer {
    async compose(input) {
      const history = await input.read_history();
      const step = await super.compose(input);
      return { ...step, system_blocks: [...step.system_blocks,
        { source: "session", name: "history-count", content: String(history.length) }] };
    }
  }
  const input = create_input();
  const base = await new HistoryComposer().compose({ ...input, purpose: "system" });
  assert.equal(base.system_blocks.at(-1).content, "1");
  assert.deepEqual(base.messages, []);
});

test("Agent 的 Composer 是无状态单例，被其全部 Session 共享", async () => {
  const composer = new FullHistorySessionComposer();
  const agent = new Agent({
    id: "composer_shared_agent",
    session_composer: composer,
  });
  try {
    // 创建与 Fork 都不再产生新 Composer 实例。
    assert.equal(agent.session_composer, composer);

    const first = await agent.sessions.create();
    const second = await agent.sessions.create();
    assert.notEqual(first.id, second.id);
    assert.equal(agent.session_composer, composer);

    // 恢复缓存命中同一 Session 实例，同样不新建 Composer。
    const restored = await agent.sessions.get(first.id);
    assert.equal(restored, first);

    // Fork 产生新 Session，但 Agent 级 Composer 仍只有一个。
    const forked = await first.fork();
    assert.ok(forked.id);
    assert.notEqual(second.id, forked.id);
    assert.equal(agent.session_composer, composer);
  } finally {
    await agent.dispose();
  }
});
