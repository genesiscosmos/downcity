/** Session 独立选模。保存用户配置与原始授权，恢复历史不访问模型目录。 */
import { parse_model_source, read_model_config, type ModelClient, type ModelConfig } from "@downcity/type";
import type { SessionOptions } from "@/types/session/SessionOptions.js";
import type { StoredSessionModel } from "@/types/store/AgentSessionConfiguration.js";
import { bind_model, with_model_effort } from "@/model/ConfiguredModel.js";
import { DeferredModelClient } from "@/model/DeferredModelClient.js";

/** 每次配置提交后替换客户端，正在运行的 Turn 继续持有旧引用。 */
export class SessionModel {
  private selected: StoredSessionModel = { config: { source: "@agent" }, binding_id: null };
  private client?: ModelClient;
  private inherited?: ModelClient;
  private pending = Promise.resolve();

  constructor(private readonly agent: SessionOptions["agent"], private readonly store: SessionOptions["store"]) {}

  get config(): ModelConfig { return structuredClone(this.selected.config); }

  /** 相同配置保持对象身份稳定，保证失败步骤重试能检测到真实的模型变化。 */
  get model(): ModelClient | undefined {
    const { source, params } = this.selected.config;
    if (source !== "@agent") return this.client;
    const current = this.agent.model;
    if (!current || !params?.reasoning_effort) return current;
    if (current !== this.inherited) {
      const effort = params.reasoning_effort;
      this.client = new DeferredModelClient(current.id, async () => with_model_effort(current, effort), current.binding_id, current.model_reference);
      this.inherited = current;
    }
    return this.client;
  }

  /** 恢复和 fork 均保留原始授权，模型可用性只在执行时检查。 */
  async initialize(): Promise<void> {
    const saved = await this.store.read_model_selection();
    if (!saved) return;
    const config = read_model_config(saved.config, true);
    const binding = saved.binding_id;
    if (binding !== null && (typeof binding !== "string" || !binding.trim() || config.source === "@agent")) throw new Error("session_model_binding_invalid");
    if (config.source !== "@agent") {
      const ref = parse_model_source(config.source);
      this.client = new DeferredModelClient(ref.id, async () => bind_model(config, this.agent.resolve_model, binding), binding ?? undefined, ref);
    }
    this.selected = { config, binding_id: binding };
  }

  /** 先同步捕获用户确认的来源，再按调用顺序落盘，写失败保留现有值。 */
  async set(input: ModelConfig): Promise<void> {
    const config = read_model_config(input, true);
    // 在当前调用栈内锁定选择时的账户，排队写入不能重新选择授权。
    const same_source = config.source === this.selected.config.source;
    const previous_binding = same_source ? this.selected.binding_id : undefined;
    const client = config.source === "@agent" ? undefined : bind_model(config, this.agent.resolve_model, previous_binding);
    const selection = { config, binding_id: client?.binding_id ?? null };
    const task = this.pending.then(async () => {
      await this.store.write_model_selection(selection);
      this.selected = selection;
      this.inherited = undefined;
      this.client = client;
    });
    this.pending = task.catch(() => {});
    await task;
  }

  /** 复制选择本身，跟随状态不展开成当前 Agent 默认值。 */
  async copy_to(store: SessionOptions["store"]): Promise<void> {
    await this.pending;
    if (this.selected.config.source !== "@agent" || this.selected.config.params) await store.write_model_selection(this.selected);
  }
}
