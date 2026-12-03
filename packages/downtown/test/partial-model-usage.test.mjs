/** 部分计量穿过结算输入与最近调用投影；缺失 token 不被转换为零。 */
import assert from "node:assert/strict";
import test from "node:test";
import { AISettlementRuntime } from "../bin/service/ai/AISettlementRuntime.js";
import { AIUsageRepository } from "../bin/service/ai/AIUsageRepository.js";

test("partial language metering remains unavailable with observed facts retained", async () => {
  const runtime = new AISettlementRuntime();
  const ctx = { locals: {}, metering: { model_id: "m" } };
  runtime.attach_output_metering(ctx, { usage: { input_tokens: 10, cached_input_tokens: 3 } }, "language_model", Date.now());
  assert.equal(ctx.metering.input_tokens, 7); assert.equal(ctx.metering.cached_tokens, 3); assert.equal(ctx.metering.output_tokens, undefined);
  const record = runtime.create_usage_record(ctx, "usage", "succeeded", Date.now());
  assert.equal(record.metering_status, "unavailable"); assert.equal(record.uncached_input_tokens, 7); assert.equal(record.output_tokens, null);
  const repository = new AIUsageRepository({ schema_id: "sqlite", query: async () => ({ rows: [record] }) }, {}, {});
  const { items } = await repository.list_user_recent_usage({ user_id: "user", limit: 10 });
  assert.equal(items[0].input_tokens, 10); assert.equal(items[0].output_tokens, null); assert.equal(items[0].total_tokens, null); assert.equal(items[0].reasoning_tokens, null);
});
