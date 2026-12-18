/**
 * Session 程序输入与交接。程序版本和输入摘要构成不可变绑定；公开接口只接受 JSON。
 * 程序与模型共享 Turn，只有显式 ask 的候选内容会交给模型，原始数据不作为用户消息写入。
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import type { JsonValue, SessionProgramContext, SessionProgramExecutor, SessionProgramInput } from "@downcity/type";
import type { SessionProgramSubmission } from "@/types/sdk/SessionProgram.js";
import type { SessionTurnContext } from "@/types/turn/SessionTurnContext.js";
import type { SessionTurnExecutionResult } from "@/types/session/SessionExecution.js";

export const program_namespace = "session_program";
const identifier = z.string().trim().min(1).max(512);
const request_schema = z.object({
  request_id: identifier,
  program_ref: z.object({ id: identifier, version: identifier }).strict(),
  data: z.json(),
}).strict();
const result_schema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("done"), value: z.json() }).strict(),
  z.object({ kind: z.literal("ask"), instruction: z.string().trim().min(1), data: z.json() }).strict(),
]);

/** JSON 对象键顺序不参与幂等身份；数组顺序参与。 */
function canonical_data(value: JsonValue): JsonValue {
  if (Array.isArray(value)) return value.map(canonical_data);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical_data(value[key]!)]));
}

/** 在首次 await 前完成校验和快照；运行时再次要求原宿主仍绑定。 */
export function bind_program(
  input: SessionProgramInput,
  owner: Pick<SessionProgramContext, "agent_id" | "session_id" | "workspace_id">,
  get_executor: () => SessionProgramExecutor | undefined,
): SessionProgramSubmission {
  const { abort_signal, ...raw } = input;
  abort_signal?.throwIfAborted();
  const request = request_schema.parse(raw);
  const expected = get_executor();
  const digest = createHash("sha256").update(JSON.stringify(canonical_data(request.data))).digest("hex");
  return {
    binding: { ref: request.program_ref, digest },
    input: { ...request, abort_signal },
    run: async turn => {
      turn.abort_signal.throwIfAborted();
      if (!expected || expected !== get_executor()) throw new Error("session_program_executor_unavailable");
      const result = await expected(request, Object.freeze({ ...owner, ...turn }));
      turn.abort_signal.throwIfAborted();
      return result_schema.parse(result);
    },
  };
}

/** 交接先写入唯一的 Turn Writer，再允许生成模型输入；重试模型不能重跑程序。 */
export async function execute_program_stage(
  program: SessionProgramSubmission,
  turn: SessionTurnContext,
): Promise<SessionTurnExecutionResult | undefined> {
  const turn_id = turn.session.turn_id;
  const abort_signal = turn.lifecycle.abort_signal;
  const result = await program.run({ turn_id, abort_signal });
  abort_signal.throwIfAborted();
  if (result.kind === "done") return { success: true, text: JSON.stringify(result.value) };
  await turn.output.assistant!.append_input({
    input_id: `program-handoff:${turn_id}`,
    kind: "program_handoff",
    content: [
      { type: "text", text: result.instruction },
      { type: "context", tag: "program_data", context: JSON.stringify(result.data) },
    ],
  });
  abort_signal.throwIfAborted();
  return undefined;
}
