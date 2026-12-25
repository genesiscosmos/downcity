/**
 * @file 验证 SessionExecutor 的上下文压力判断、模型错误恢复和输入重建。
 */

import assert from "node:assert/strict";
import test from "node:test";
import { MockModelClient } from "./ModelClientMock.mjs";

import {
  resolve_usage_ratio,
  resolve_usage_tokens,
  input_pressure, preflight_decision, response_pressure,
} from "../bin/session/context/ContextPolicy.js";
import { SessionExecutor } from "../bin/session/runner/SessionExecutor.js";
import { create_session_turn_context } from "../bin/session/loop/SessionTurnContext.js";

function create_stream_text_result(text, input_tokens, output_tokens) {
  return {
    stream: new ReadableStream({
      start(controller) {
        controller.enqueue({ type: "stream-start", warnings: [] });
        controller.enqueue({ type: "text-start", id: "text-1" });
        controller.enqueue({ type: "text-delta", id: "text-1", delta: text });
        controller.enqueue({ type: "text-end", id: "text-1" });
        controller.enqueue({
          type: "finish",
          finishReason: { unified: "stop", raw: "stop" },
          usage: {
            inputTokens: {
              total: input_tokens,
              noCache: input_tokens,
              cacheRead: 0,
              cacheWrite: 0,
            },
            outputTokens: {
              total: output_tokens,
              text: output_tokens,
              reasoning: 0,
            },
          },
        });
        controller.close();
      },
    }),
  };
}

function create_runner() {
  return new SessionExecutor({
    session_id: "compact-runner-session",
    logger: { log: async () => {} },
    is_context_limit: () => false,
    advance_context: async () => false,
  });
}


function create_turn_input(model, messages, context_window = 128_000, warnings = []) {
  return {
    turn_context: create_session_turn_context({
      session_id: "compact-runner-session",
      session_origin: { category: "work", type: "work" },
      turn_id: "compact-runner-turn",
      report_model_request_failure: (warning) => warnings.push(warning),
    }),
    resolve_step_input: async () => ({
      model,
      system: [],
      messages,
      tools: {},
      context_window,
    }),
  };
}

test("usage 优先读取 totalTokens，并在缺失时回退 input + output", () => {
  assert.equal(
    resolve_usage_tokens({
      totalTokens: 95,
      inputTokens: 80,
      outputTokens: 10,
    }),
    95,
  );
  assert.equal(
    resolve_usage_tokens({ inputTokens: 80, outputTokens: 15 }),
    95,
  );
  assert.equal(resolve_usage_tokens({}), null);
});

test("输入预算 90% 主动、超过 100% 强制，缓存和输出不改变阈值", () => {
  assert.equal(resolve_usage_ratio({ totalTokens: 84 }, 100), 0.84);
  assert.equal(input_pressure(null), "unknown");
  assert.equal(input_pressure(0.8999), "normal");
  assert.equal(input_pressure(0.90), "usage_pressure");
  assert.equal(input_pressure(1), "usage_pressure");
  assert.equal(input_pressure(1.0001), "request_budget");
  assert.equal(preflight_decision("usage_pressure", "initial", true), "usage_pressure");
  assert.equal(preflight_decision("usage_pressure", "handled", true), "send");
  assert.equal(preflight_decision("request_budget", "handled", false), "request_budget");
  for (const cached_input_tokens of [undefined, 0, 215000]) {
    const usage = { input_tokens: 225187, output_tokens: 8192, cached_input_tokens };
    assert.equal(response_pressure(usage, 250208, 0.95).pending, false);
    assert.equal(response_pressure({ ...usage, input_tokens: 225188 }, 250208, 0.5).pending, true);
  }
  assert.equal(response_pressure({ total_tokens: 95, output_tokens: 10 }, 100, 0.94).pending, false);
  assert.equal(response_pressure({ total_tokens: 95 }, 100, 0.80).pending, false);
  assert.equal(response_pressure(undefined, 100, 0.91).pending, true);
  assert.equal(response_pressure({ input_tokens: 99 }, null).pending, false);
});

test("实际输入达到可用输入预算 90% 时通过 Turn 结果请求轮末压缩", async () => {
  const model = new MockModelClient({
    modelId: "usage-trigger-model",
    doStream: async () => create_stream_text_result("done", 102_068, 600),
  });
  const result = await create_runner().execute(create_turn_input(model, [{
    role: "user",
    content: [{ type: "text", text: "latest request" }],
  }]));
  assert.equal(result.success, true, result.error);
  assert.equal(result.compact_required, true);
});

test("272K 窗口：实测约 64% 覆盖 92% 的本地高估，下一轮按增量通过预算预检", async () => {
  const logs = [];
  const runner = new SessionExecutor({ session_id: "compact-runner-session", is_context_limit: () => false,
    logger: { log: async (_, name, data) => { if (name === "[agent] context.request_budget") logs.push(data); } },
    advance_context: async () => assert.fail("不应触发压缩"),
  });
  const model = new MockModelClient({ modelId: "incremental", doStream: async () => create_stream_text_result("done", 173000, 840) });
  const messages = [];
  for (const size of [249950, 1000]) {
    messages.push({ role: "user", content: [{ type: "text", text: "文".repeat(size) }] });
    const turn = create_turn_input(model, messages, 272000);
    const resolve = turn.resolve_step_input;
    turn.resolve_step_input = async () => ({ ...await resolve(), context_diagnostics: { derived: false } });
    const result = await runner.execute(turn);
    assert.equal(result.success, true, result.error);
    assert.equal(result.compact_required, undefined);
  }
  assert.equal(logs[0].decision, "await_usage");
  assert.equal(logs[1].decision, "send");
  assert.equal(logs[0].estimate_source, "local_full");
  assert.ok(logs[0].context_window_ratio > 0.91);
  assert.ok(logs[1].local_input_tokens > logs[1].input_budget);
  assert.equal(logs[1].baseline_input_tokens, 173000);
  assert.ok(logs[1].estimated_input_tokens >= 174000 && logs[1].estimated_input_tokens < 174100);
});

test("Provider 在输出前发生可重试流错误时自动重试", async () => {
  let call_count = 0;
  const warnings = [];
  const model = {
    id: "retryable-stream-model",
    async stream() {
      call_count += 1;
      return new ReadableStream({
        start(controller) {
          controller.enqueue({
            type: "model_start",
            request_id: `request_${call_count}`,
            model_id: "retryable-stream-model",
          });
          if (call_count === 1) {
            controller.enqueue({
              type: "model_error",
              error: {
                code: "transport_error",
                message: "temporary disconnect",
                retryable: true,
              },
            });
          } else {
            controller.enqueue({ type: "text_start", content_id: "text_1" });
            controller.enqueue({ type: "text_delta", content_id: "text_1", delta: "done" });
            controller.enqueue({ type: "text_finish", content_id: "text_1" });
            controller.enqueue({
              type: "model_usage",
              usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
            });
            controller.enqueue({ type: "model_finish", finish_reason: "stop" });
          }
          controller.close();
        },
      });
    },
  };
  const messages = [{
    role: "user",
    content: [{ type: "text", text: "latest request" }],
  }];

  const result = await create_runner().execute(
    create_turn_input(model, messages, 128_000, warnings),
  );

  assert.equal(call_count, 2);
  assert.equal(result.success, true);
  assert.equal(result.text, "done");
  assert.ok(Number.isSafeInteger(warnings[0].next_retry_at_ms));
  assert.deepEqual(warnings.map(({ next_retry_at_ms, ...notice }) => notice), [{
    request_kind: "turn",
    code: "transport_error",
    message: "temporary disconnect",
    retryable: true,
    attempt: 1,
    max_attempts: 6,
    will_retry: true,
  }]);
});

test("Provider 不可重试失败会立即发送最终模型 Warning", async () => {
  const warnings = [];
  const model = {
    id: "rejected-model",
    async stream() {
      return new ReadableStream({
        start(controller) {
          controller.enqueue({
            type: "model_start",
            request_id: "request_rejected",
            model_id: "rejected-model",
          });
          controller.enqueue({
            type: "model_error",
            error: {
              code: "authentication_failed",
              message: "invalid model credential",
              retryable: false,
              provider_request_id: "provider_request_1",
            },
          });
          controller.close();
        },
      });
    },
  };
  const messages = [{
    role: "user",
    content: [{ type: "text", text: "latest request" }],
  }];

  const result = await create_runner().execute(
    create_turn_input(model, messages, 128_000, warnings),
  );

  assert.equal(result.success, false);
  assert.deepEqual(warnings, [{
    request_kind: "turn",
    code: "authentication_failed",
    message: "invalid model credential",
    retryable: false,
    attempt: 1,
    max_attempts: 1,
    will_retry: false,
    provider_request_id: "provider_request_1",
  }]);
});

test("每个 Provider Step 使用 Composer 返回的最新 canonical history", async () => {
  const provider_prompts = [];
  const compacted_messages = [{
    role: "assistant",
    content: [{ type: "text", text: "compacted checkpoint" }],
  }];
  const runner = new SessionExecutor({
    session_id: "compact-runner-session",
    logger: { log: async () => {} },
    is_context_limit: () => false,
    advance_context: async () => false,
  });
  const model = new MockModelClient({
    modelId: "history-reload-model",
    doStream: async (options) => {
      provider_prompts.push(JSON.stringify(options.prompt));
      return create_stream_text_result("done", 20, 5);
    },
  });
  const input = create_turn_input(model, [{
    role: "user",
    content: [{ type: "text", text: "history before compact" }],
  }]);
  input.resolve_step_input = async () => ({
    model,
    system: [],
    messages: compacted_messages,
    tools: {},
    context_window: 128_000,
  });

  const result = await runner.execute(input);

  assert.equal(result.success, true);
  assert.equal(provider_prompts.length, 1);
  assert.match(provider_prompts[0], /compacted checkpoint/);
  assert.doesNotMatch(provider_prompts[0], /history before compact/);
});

test("每个 Provider Step 只解析一次完整 Composer 输入", async () => {
  let provider_call_count = 0;
  let compose_count = 0;
  const model = {
    id: "single-compose-per-step-model",
    async stream() {
      provider_call_count += 1;
      const current_call = provider_call_count;
      return new ReadableStream({
        start(controller) {
          controller.enqueue({
            type: "model_start",
            request_id: `request_${current_call}`,
            model_id: "single-compose-per-step-model",
          });
          if (current_call === 1) {
            controller.enqueue({
              type: "tool_call_start",
              content_id: "tool_1",
              tool_call_id: "call_1",
              tool_name: "ping",
            });
            controller.enqueue({
              type: "tool_call_finish",
              content_id: "tool_1",
              input: {},
            });
            controller.enqueue({
              type: "model_usage",
              usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
            });
            controller.enqueue({
              type: "model_finish",
              finish_reason: "tool_call",
            });
          } else {
            controller.enqueue({ type: "text_start", content_id: "text_1" });
            controller.enqueue({
              type: "text_delta",
              content_id: "text_1",
              delta: "done",
            });
            controller.enqueue({ type: "text_finish", content_id: "text_1" });
            controller.enqueue({
              type: "model_usage",
              usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
            });
            controller.enqueue({ type: "model_finish", finish_reason: "stop" });
          }
          controller.close();
        },
      });
    },
  };
  const input = create_turn_input(model, [{
    role: "user",
    content: [{ type: "text", text: "ping" }],
  }]);
  input.resolve_step_input = async () => {
    compose_count += 1;
    return {
      model,
      system: [],
      messages: [{
        role: "user",
        content: [{ type: "text", text: "ping" }],
      }],
      tools: { ping: { execute: async () => "pong" } },
      context_window: 128_000,
    };
  };

  const result = await create_runner().execute(input);

  assert.equal(result.success, true, result.error);
  assert.equal(provider_call_count, 2);
  assert.equal(compose_count, 2);
});

test("Provider context-length error 在执行器内推进上下文后重试，用尽后返回结构化失败", async () => {
  const model = new MockModelClient({
    modelId: "context-error-model",
    doStream: async () => { throw new Error("context length exceeded"); },
  });
  let advance_count = 0;
  const runner = new SessionExecutor({
    session_id: "compact-runner-session",
    logger: { log: async () => {} },
    is_context_limit: (error) => String(error || "").includes("context length"),
    advance_context: async () => {
      advance_count += 1;
      // 始终声称已推进，验证重试次数上限与最终收口。
      return true;
    },
  });

  const result = await runner.execute(create_turn_input(model, [{
    role: "user",
    content: [{ type: "text", text: "latest request" }],
  }]));

  assert.equal(result.success, false);
  assert.match(result.error, /Context length exceeded and retries failed/);
  assert.equal(advance_count, 3);
});
