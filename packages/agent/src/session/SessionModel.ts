/** Session 选模和窗口策略。保存本层配置与原始授权，恢复历史不访问模型目录。 */
import {
  parse_model_source, read_model_config, read_context_window, resolve_context_window,
  type ContextWindowPolicy, type ModelClient, type ModelConfig,
} from "@downcity/type";
import type { AgentSessionSettings } from "@/types/agent/SessionState.js";
import type { SessionOptions } from "@/types/session/SessionOptions.js";
import type { StoredSessionModel } from "@/types/store/AgentSessionConfiguration.js";
import { bind_model, with_model_effort } from "@/model/ConfiguredModel.js";
import { DeferredModelClient } from "@/model/DeferredModelClient.js";

/** 模型与窗口共用一次原子写入。单改窗口不会重新解析客户端或绑定账号。 */
export class SessionModel {
  private selected: StoredSessionModel = { config: { source: "@agent" }, binding_id: null };
  private client?: ModelClient;
  private inherited?: ModelClient;
  private pending = Promise.resolve();

  constructor(private readonly agent: SessionOptions["agent"], private readonly store: SessionOptions["store"]) {}

  get context_window(): ContextWindowPolicy | undefined { return this.selected.context_window; }
  /** 只在请求边界解析继承，显式配置和 fork 不保存上级快照。 */
  get window_limit(): number | undefined {
    return resolve_context_window({ ...this.agent.context_windows, session: this.context_window }).limit;
  }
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
    this.selected = { config, binding_id: binding, context_window: read_context_window(saved.context_window) };
  }

  /** 先同步捕获用户确认的来源，再按调用顺序落盘，写失败保留现有值。 */
  async set(input: AgentSessionSettings): Promise<void> {
    const config = input.model === undefined ? undefined : read_model_config(input.model, true);
    const limit = input.context_window === null ? null : read_context_window(input.context_window);
    // 在当前调用栈内锁定选择时的账户，排队写入不能重新选择授权。
    const previous_binding = config?.source === this.selected.config.source ? this.selected.binding_id : undefined;
    const client = !config || config.source === "@agent" ? undefined : bind_model(config, this.agent.resolve_model, previous_binding);
    const task = this.pending.then(async () => {
      // 在队列中合并，避免快速连续改模型和窗口时覆盖前一次提交。
      const selection: StoredSessionModel = {
        config: config ?? this.selected.config,
        binding_id: config ? client?.binding_id ?? null : this.selected.binding_id,
        context_window: limit === undefined ? this.context_window : limit ?? undefined,
      };
      await this.store.write_model_selection(selection);
      this.selected = selection;
      if (config) {
        this.inherited = undefined;
        this.client = client;
      }
    });
    this.pending = task.catch(() => {});
    await task;
  }

  /** 复制选择本身，跟随状态不展开成当前 Agent 默认值。 */
  async copy_to(store: SessionOptions["store"]): Promise<void> {
    await this.pending;
    if (this.selected.config.source !== "@agent" || this.selected.config.params || this.context_window !== undefined) await store.write_model_selection(this.selected);
  }
}
