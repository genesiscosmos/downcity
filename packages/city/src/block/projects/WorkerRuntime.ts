/**
 * 一次预览或执行只创建一个独立 Worker，不复用交互式脚本的状态或 SDK。
 * 桥只接受声明的读取与暂存；结束时同时撤销未等待的读取并等待真实宿主操作收口。
 */
import type { ProjectRecords } from "./ProjectRecords.js";
import { method_input, method_output } from "../authoring/Signature.js";
import type { WorkerActionManifest } from "../WorkerModule.js";
import { object_schema } from "./ProjectResources.js";
import { randomUUID } from "node:crypto";
import { compile_cell } from "../../city/block/builtin/runtime/engine/CompileCell.js";
import { WorkerEngine } from "../../city/block/builtin/runtime/engine/WorkerEngine.js";
import { declared_reads, action_result, read_input, result_schema, type LegacySource, type BlockProject, type ReadPort } from "./BlockProject.js";
import type { BlockJsonValue } from "../index.js";

const declarations = `declare const data: any;
declare function read(input: { http: true } | {block: string; action: string; payload?: unknown} | {collection: string; op: string; arg: unknown}): Promise<any>;`;

/** 对每个 City 限制同时活动的解释器数，不允许按事件数量无限创建线程。 */
export class WorkerRuntime {
  private readonly active = new Set<AbortController>();
  private closed = false;

  close(): void {
    this.closed = true;
    for (const controller of this.active) controller.abort();
  }

  /** 同一份模块使用标准 execute({ input, context }) 与 run_action 端口。所有执行都在 Worker 内。 */
  async action(project: BlockProject, body: string, action: string, input: BlockJsonValue, read: ReadPort, signal: AbortSignal,
    manifest?: WorkerActionManifest, records?: ProjectRecords, get?: (signal: AbortSignal) => Promise<BlockJsonValue>) {
    if (manifest?.signature) method_input(manifest.signature).parse(input);
    if (manifest?.input) object_schema(manifest.input).parse(input);
    const methods = (manifest?.uses ?? []).filter(use => !use.startsWith("read:"));
    const bridge = Object.keys(project.resources?.records ?? {}).map(collection => {
      const ops = methods.filter(use => use.startsWith(collection + ".")).map(use => {
        const op = use.split(".")[1];
        return `${op}: (arg: any = {}) => read({collection:${JSON.stringify(collection)},op:${JSON.stringify(op)},arg})`;
      });
      return `${JSON.stringify(collection)}:{${ops.join(",")}}`;
    });
    // 仅已保存的旧版本可使用工程级读取授权。新动作未声明 uses 时没有读取端口权限。
    const reads = project.reads === undefined ? declared_reads(manifest ? [manifest] : [])
      : project.resources || manifest?.uses ? project.reads.filter(item =>
        manifest?.uses?.includes(`read:${item.block}.${item.action}`)) : project.reads;
    const code = `
      const invoke = async (request: any) => ({ success: true, data: await read(request) });
      return await (async (payload: any, port: any) => {
        ${body}
        const selected = (actions as any)[${JSON.stringify(action)}];
        return await selected.execute({input: payload, context: {${manifest?.http ? "http: { get: () => read({http: true}) }," : ""} city: {blocks: {run_action: port}}, records: {${bridge.join(",")}}},
          block_name: ${JSON.stringify(project.name)}, action_name: ${JSON.stringify(action)}});
      })(data, invoke);`;
    const output = action_result.parse(await this.execute(code, reads, input, read, signal, records, manifest?.http ? get : undefined));
    if (output.success && manifest?.signature) method_output(manifest.signature, output.data);
    if (output.success && manifest?.output) object_schema(manifest.output).parse(output.data);
    if (output.handoff && (!output.success || !project.instructions?.[action])) throw new Error("project_instruction_required");
    return output;
  }

  /** 安装前仅编译，不运行脚本、不读取任何业务数据。 */
  static validate(code: string) { compile_cell(code, "typescript", declarations); }

  /** 程序只能交接数据；指令固定在已经确认的版本中。 */
  async program(source: Pick<LegacySource, "code" | "reads" | "instruction">, data: BlockJsonValue, read: ReadPort, signal: AbortSignal) {
    const output = result_schema.parse(await this.execute(source.code, source.reads, data, read, signal));
    if (output.kind === "done") return output;
    if (!source.instruction) throw new Error("generated_instruction_required");
    return { ...output, instruction: source.instruction };
  }

  private async execute(code: string, reads: LegacySource["reads"], data: BlockJsonValue, read: ReadPort, signal: AbortSignal, records?: ProjectRecords, get?: (signal: AbortSignal) => Promise<BlockJsonValue>) {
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
    let response: Promise<BlockJsonValue> | undefined;
    const pending = new Set<Promise<BlockJsonValue>>();
    try {
      const result = await worker.execute({ code, declarations, program_data, descriptors: [],
        language: "typescript", execution_id: randomUUID(), timeout_ms, max_output_tokens: 4096,
      }, async (symbol, input) => {
        controller.signal.throwIfAborted();
        if (symbol !== "read" || ++count > 16) throw new Error("generated_read_denied");
        if (get && input && typeof input === "object" && Object.hasOwn(input, "http")) {
          response ??= get(controller.signal);
          pending.add(response);
          try { return await response; } finally { pending.delete(response); }
        }
        if (records && input && typeof input === "object" && Object.hasOwn(input, "collection")) {
          const operation = records.run(input);
          pending.add(operation);
          try { return await operation; } finally { pending.delete(operation); }
        }
        const request = read_input.parse(input);
        if (!reads.some(item => item.block === request.block && item.action === request.action)) {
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
