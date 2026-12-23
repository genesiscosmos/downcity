/**
 * Block文本模型注册及稳定惰性句柄。目录代次独立于 Town 来源，
 * 删除后保留 ID 解析失败，不隐式回退到其他模型。
 */
import type { ModelClient, ModelCall, ModelStreamEvent } from "@downcity/type";
import { createHash } from "node:crypto";
import { BlockSourceGate, track_block_source_stream } from "./BlockSourceGate.js";
import { BlockSourceFailure } from "./BlockSourceError.js";

/** 一份宿主统一持有的Block模型目录。 */
export class BlockSourceModelRegistry {
  private readonly models = new Map<string, ModelClient>();
  private generation_value = 0;

  /** 模型装卸的独立代次，不受 Downtown 登录代次影响。 */
  get generation(): number { return this.generation_value; }

  /** 注册薄适配，保持 source.id 只读且不被改写。 */
  register(id: string, source: ModelClient, gate: BlockSourceGate): ModelClient {
    if (this.models.has(id)) throw new BlockSourceFailure("duplicate_id", "Model ID is already registered", "load", 2);
    const model: ModelClient = {
      id: source.id, model_reference: source.model_reference, binding_id: source.binding_id, name: source.name ?? source.id, context_window: source.context_window, model_stream_policy: source.model_stream_policy,
      async stream(call, signal) {
        const release = gate.acquire(`model:${id}`);
        try { return track_block_source_stream(await source.stream(call, signal), release, signal); }
        catch (error) { release(); throw error; }
      },
    };
    this.models.set(id, model);
    this.generation_value++;
    return model;
  }

  /** 只退登记精确客户端来源，不接管原模型的生命周期。 */
  remove(id: string): void { if (this.models.delete(id)) this.generation_value++; }

  /** 获取当前实际实例；缺失来源不回退到当前 Downtown 或其他模型。 */
  resolve(id: string): ModelClient {
    const model = this.models.get(id);
    if (!model) throw new BlockSourceFailure("model_unavailable", "The model's Block is unavailable", "load");
    return model;
  }

  /** 通过实际登记表查询客户端来源，不从字符串前缀推断归属。 */
  owns(id: string): boolean { return this.models.has(id); }

  /** 当前可选模型列表不包含内部别名。 */
  list(): ModelClient[] { return [...this.models.values()]; }

  /** 惰性句柄每次调用解析当前代次，移除后禁止保留旧函数闭包。 */
  handle(id: string): ModelClient {
    const registry = this;
    const binding_id = this.models.get(id)?.binding_id;
    return {
      id: this.models.get(id)?.id ?? id, model_reference: this.models.get(id)?.model_reference, binding_id,
      get name() { return registry.models.get(id)?.name ?? id; },
      get context_window() { return registry.models.get(id)?.context_window; },
      get model_stream_policy() { return registry.models.get(id)?.model_stream_policy; },
      async stream(call: ModelCall, signal?: AbortSignal): Promise<ReadableStream<ModelStreamEvent>> {
        const current = registry.resolve(id);
        if (current.binding_id !== binding_id) throw new BlockSourceFailure("model_identity_changed", "BlockSource model identity requires explicit selection", "load");
        return await current.stream(call, signal);
      },
    };
  }
}

/** 工具名满足模型工具协议，编码本地 ID 避免拼接歧义。 */
export function block_source_entry_id(block_id: string, kind: "block" | "model" | "agent" | "downtown", local_id: string): string {
  if (!/^[a-z0-9][a-z0-9_-]*$/u.test(block_id)) throw new BlockSourceFailure("block_id_invalid", "Block identity is invalid", "load", 2);
  if (kind === "block") return block_id;
  return `block_${block_id}_${kind}_${createHash("sha256").update(local_id).digest("hex").slice(0, 16)}`;
}
