/**
 * Session 程序输入与交接。程序版本和输入摘要构成不可变绑定；公开接口只接受 JSON。
 * 程序与模型共享 Turn，只有显式 ask 的候选内容会交给模型，原始数据不作为用户消息写入。
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import type { JsonValue, SessionMessage, SessionProgramContext, SessionProgramExecutor, SessionProgramInput } from "@downcity/type";
import type { SessionMessageResume } from "@/types/session/SessionMessages.js";
import type { NormalizedAgentSessionPromptInput } from "@/types/sdk/AgentSessionPrompt.js";
import type { SessionAssistantOutputAdapter } from "@/session/messages/SessionAssistantOutputAdapter.js";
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
  const require_executor = () => {
    if (!expected || expected !== get_executor()) throw new Error("session_program_executor_unavailable");
    return expected;
  };
  const digest = createHash("sha256").update(JSON.stringify(canonical_data(request.data))).digest("hex");
  return {
    binding: { ref: request.program_ref, digest },
    input: { ...request, abort_signal },
    assert_bound: () => { require_executor(); },
    run: async turn => {
      turn.abort_signal.throwIfAborted();
      const result = await require_executor()(request, Object.freeze({ ...owner, ...turn }));
      turn.abort_signal.throwIfAborted();
      return result_schema.parse(result);
    },
  };
}

/** 保留独立的运行时身份，原始数据不进入模型输入。 */
export function program_prompt(program: SessionProgramSubmission): NormalizedAgentSessionPromptInput {
  const { abort_signal, request_id, program_ref } = program.input;
  return {
    program, abort_signal, request_id, input_kind: "input",
    actor: { kind: "runtime", namespace: program_namespace, object_id: program_ref.id },
    query: [{ type: "context", tag: program_namespace, context: "Program input accepted" }],
  };
}

/** 只有此协议在发起模型请求前必定关闭交接 Writer；早期记录即使没有输出也不能证明请求未发出。 */
const handoff_id = (turn_id: string) => `program-handoff:v2:${turn_id}`;
export const handoff_interrupted = "program_handoff_interrupted";

/** 仅接收原生程序产生的一对完整输入。任何额外 Part 都表示已越过已知边界。 */
export function is_program_handoff(message: SessionMessage): boolean {
  if (message.role !== "agent" || message.origin || !message.execution_id || !message.turn_id
    || message.parts.length !== 2 || message.stable_part_sequence !== 2) return false;
  const [request, handoff] = message.parts;
  if (request?.type !== "input" || request.sequence !== 1 || request.kind !== program_namespace
    || request.step_id || request.meta?.powers || request.meta?.callback || !request.meta?.program
    || handoff?.type !== "input" || handoff.sequence !== 2 || handoff.kind !== "program_handoff"
    || handoff.step_id || handoff.meta || handoff.source || handoff.input_id !== handoff_id(message.turn_id)) return false;
  const actor = request.meta.from;
  if (actor?.kind !== "runtime" || actor.namespace !== program_namespace || actor.object_id !== request.meta.program.ref.id
    || !/^inbox-request:[a-f0-9]{64}$/.test(request.input_id)
    || message.turn_id !== request.input_id.replace(/^inbox-request:/, "turn-request:")) return false;
  const [instruction, data] = handoff.content;
  if (handoff.content.length !== 2 || instruction?.type !== "text" || !instruction.text.trim()
    || data?.type !== "context" || data.tag !== "program_data") return false;
  try { JSON.parse(data.context); return true; } catch { return false; }
}

/** 恢复仅使用启动收口签发的检查点；Writer 会在真正接管时再次核对 revision 与错误身份。 */
export function program_checkpoint(history: readonly SessionMessage[], message: SessionMessage): SessionMessageResume | undefined {
  if (history.at(-1) !== message || history.some(other => other !== message && other.turn_id === message.turn_id)
    || message.role !== "agent" || message.state !== "done" || message.current_error?.code !== handoff_interrupted
    || !message.current_error.recoverable || !is_program_handoff(message)) return undefined;
  return { message_id: message.message_id, revision: message.revision, error_part_id: message.current_error.part_id };
}

/** 同一程序的不同 request_id 共享 actor。唯有原业务请求和原消息版本均匹配时才能取得续写凭据。 */
export function resume_program(program: SessionProgramSubmission, turn_id: string, message: SessionMessage | undefined,
  checkpoint: SessionMessageResume | undefined): SessionProgramSubmission {
  if (!checkpoint || message?.turn_id !== turn_id || message.message_id !== checkpoint.message_id
    || message.revision !== checkpoint.revision || message.role !== "agent" || message.current_error?.part_id !== checkpoint.error_part_id) {
    throw Object.assign(new Error("session_interrupted: program handoff unavailable"), { code: "session_interrupted", turn_id });
  }
  program.assert_bound();
  return { ...program, resume: checkpoint };
}

/** 模型可能在首个 token 落盘前中断。先持久关闭交接 Writer，再进入任一模型或工具路径。 */
export async function execute_program_stage(program: SessionProgramSubmission, turn: SessionTurnContext,
  require_model: () => Promise<void>): Promise<SessionTurnExecutionResult | undefined> {
  const output = turn.output.assistant as SessionAssistantOutputAdapter;
  if (program.resume) {
    program.assert_bound();
    await output.resume_message(program.resume);
  } else {
    const done = await run_program(program, turn);
    if (done) return done;
  }
  await require_model();
  turn.lifecycle.abort_signal.throwIfAborted();
  await output.close_current_message();
  turn.lifecycle.abort_signal.throwIfAborted();
  return undefined;
}

/** 仅首次提交可运行程序并写入交接。 */
async function run_program(program: SessionProgramSubmission, turn: SessionTurnContext): Promise<SessionTurnExecutionResult | undefined> {
  const turn_id = turn.session.turn_id;
  const abort_signal = turn.lifecycle.abort_signal;
  const result = await program.run({ turn_id, abort_signal });
  abort_signal.throwIfAborted();
  if (result.kind === "done") return { success: true, text: JSON.stringify(result.value) };
  await turn.output.assistant!.append_input({
    input_id: handoff_id(turn_id),
    kind: "program_handoff",
    content: [
      { type: "text", text: result.instruction },
      { type: "context", tag: "program_data", context: JSON.stringify(result.data) },
    ],
  });
  abort_signal.throwIfAborted();
  return undefined;
}
