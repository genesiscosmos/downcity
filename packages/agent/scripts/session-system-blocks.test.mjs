/**
 * @file 验证 SDK session system blocks 的稳定分层顺序。
 *
 * 关键点（中文）
 * - 测试编译后的 bin 输出，避免测试文件依赖 TS 源码加载器。
 * - Agent 身份与 Downcity core 由 SDK 注入，不能被调用方 instruction 替代。
 * - 身份块必须同时给出 agent name 与 id，且不携带项目路径。
 */

import test from "node:test";
import assert from "node:assert/strict";

import { create_instruction_system_blocks } from "../bin/agent/AgentInstructions.js";
import { build_session_system_blocks } from "../bin/session/input/SessionSystem.js";

test("instruction blocks keep identity, custom instruction, and Downcity core in order", () => {
  const blocks = create_instruction_system_blocks({
    agent_id: "reviewer",
    host_prompt: { delivery: "Use a top-level Markdown fence labeled `iui`." },
    agent_name: "Code Reviewer",
    instruction: ["你是这个项目的工程 agent。"],
  });

  assert.deepEqual(
    blocks.map((block) => `${block.source}:${block.name}`),
    ["instruction:agent", "instruction:host", "core:default"],
  );
  assert.match(blocks[0].content, /^# Agent Identity/);
  assert.match(blocks[0].content, /You are "Code Reviewer" \(agent id: reviewer\)\./);
  assert.match(blocks[0].content, /你是这个项目的工程 agent。$/);
  assert.match(blocks[1].content, /Markdown fence labeled `iui`/);
  const core = blocks[2].content;
  assert.match(core, /^# Session Behavior/);
  assert.doesNotMatch(core, /ui\.show/);
  assert.doesNotMatch(core, /write it as a project document/);
  assert.doesNotMatch(core, /\/tmp\/downcity-project|current year|# Project Runtime|\.downcity\/(agents|memory|public)/i);
});

test("identity block falls back to agent id when name is empty", () => {
  const blocks = create_instruction_system_blocks({
    agent_id: "reviewer",
    session: { type: "chat", kind: "channel" },
    agent_name: "  ",
    instruction: [],
  });

  assert.deepEqual(
    blocks.map((block) => `${block.source}:${block.name}`),
    ["instruction:agent", "core:default"],
  );
  assert.doesNotMatch(blocks[1].content, /ui\.show/);
  assert.match(blocks[0].content, /You are "reviewer" \(agent id: reviewer\)\./);
});

test("session system blocks are ordered as identity, instruction, core, block, session", async () => {
  const blocks = await build_session_system_blocks({
    agent_id: "agent-test",
    project_root: "/tmp/downcity-project",
    session_id: "session-test",
    created_at: Date.UTC(2026, 6, 9, 8, 0, 0),
    timezone: "Asia/Shanghai",
    get_instruction_system_blocks: () =>
      create_instruction_system_blocks({
        agent_id: "agent-test",
        session: { type: "work", kind: "work" },
        agent_name: "Agent Test",
        instruction: ["使用中文回复。"],
      }),
    get_managed_block_system_fragments: async () => [],
    get_block_system_fragments: async () => [
      {
        source: "block",
        name: "task",
        content: "# Task Block\n\n任务插件说明。",
      },
    ],
  });

  assert.deepEqual(
    blocks.map((block) => `${block.source}:${block.name}`),
    [
      "instruction:agent",
      "core:default",
      "block:task",
      "session:context",
    ],
  );
  assert.match(blocks[0].content, /You are "Agent Test" \(agent id: agent-test\)\./);
  assert.match(blocks[0].content, /使用中文回复。$/);
  assert.match(blocks[1].content, /write it as a project document/);
  assert.doesNotMatch(blocks[1].content, /ui\.show/);
  assert.equal(blocks[2].content, "# Task Block\n\n任务插件说明。");
  const context = blocks[3].content;
  assert.match(context, /^Current session context:/);
  assert.match(context, /This session is "session-test"\./);
  assert.match(context, /The current project root is "\/tmp\/downcity-project"\./);
  assert.match(context, /This session was created at 2026-07-09T08:00:00\.000Z, with Asia\/Shanghai as its reference timezone\./);
  // session block 只描述 session 自身，不得重复 agent 身份。
  assert.doesNotMatch(context, /agent-test|Agent Test|[\u3400-\u9fff]/u);
});
