/** City 内部的隔离实例装配。预览与正式运行使用独立配额和事件通道。 */
import { z } from "zod";
import { compile_worker_module, type WorkerModuleManifest } from "../WorkerModule.js";
import { listen_socket } from "./ProjectSocket.js";
import type { NetworkPort } from "./ProjectNetwork.js";
import { ServiceRuntime } from "./ServiceRuntime.js";
import { event_channels } from "../authoring/Event.js";
import { method_input, method_output, type BlockMethod } from "../authoring/Signature.js";
import { set_block_origin } from "../BlockOrigin.js";
import type { BlockActions, BlockContext, BlockDefinition, BlockJsonObject, BlockJsonValue } from "../index.js";
import { project_schema, project_version, schema } from "./BlockProject.js";
import { service_program } from "./ServiceWorker.js";

const frame_schema = z.strictObject({
  result: z.json(),
  events: z.array(z.strictObject({ name: z.string(), fields: z.json(), id: z.string().optional() })).max(16),
});

/** 每个 City 单独持有一组运行名额。实例停止即失效，重新启动必须重新装配。 */
export class ServiceInstances {
  private static readonly owners = new WeakMap<object, ServiceInstances>();
  private constructor() {}

  /** 以 City 自己的 Block 目录作为身份，不依赖 Agent 或工程名称。 */
  static for_city(directory: object) {
    let owner = this.owners.get(directory);
    if (!owner) {
      owner = new ServiceInstances();
      this.owners.set(directory, owner);
    }
    return owner;
  }

  private readonly running = new Set<ServiceRuntime>();
  private readonly previews = new Set<ServiceRuntime>();

  prepare(name: string, source: string) {
    const version = project_version(project_schema.parse({ name, files: { "index.ts": source } }));
    return this.create(name, version, compile_worker_module({ "index.ts": source }));
  }

  create(name: string, version: string, module: WorkerModuleManifest, preview = false, project_actions?: BlockActions) {
    const plan = module.service;
    if (!plan) throw new Error("block_service_required");
    const runtime = new ServiceRuntime(service_program(plan, module.body), !preview);
    const slots = preview ? this.previews : this.running;
    const channels = event_channels(plan.events, version);
    const actions: BlockActions = project_actions ?? Object.create(null);
    let ready = false;
    let used = false;
    const samples: BlockJsonValue[] = [];
    const call = async (method: string, args: BlockJsonValue[], signature?: BlockMethod, signal?: AbortSignal, connection?: AbortSignal) => {
      const worker = runtime.worker;
      if (!ready || !worker) throw new Error("block_service_stopped");
      const current = worker;
      return current.run(method, args, async value => {
        if (!ready || current !== runtime.worker) throw new Error("block_instance_changed");
        connection?.throwIfAborted();
        const frame = frame_schema.parse(value);
        const result = signature ? method_output(signature, frame.result) : null;
        const batch = frame.events.map(item => channels.prepare(item.name, item.fields, item.id));
        for (const publish of batch) {
          connection?.throwIfAborted();
          signal?.throwIfAborted();
          if (!ready || current !== runtime.worker) throw new Error("block_instance_changed");
          await publish();
        }
        if (preview && method === "@message") {
          samples.push(frame.events);
          if (Buffer.byteLength(JSON.stringify(samples)) > 65536) throw new Error("generated_result_too_large");
        }
        return result;
      }, signal, connection);
    };
    // 工程的公开入口由 BlockProjects 统一绑定 Work Session 和版本检查。
    if (!project_actions && !preview) for (const signature of plan.methods) {
      actions[signature.name] = {
        access: signature.access, description: signature.description, input_schema: schema(method_input(signature)),
        execute: async ({ input, context }: { input: BlockJsonValue; context: BlockContext }) => {
          const payload = input as BlockJsonObject;
          const data = await call(signature.name, [payload], signature, context.call.abort_signal);
          return { success: true, data };
        },
      };
    }
    const start = async (signal: AbortSignal) => {
      if (used) throw new Error("block_instance_reused");
      if (slots.size >= (preview ? 1 : 4)) throw new Error("block_service_capacity");
      used = true;
      slots.add(runtime);
      try {
        await runtime.start(signal);
        signal.throwIfAborted();
        channels.start();
        ready = true;
      } catch (error) {
        await stop();
        throw error;
      }
    };
    const stop = async () => {
      ready = false;
      channels.stop();
      try { await runtime.stop(); } finally { slots.delete(runtime); }
    };
    const block: BlockDefinition = {
      name, title: plan.title, description: plan.title, version, actions, events: channels.events,
      initialize: context => start(context.abort_signal), dispose: stop,
    };
    set_block_origin(block, { source: "project", execution: "worker", version });
    // 仅模拟来源持有此端口，Agent 目录没有 receive 动作。
    return { block, start, stop, runtime, samples,
      sample: (message: BlockJsonValue, signal: AbortSignal) => call("@message", [message], undefined, signal),
      activate(network: NetworkPort, lifetime: AbortSignal, check: () => void) {
        const socket = plan.socket;
        if (!socket || preview) return;
        runtime.activate(generation => {
          const signal = AbortSignal.any([lifetime, generation]);
          return listen_socket(signal, () => {
            check();
            return network.connect({ url: socket.url }, name, version, signal);
          }, async () => ({ frame: socket.frame, capture: () => async (message, connection) => {
            check();
            await call("@message", [message], undefined, signal, connection);
          } }));
        });
      },
      invoke: (signature: BlockMethod, input: BlockJsonValue, signal: AbortSignal) =>
        call(signature.name, [method_input(signature).parse(input) as BlockJsonValue], signature, signal),
      receive: (message: BlockJsonValue) => call("receive", [message]) };
  }
}
