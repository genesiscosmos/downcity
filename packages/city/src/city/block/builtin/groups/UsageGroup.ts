/**
 * city block `usage` 动作组。
 *
 * 关键点（中文）
 * - 口径是 user 级 token 用量，属于 Downtown 用户业务能力；city block 只做只读展示。
 * - 当前 Block 尚未接入 Downtown 用户用量接口，因此统一返回 unsupported_action，不伪造数据。
 * - 只返回 token，不做额度与费用换算：那需要计价规则和账本，口径会随定价变化失效。
 */

import { create_action } from "@/block/index.js";
import type { CityToolUsageScope } from "@/city/types/CityBlockData.js";
import { action_result, CityActionError } from "../ActionResult.js";
import { z } from "zod";

/** `usage.get` 支持的查询范围。 */
const usage_scopes = ["today", "month", "total"] as const satisfies readonly CityToolUsageScope[];

/** `usage.get` 的输入。 */
const get_usage_input = z.strictObject({
  /** Range to read: today, month or total. Defaults to today. */
  scope: z
    .enum(usage_scopes)
    .optional()
    .describe("Range to read: today, month or total. Defaults to today."),
});

/** 读取当前用户的 token 用量。 */
async function usage_get(): Promise<never> {
  throw new CityActionError({
    code: "unsupported_action",
    message:
      "User-level token usage is not available yet: this City block has no usage reader configured, "
      + "so user usage cannot be read by this action. Do not retry; tell the user usage is unavailable.",
    detail: { scope: usage_scopes },
  });
}

/** 为当前 Block 实例声明 usage 动作，使用完整名称作为目录键。 */
export function usage_actions() {
  return {
    "usage.get": create_action({
      description: "Read the current user's token usage for a range.",
      returns: "scope, user_id, input_tokens, output_tokens, cached_tokens, total_tokens",
      access: "read",
      input_schema: get_usage_input,
      execute: ({ action_name }) => action_result(action_name, () => usage_get()),
    }),
  };
}
