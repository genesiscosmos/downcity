/** Session 选模和窗口策略。保存本层配置与原始授权，恢复历史不访问模型目录。 */
import {
  ModelSet, change_model, type ModelChange, type ModelPurpose, type ModelSetConfig, parse_model_source, read_model_config, read_context_window, resolve_context_window,
  type ContextWindowPolicy, type ModelClient, type ModelConfig,
} from "@downcity/type";
import type { AgentSessionSettings } from "@/types/agent/SessionState.js";
import type { SessionOptions } from "@/types/session/SessionOptions.js";
import type { StoredSessionModel } from "@/types/store/AgentSessionConfiguration.js";
import { has_session_selection, read_session_models, read_session_selection } from "./storage/SessionModelSelection.js";
import { bind_model, with_model_effort } from "@/model/ConfiguredModel.js";
import { DeferredModelClient } from "@/model/DeferredModelClient.js";

/** 模型与窗口共用一次原子写入。单改窗口不会重新解析客户端或绑定账号。 */
export class SessionModel {
  private selected: StoredSessionModel = { config: { source: "@agent" }, binding_id: null };
  private client?: ModelClient;
  private inherited?: ModelClient;
  private pending = Promise.resolve();

  /** 聊天地址与绑定只从选模记录投影；跟随时只叠加参数，不固化 Agent 当前地址。 */
  readonly models: ModelSet<ModelPurpose, Exclude<ModelPurpose, "chat">>;

  constructor(private readonly agent: SessionOptions["agent"], private readonly store: SessionOptions["store"],
    write: (change: ModelChange) => Promise<void>) {
    this.models = new ModelSet(() => this.local_models(), () => this.agent.models, write);
  }

  private local_models(): ModelSetConfig {
    const { config, binding_id, models } = this.selected;
    if (config.source !== "@agent") {
      return { ...models, chat: { ...config, ...(binding_id ? { binding_id } : {}) } };
    }
    if (!config.params) return models ?? {};
    const chat = this.agent.models?.resolve("chat");
    return { ...models, chat: chat && { ...chat, params: { ...chat.params, ...config.params } } };
  }

  get models_config(): NonNullable<AgentSessionSettings["models"]> { return structuredClone(this.selected.models ?? {}); }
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
    const selection = read_session_selection(saved);
    const { config, binding_id: binding } = selection;
    if (config.source !== "@agent") {
      const ref = parse_model_source(config.source);
      this.client = new DeferredModelClient(ref.id, async () => bind_model(config, this.agent.resolve_model, binding), binding ?? undefined, ref);
    }
    this.selected = selection;
  }

  /** 先同步捕获用户确认的来源，再按调用顺序落盘，写失败保留现有值。 */
  async set(input: AgentSessionSettings): Promise<void> {
    const change = structuredClone(input.model_change);
    let config = input.model === undefined ? undefined : read_model_config(input.model, true);
    let requested_binding: string | undefined;
    if (change?.purpose === "chat") {
      const { chat } = change_model({}, change);
      if (chat === null) throw new Error("session_chat_disable_unsupported");
      requested_binding = chat?.binding_id;
      config = chat ? read_model_config({ source: chat.source, params: chat.params }) : { source: "@agent" };
    }
    const models = input.models === undefined ? undefined : read_session_models(input.models);
    const limit = input.context_window === null ? null : read_context_window(input.context_window);
    // 在当前调用栈内锁定选择时的账户，排队写入不能重新选择授权。
    const previous_binding = config?.source === this.selected.config.source ? this.selected.binding_id : undefined;
    const client = !config || config.source === "@agent" ? undefined : bind_model(config, this.agent.resolve_model, requested_binding ?? previous_binding);
    const task = this.pending.then(async () => {
      // 在队列中合并，避免快速连续改模型和窗口时覆盖前一次提交。
      const selection: StoredSessionModel = {
        models: change !== undefined && change?.purpose !== "chat"
          ? read_session_models(change_model(this.selected.models ?? {}, change))
          : models ?? this.selected.models,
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
    if (has_session_selection(this.selected)) await store.write_model_selection(this.selected);
  }
}
