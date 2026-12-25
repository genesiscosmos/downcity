/**
 * 可重复的本地 Session Prompt 基准：真实 SDK、SQLite Worker、本地无网络模型。
 * 从已构建 bin 运行；仅输出时序、查询次数和加载规模，不输出正文。
 * usage 固定为低值以避免自动压缩；长会话使用合法稳定 User 边界的累计 checkpoint。
 */
import assert from "node:assert/strict";
import os from "node:os";
import { readFileSync as read_file_sync } from "node:fs";
import { createHash as create_hash } from "node:crypto";
import { Agent } from "../bin/index.js";
import { AgentSessionStorage } from "../bin/session/storage/agent-db/AgentSessionStorage.js";

const repetitions = Number(process.env.BENCH_REPETITIONS ?? 9);
assert.ok(Number.isSafeInteger(repetitions) && repetitions >= 3 && repetitions <= 100);
const original_page = AgentSessionStorage.prototype.list_message_page;
const original_message = AgentSessionStorage.prototype.read_message;
const original_input = AgentSessionStorage.prototype.read_input;
let counters;
AgentSessionStorage.prototype.list_message_page = async function (...args) {
  const page = await original_page.apply(this, args);
  if (counters) { counters.pages++; counters.loaded_messages += page.length; }
  return page;
};
for (const [name, original] of [["read_message", original_message], ["read_input", original_input]]) {
  AgentSessionStorage.prototype[name] = async function (...args) {
    if (counters) counters.identity_reads++;
    return await original.apply(this, args);
  };
}

/** 不引入 provider、网络或人为 sleep；首文本在完整协议校验后由 SDK 记录。 */
const model = {
  id: "local-prompt-benchmark", context_window: 1_000_000,
  async stream() {
    return new ReadableStream({ start(controller) {
      for (const event of [
        { type: "model_start", request_id: "stub", model_id: model.id },
        { type: "text_start", content_id: "text" },
        { type: "text_delta", content_id: "text", delta: "ok" },
        { type: "text_finish", content_id: "text" },
        { type: "model_usage", usage: { input_tokens: 100, output_tokens: 1, total_tokens: 101 } },
        { type: "model_finish", finish_reason: "stop" },
      ]) controller.enqueue(event);
      controller.close();
    } });
  },
};

/** 单场景固定 seed；warm 仅排除首次冻结与占用恢复，cold 每次重建 Session facade。 */
async function run_scenario(name, history_count, checkpoint, cold) {
  const agent = new Agent({ id: `benchmark-${name}`, model, instruction: "Local benchmark." });
  const timing = [];
  agent.get_logger().log = async (_level, message, data) => {
    if (message === "[agent] prompt.timing") {
      timing.push(data);
      if (data.phase === "accepted" && counters) counters.submission_identity_reads = counters.identity_reads;
    }
  };
  try {
    let session = await agent.sessions.create({ type: "chat", kind: "conversation" });
    const session_id = session.id;
    const store = await agent.sessions.read_session_storage(session_id, "chat");
    let boundary;
    for (let index = 1; index <= history_count; index++) {
      const message = await store.create_message({
        message_id: `seed-${index}`, session_id, role: "user", revision: 1,
        created_at: index, updated_at: index,
        parts: [{ part_id: `seed-part-${index}`, sequence: 1, type: "text", text: "benchmark fixture ".repeat(32) }],
      });
      if (index === history_count - 20) boundary = message;
    }
    if (checkpoint) {
      assert.ok(boundary);
      const derived = store.derived_store("adaptive_part");
      await derived.insert_checkpoint({
        checkpoint_id: "benchmark-checkpoint", through_message_id: boundary.message_id,
        through_message_sequence: boundary.sequence, through_part_sequence: 1,
        summary: JSON.stringify({ summary: "Earlier benchmark context.", retained: [] }), schema_version: 3, created_at: Date.now(),
      }, await derived.read_checkpoint_guard(), null);
    }
    // 首轮是预热，不计入重复样本。
    assert.equal((await (await session.prompt({ query: "warmup", request_id: "warmup" })).finished).success, true);
    const samples = [];
    for (let index = 0; index < repetitions; index++) {
      let open_ms = 0;
      if (cold) {
        assert.equal(agent.sessions.release(session_id, "chat"), true);
        const open_at = performance.now();
        session = await agent.sessions.get(session_id, "chat");
        open_ms = performance.now() - open_at;
      }
      timing.length = 0;
      counters = { identity_reads: 0, submission_identity_reads: 0, pages: 0, loaded_messages: 0 };
      const started_at = performance.now();
      const handle = await session.prompt({ query: "measure", request_id: `sample-${index}` });
      const accepted_at = performance.now();
      const result = await handle.finished;
      assert.equal(result.success, true, result.error);
      const completed = timing.findLast(item => item.phase === "completed");
      assert.ok(completed, "Build SDK with prompt timing before running benchmark");
      assert.ok(completed.request_to_first_text_ms !== null);
      samples.push({ open_ms, submit_to_accepted_ms: completed.submit_to_accepted_ms,
        accepted_to_request_ms: completed.accepted_to_request_ms,
        request_to_first_text_ms: completed.request_to_first_text_ms,
        total_ms: performance.now() - started_at, public_accept_ms: accepted_at - started_at, ...counters });
      counters = undefined;
    }
    const median = Object.fromEntries(Object.keys(samples[0]).map(key => {
      const values = samples.map(item => item[key]).sort((left, right) => left - right);
      return [key, values[Math.floor(values.length / 2)]];
    }));
    return { name, history_count, checkpoint, cold, median, samples };
  } finally { counters = undefined; await agent.dispose(); }
}

try {
  const scenarios = [];
  for (const args of [["short_warm", 4, false, false], ["long_warm", 1000, true, false], ["long_first_load", 1000, true, true]]) {
    scenarios.push(await run_scenario(...args));
  }
  console.log(JSON.stringify({ environment: { node: process.version, platform: process.platform,
    arch: process.arch, cpu: os.cpus()[0]?.model, repetitions, model: "local zero-delay stub",
    storage: "Agent standalone SQLite Worker", first_load: "Session facade reconstruction; Worker and OS caches remain warm",
    log_sink: "in-memory timing collector; regular console/file logging excluded",
    sample_growth: "one warmup and each measured prompt append a user and agent message; samples share a growing Session",
    fingerprints: Object.fromEntries(["session/Session", "session/SessionPromptTiming", "session/loop/SessionLoop", "session/input/StepInput",
      "session/input/composer/DefaultSessionComposer", "session/input/composer/FullHistorySessionComposer", "session/storage/agent-db/AgentSessionStorage"]
      .flatMap(module_path => [[`src/${module_path}.ts`, `../src/${module_path}.ts`], [`bin/${module_path}.js`, `../bin/${module_path}.js`]])
      .map(([name, relative_path]) => [name, create_hash("sha256").update(read_file_sync(new URL(relative_path, import.meta.url))).digest("hex")])),
  }, scenarios }, null, 2));
} finally {
  AgentSessionStorage.prototype.list_message_page = original_page;
  AgentSessionStorage.prototype.read_message = original_message;
  AgentSessionStorage.prototype.read_input = original_input;
}
