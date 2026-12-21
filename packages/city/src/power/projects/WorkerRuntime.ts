/**
 * 一次预览或执行只创建一个独立 Worker，不复用交互式脚本的状态或 SDK。
 * 桥只接受逐项声明的读取；结束时同时撤销未等待的读取并等待真实宿主操作收口。
 */
import { randomUUID } from "node:crypto";
import { WorkerEngine } from "../../city/power/builtin/runtime/engine/WorkerEngine.js";
import { action_result, read_input, result_schema, type LegacySource, type PowerProject, type ReadPort } from "./PowerProject.js";
import type { PowerJsonValue } from "../index.js";

const declarations = `declare const data: any;
declare function read(input: {power: string; action: string; payload?: unknown}): Promise<any>;`;

/** 对每个 City 限制同时活动的解释器数，不允许按事件数量无限创建线程。 */
export class WorkerRuntime {
  private readonly active = new Set<AbortController>();
  private closed = false;

  close(): void {
    this.closed = true;
    for (const controller of this.active) controller.abort();
  }

  /** 同一份模块使用标准 execute({ input, context }) 与 run_action 端口。所有执行都在 Worker 内。 */
  async action(project: PowerProject, body: string, action: string, input: PowerJsonValue, read: ReadPort, signal: AbortSignal) {
    const code = `
      const invoke = async (request: any) => ({ success: true, data: await read(request) });
      return await (async (payload: any, port: any) => {
        ${body}
        const selected = (actions as any)[${JSON.stringify(action)}];
        return await selected.execute({input: payload, context: {city: {powers: {run_action: port}}},
          power_name: ${JSON.stringify(project.name)}, action_name: ${JSON.stringify(action)}});
      })(data, invoke);`;
    const output = action_result.parse(await this.execute(code, project.reads, input, read, signal));
    if (output.handoff && (!output.success || !project.instructions?.[action])) throw new Error("project_instruction_required");
    return output;
  }

  /** 只恢复历史审批代码，不能通过新工程声明进入。 */
  async legacy(source: LegacySource, data: PowerJsonValue, read: ReadPort, signal: AbortSignal) {
    const output = result_schema.parse(await this.execute(source.code, source.reads, data, read, signal));
    if (output.kind === "done") return output;
    if (!source.instruction) throw new Error("generated_instruction_required");
    return { ...output, instruction: source.instruction };
  }

  private async execute(code: string, reads: PowerProject["reads"], data: PowerJsonValue, read: ReadPort, signal: AbortSignal) {
    signal.throwIfAborted();
    if (this.closed) throw new Error("generated_engine_closed");
    if (this.active.size >= 4) throw new Error("generated_engine_busy");
    const program_data = JSON.stringify(data);
    if (Buffer.byteLength(program_data) > 262144) throw new Error("generated_input_too_large");
    const controller = new AbortController();
    const worker = new WorkerEngine();
    this.active.add(controller);
    const timeout_ms = 15000;
    const timer = setTimeout(() => controller.abort(new Error("generated_timeout")), timeout_ms);
    const abort = () => controller.abort(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    let release: Promise<void> | undefined;
    controller.signal.addEventListener("abort", () => { release = worker.dispose(); }, { once: true });
    let count = 0;
    const pending = new Set<Promise<PowerJsonValue>>();
    try {
      const result = await worker.execute({ code, declarations, program_data, descriptors: [],
        language: "typescript", execution_id: randomUUID(), timeout_ms, max_output_tokens: 4096,
      }, async (symbol, input) => {
        controller.signal.throwIfAborted();
        if (symbol !== "read" || ++count > 16) throw new Error("generated_read_denied");
        const request = read_input.parse(input);
        if (!reads.some(item => item.power === request.power && item.action === request.action)) {
          throw new Error("generated_read_undeclared");
        }
        const operation = read(request, controller.signal);
        pending.add(operation);
        try { return await operation; } finally { pending.delete(operation); }
      });
      controller.signal.throwIfAborted();
      if (result.error) throw new Error(result.error);
      if (Buffer.byteLength(JSON.stringify(result.value)) > 65536) throw new Error("generated_result_too_large");
      return result.value;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      controller.abort();
      try { await Promise.allSettled([...pending]); await release; }
      finally { this.active.delete(controller); }
    }
  }
}
