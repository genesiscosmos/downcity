/**
 * City Block 的 Agent 执行 Registry。
 *
 * 关键点（中文）
 * - Registry 只持有 City Block 唯一实例，不拥有实例生命周期。
 * - 同一代次的所有执行入口共用占用记录，撤销后不允许旧工具继续使用。
 * - 工具与 Hook 在这里编译成 Agent 可直接调用的产物；执行时只有编译产物与
 *   容器运行时端口参与，不再回到 Registry 做二次查找。
 */

import { AsyncLocalStorage } from "node:async_hooks";
import { block_manifest, to_block_view } from "@/block/core/BlockCatalog.js";
import { block_origin } from "../BlockOrigin.js";
import type {
  BlockActionResult,
  BlockAvailability,
  BlockDefinition,
  BlockReadView,
  BlockView,
} from "@/block/index.js";
import type { AgentBlockRuntime } from "@/block/types/BlockExecutionRuntime.js";
import type { BlockCallSite, BlockCallSiteOverride, BlockRuntimeHost } from "@/block/types/BlockCallSite.js";
import type { BlockSnapshot } from "@/block/index.js";
import type { BlockRuntimeRecord } from "@/block/types/BlockRuntimeRecord.js";
import type { AgentTool as Tool, JsonValue, ToolHookSet } from "@downcity/type";
import type {
  EffectHook,
  GuardHook,
  PipelineHook,
} from "@downcity/type";
import { compile_block_tool, compile_session_hooks, event_summaries, to_action_summary, session_denial } from "./BlockCompiler.js";
import type { ServiceCall } from "../authoring/ServiceCall.js";
import { execute_block_action } from "@/block/core/BlockActionExecution.js";
import { assert_public_execution_input } from "./BlockPrivateValues.js";
import type {
  BlockRegistryChange,
  BlockRegistrySubscriber,
  BlockRegistryUnsubscribe,
} from "@/block/types/BlockRegistry.js";

function normalize_block_name(block_name: string): string {
  return String(block_name || "").trim();
}

/** 按检查点合并多个 Block 的处理器；顺序由输入顺序决定。 */
function merge_tool_hook_sets(sets: readonly ToolHookSet[]): ToolHookSet {
  const pipeline: Record<string, readonly PipelineHook[]> = {};
  const guard: Record<string, readonly GuardHook[]> = {};
  const effect: Record<string, readonly EffectHook[]> = {};
  const append = <THandler>(
    target: Record<string, readonly THandler[]>,
    source: Readonly<Record<string, readonly THandler[]>>,
  ): void => {
    for (const [point_name, handlers] of Object.entries(source)) {
      target[point_name] = [...(target[point_name] ?? []), ...handlers];
    }
  };
  for (const set of sets) {
    append(pipeline, set.pipeline);
    append(guard, set.guard);
    append(effect, set.effect);
  }
  return Object.freeze({
    pipeline: Object.freeze(pipeline),
    guard: Object.freeze(guard),
    effect: Object.freeze(effect),
  });
}

function create_record(block: BlockDefinition): BlockRuntimeRecord {
  let retired = false;
  let users = 0;
  let finish: (() => void) | undefined;
  return {
    block, registered_at: Date.now(),
    get retired() { return retired; },
    async use(operation) {
      if (retired) throw new Error(`Block retired: ${block.name}`);
      users++;
      try { return await operation(); }
      finally { if (--users === 0) finish?.(); }
    },
    async retire() {
      retired = true;
      if (users) await new Promise<void>(resolve => { finish = resolve; });
    },
  };
}

function to_block_snapshot(record: BlockRuntimeRecord): BlockSnapshot {
  const block = record.block;
  return {
    ...block_manifest(block),
    status: "ready",
    registered_at: record.registered_at,
    updated_at: record.registered_at,
  };
}

/**
 * BlockRegistry：City 唯一 Block 注册与调用实现。
 */
export class BlockRegistry {
  /** 每个 Registry 独立跟踪当前异步调用路径，已返回的祖先不约束后续定时任务。 */
  private readonly calls = new AsyncLocalStorage<readonly {
    /** 规范化的 Block 名称与 Action 名称组成的唯一键。 */
    key: string;
    /** 同一审批回调内可能接收另一条独立工具请求。 */
    tool_call_id?: string;
    /** 无审批只读入口的下游也只能调用无审批的读操作。 */
    read_only: boolean;
    /** 仅仍在执行的节点参与回环检查。 */
    active: boolean;
  }[]>();
  private readonly records = new Map<string, BlockRuntimeRecord>();

  /** Block 配置变化订阅器。 */
  private readonly change_subscribers = new Set<BlockRegistrySubscriber>();

  constructor(blocks: BlockDefinition[] = []) {
    for (const block of blocks) {
      this.register_sync(block);
    }
  }

  /** 订阅 Block 配置的后续变化。 */
  subscribe_change(
    subscriber: BlockRegistrySubscriber,
  ): BlockRegistryUnsubscribe {
    this.change_subscribers.add(subscriber);
    return () => {
      this.change_subscribers.delete(subscriber);
    };
  }

  /**
   * 把当前 Block 集合编译为 Agent 可直接调用的工具。
   *
   * 关键点（中文）：编译由 City 统一完成，捕获登记时的执行记录。
   */
  tools(host: BlockRuntimeHost): Record<string, Tool> {
    const tools: Record<string, Tool> = {};
    for (const record of this.active_records()) {
      const { block } = record;
      const tool = compile_block_tool(record, host);
      if (!tool) continue;
      tools[String(block.name || "").trim()] = tool;
    }
    return tools;
  }

  /** 把当前 Block 集合编译为按检查点索引的处理器。 */
  hooks(host: BlockRuntimeHost): ToolHookSet {
    return merge_tool_hook_sets(
      this.active_records().map(record => compile_session_hooks(record, host)),
    );
  }

  /** 返回当前仍然有效的 block 定义，顺序稳定。 */
  private active_records(): BlockRuntimeRecord[] {
    return Array.from(this.records.values())
      .filter((record) => !record.retired)
      .sort((left, right) => left.block.name.localeCompare(right.block.name));
  }

  /**
   * 创建绑定当前调用来源的 Block 调用面。
   *
   * 关键点（中文）：只服务 Block 之间的嵌套调用，不进入 Agent；
   * 来源身份由容器闭合，调用方无法伪造或丢失。
   */
  blocks_for(host: BlockRuntimeHost, site: BlockCallSite): AgentBlockRuntime {
    return {
      has: (block_name) => this.has(block_name),
      get: (block_name) => this.get(block_name),
      status: (block_name) => this.status(block_name),
      snapshots: () => this.snapshots(),
      list: () => this.list(),
      read: (params) => this.read(params),
      availability: async (block_name) =>
        await this.availability(host, site, block_name),
      run_action: async (params) => await this.run_action({
        host,
        site,
        block: params.block,
        action: params.action,
        ...(params.payload === undefined ? {} : { payload: params.payload }),
        ...(params.execution_context ? { execution_context: params.execution_context } : {}),
      }),
      pipeline: async (point_name, value) =>
        await this.pipeline(host, site, point_name, value),
      guard: async (point_name, value) =>
        await this.guard(host, site, point_name, value),
      effect: async (point_name, value) =>
        await this.effect(host, site, point_name, value),
      resolve: async (point_name, value) =>
        await this.resolve(host, site, point_name, value),
    };
  }

  /**
   * 注册单个 block。
   *
   * 说明（中文）：同名注册表示替换；Block 生命周期已经由 City 完成。
   */
  async register(block: BlockDefinition): Promise<BlockSnapshot> {
    const key = normalize_block_name(block.name);
    if (!key) {
      throw new Error("Block name is required");
    }
    if (this.records.has(key)) {
      await this.unregister(key);
    }
    return this.register_sync(block);
  }

  /** 同步提交整批已初始化实例，校验全部身份后才改变目录并通知观察者。 */
  register_batch(blocks: readonly BlockDefinition[]): void {
    const ids = new Set<string>();
    for (const block of blocks) {
      const id = normalize_block_name(block.name);
      if (!id || ids.has(id) || this.records.has(id)) throw new Error(`Block batch identity conflict: ${id}`);
      ids.add(id);
    }
    for (const block of blocks) this.records.set(block.name.trim(), create_record(block));
    for (const block of blocks) this.publish_change({ type: "register", block_name: block.name.trim() });
  }

  /** 同步注册一个已经由 City 启动的 Block 执行实例。 */
  private register_sync(block: BlockDefinition): BlockSnapshot {
    const key = normalize_block_name(block.name);
    if (!key) {
      throw new Error("Block name is required");
    }
    if (this.records.has(key)) {
      throw new Error(`Block already registered: ${key}`);
    }

    const record = create_record(block);
    this.records.set(key, record);
    this.publish_change({ type: "register", block_name: key });
    return to_block_snapshot(record);
  }

  /**
   * 从 Registry 卸载指定 block。
   *
   * 关键点（中文）：先移除可见入口，再等待真实在途调用。
   */
  async unregister(block_name: string): Promise<boolean> {
    const key = normalize_block_name(block_name);
    if (!key) return false;
    const record = this.records.get(key);
    if (!record) return false;

    this.records.delete(key);
    const drained = record.retire();
    this.publish_change({ type: "unregister", block_name: key });
    await drained;
    return true;
  }

  /** 将 Block 配置变化发布给 Agent 等持有者。 */
  private publish_change(change: BlockRegistryChange): void {
    for (const subscriber of this.change_subscribers) {
      try {
        subscriber(change);
      } catch {
        // 观察者失败不能回滚已经完成的 Block 配置修改。
      }
    }
  }

  /** 卸载全部 block。 */
  async unregister_all(): Promise<void> {
    for (const name of Array.from(this.records.keys())) {
      await this.unregister(name);
    }
  }

  /** 判断 block 是否已注册且 ready。 */
  is_ready(block_name: string): boolean {
    return this.records.has(normalize_block_name(block_name));
  }

  /** 读取单个 block 快照。 */
  status(block_name: string): BlockSnapshot | null {
    const record = this.records.get(normalize_block_name(block_name));
    return record ? to_block_snapshot(record) : null;
  }

  /** 判断 block 是否已注册。 */
  has(block_name: string): boolean {
    return this.records.has(normalize_block_name(block_name));
  }

  /** 运行 pipeline 点。 */
  async pipeline<T = JsonValue>(
    host: BlockRuntimeHost,
    site: BlockCallSite,
    point_name: string,
    value: T,
  ): Promise<T> {
    const key = String(point_name || "").trim();
    if (!key) return value;
    let current = value as JsonValue;
    for (const record of this.records.values()) {
      const handlers = record.block.session_hooks?.pipeline?.[key] || [];
      for (const handler of handlers) {
        current = await record.use(() => handler({
          context: host.context_for(record.block.name, site),
          value: current,
          block: record.block.name,
        }));
      }
    }
    return current as T;
  }

  /** 运行 guard 点。 */
  async guard<T = JsonValue>(
    host: BlockRuntimeHost,
    site: BlockCallSite,
    point_name: string,
    value: T,
  ): Promise<void> {
    const key = String(point_name || "").trim();
    if (!key) return;
    for (const record of this.records.values()) {
      const handlers = record.block.session_hooks?.guard?.[key] || [];
      for (const handler of handlers) {
        await record.use(() => handler({
          context: host.context_for(record.block.name, site),
          value: value as JsonValue,
          block: record.block.name,
        }));
      }
    }
  }

  /** 运行 effect 点。 */
  async effect<T = JsonValue>(
    host: BlockRuntimeHost,
    site: BlockCallSite,
    point_name: string,
    value: T,
  ): Promise<void> {
    const key = String(point_name || "").trim();
    if (!key) return;
    for (const record of this.records.values()) {
      const handlers = record.block.session_hooks?.effect?.[key] || [];
      for (const handler of handlers) {
        await record.use(() => handler({
          context: host.context_for(record.block.name, site),
          value: value as JsonValue,
          block: record.block.name,
        }));
      }
    }
  }

  /** 运行 resolve 点；要求存在且仅存在一个处理器。 */
  async resolve<TInput = JsonValue, TOutput = JsonValue>(
    host: BlockRuntimeHost,
    site: BlockCallSite,
    point_name: string,
    value: TInput,
  ): Promise<TOutput> {
    const key = String(point_name || "").trim();
    if (!key) throw new Error("Resolve point name is required");
    for (const record of this.records.values()) {
      const handler = record.block.resolves?.[key];
      if (!handler) continue;
      return await record.use(() => handler({
        context: host.context_for(record.block.name, site),
        value: value as JsonValue,
        block: record.block.name,
      })) as TOutput;
    }
    throw new Error(`No block resolver registered for point: ${key}`);
  }

  /** 获取单个 block 定义。 */
  get(block_name: string): BlockDefinition | null {
    return this.records.get(normalize_block_name(block_name))?.block || null;
  }

  /** 列出全部 block 概览视图。 */
  list(): BlockView[] {
    return Array.from(this.records.values())
      .map((record) => to_block_view(record.block))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  /** 列出全部 block 注册快照。 */
  snapshots(): BlockSnapshot[] {
    return Array.from(this.records.values())
      .map((record) => to_block_snapshot(record))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  /** 读取 block / action metadata。 */
  read(params: {
    block?: string;
    action?: string;
  }): BlockReadView | { blocks: BlockView[] } {
    const block_name = normalize_block_name(params.block || "");
    if (!block_name) {
      return { blocks: this.list() };
    }
    const block = this.records.get(block_name)?.block || null;
    if (!block) {
      throw new Error(`Unknown block: ${block_name}`);
    }
    const action_name = normalize_block_name(params.action || "");
    if (action_name && !block.actions?.[action_name]) {
      throw new Error(`Unknown action: ${block_name}.${action_name}`);
    }
    const actions = Object.entries(block.actions || {})
      .filter(([name]) => !action_name || name === action_name)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([name, action]) => to_action_summary(name, action));
    return {
      ...block_origin(block),
      name: block.name,
      title: String(block.title || block.name || "").trim(),
      description: String(block.description || "").trim(),
      actions,
      events: event_summaries(block),
    };
  }

  /** 检查 block 可用性。 */
  async availability(
    host: BlockRuntimeHost,
    site: BlockCallSite,
    block_name: string,
  ): Promise<BlockAvailability> {
    const key = normalize_block_name(block_name);
    const record = this.records.get(key);
    if (!record) {
      return {
        enabled: false,
        available: false,
        reasons: [`Unknown block: ${block_name}`],
      };
    }
    if (record.block.availability) {
      return await record.use(() => record.block.availability!(host.context_for(key, site)));
    }
    return { enabled: true, available: true, reasons: [] };
  }

  /** 运行 block action。 */
  async run_action(params: {
    host: BlockRuntimeHost;
    site: BlockCallSite;
    /** 调用身份覆盖；与 site 合并后使用。 */
    execution_context?: BlockCallSiteOverride;
    block: string;
    action: string;
    payload?: JsonValue;
  }): Promise<BlockActionResult<JsonValue>> {
    const site = params.execution_context ? { ...params.site, ...params.execution_context } : params.site;
    if ('caller_block' in site) return { success: false, error: 'invalid_block_caller' };
    return this.dispatch({ ...params, site });
  }

  /** 内部实例入口；来源只由注册时的闭包提供，不合并业务参数。 */
  async dispatch(params: {
    /** 当前 City 的执行宿主。 */ host: BlockRuntimeHost;
    /** Agent 调用或由实例绑定的后台调用。 */ site: BlockCallSite | ServiceCall;
    /** 目标实例名。 */ block: string;
    /** 目标公开方法。 */ action: string;
    /** 未解析的业务参数。 */ payload?: JsonValue;
  }): Promise<BlockActionResult<JsonValue>> {
    try {
      if (normalize_block_name(params.block) !== "shell") assert_public_execution_input({
        block: params.block,
        action: params.action,
        payload: params.payload,
      }, params.site.interactions);
    } catch {
      const message = "Private input is not supported by City Block execution yet; the call was blocked before execution.";
      return { success: false, error: message, message };
    }
    const key = normalize_block_name(params.block);
    const record = this.records.get(key);
    if (!record) {
      return {
        success: false,
        error: `Unknown block: ${params.block}`,
        message: `Unknown block: ${params.block}`,
      };
    }

    const action_name = normalize_block_name(params.action);
    if (!action_name) {
      return {
        success: false,
        error: "action is required",
        message: "action is required",
      };
    }

    const site = params.site;
    const denied = session_denial(record.block, site.session_kind);
    if (denied) return { success: false, message: denied, error: denied };
    const actions = record.block.actions;
    const action = actions && Object.hasOwn(actions, action_name) ? actions[action_name] : undefined;
    if (!action) {
      return {
        success: false,
        error: `Block "${record.block.name}" does not implement action "${action_name}"`,
        message: `Block "${record.block.name}" does not implement action "${action_name}"`,
      };
    }

    const parents = this.calls.getStore()?.filter(item => item.active) ?? [];
    const parent_id = parents.at(-1)?.tool_call_id;
    // 下游调用没有新工具身份时继承原调用链；独立工具请求从新的根节点开始。
    const tool_call_id = site.tool_call_id ?? parent_id;
    const path = parent_id && parent_id !== tool_call_id ? [] : parents;
    const current = { key: JSON.stringify([key, action_name]), tool_call_id, active: true,
      read_only: action.access === "read" && !action.approval };
    if (path.some(item => item.key === current.key)) return { success: false, error: "block_action_cycle" };
    if (path.some(item => item.read_only) && !current.read_only) return { success: false, error: "block_read_only" };
    return await this.calls.run([...path, current], async () => {
      try {
        if ('caller_block' in site && record.block.availability) return { success: false, error: 'block_agent_context_required' };
        if (!('caller_block' in site) && path.length && record.block.availability) {
          const state = await this.availability(params.host, site, key);
          if (!state.available) return { success: false, error: state.reasons.join("; ") || "Block unavailable" };
          if (this.records.get(key) !== record) return { success: false, error: "block_instance_changed" };
        }
        return await record.use(() => execute_block_action({
          host: params.host, block_name: record.block.name, action_name, action,
          payload: params.payload === undefined ? {} : params.payload, site,
        }));
      } finally { current.active = false; }
    });
  }
}
