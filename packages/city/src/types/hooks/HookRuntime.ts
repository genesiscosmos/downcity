/** 持久声明与临时投递端口。Agent 只接收自己的规则集合，不持有 City 时钟或存储实现。 */
import type { z } from "zod";
import type { WorkspaceRuntime } from "@downcity/type";
import type { hook_record } from "../../hooks/HookStore.js";
import type { CityProgramContext, CityRuntimeOptions } from "../../city/types/City.js";

/** 校验后的内部记录，所有写入均使用新快照。 */
export type HookRecord = z.infer<typeof hook_record>;
/** 已接受的单次时间发生项。 */
export type HookRun = HookRecord["runs"][number];

/** 无需由模型解释的固定目标。 */
export type HookTarget = Exclude<HookRecord["rule"]["action"], string>;

/** 绑定当前 Agent 的权限和资源解析路径。 */
export interface HookHost {
  /** 只等待时钟发布，不与其他 Block 初始化相互等待。 */
  readonly ready: Promise<void>;
  /** 只校验所有者和资源授权，未命中时不创建 Workspace。 */
  check(workspace_id: string, on: HookRecord["rule"]["on"]): void;
  /** 当前已发布的接收来源，不为观察者创建新连接。 */
  watch(name: string): import("../../block/index.js").BlockWatch | undefined;
  /** 已发布的 Messenger 是否同时支持入队与只读核对，不要求账号在线。 */
  can_deliver(): boolean;
  /** 投递前由 City 装配已有或按需创建的 Workspace。 */
  enter(workspace_id: string): Promise<WorkspaceRuntime>;
  /** 保存订阅时读取已注册的事件和动作契约，运行时只使用已保存的绑定。 */
  definition(block: string): import("../../block/index.js").BlockDefinition | null;
  /** 检查规则指向的版本及其依赖，不读取事件内容。 */
  has_target(target: HookTarget): boolean;
  /** 只使用已持久化规则中的目标和当前 Session 的调用端口。 */
  execute(target: HookTarget, input: Parameters<NonNullable<CityRuntimeOptions["program_executor"]>>[0],
    context: CityProgramContext): Promise<import("@downcity/type").SessionProgramResult>;
}

/** 仅在调用 Session.execute 期间存在；不允许普通请求借用后台规则身份。 */
export interface HookDelivery {
  /** 受理时固定的规则版本和动作快照。 */
  readonly record: HookRecord;
  /** 当前投递的请求与来源身份。 */
  readonly run: HookRun;
  /** 规则更新、移除或宿主关闭时撤销本次调用。 */
  readonly controller: AbortController;
  /** 字符串只用于交付定稿；null 只读核对已有记录；未提供时执行规则本身。 */
  readonly report?: string | null;
  /** 绑定实际创建的本地 Work Session。 */
  readonly session_id: string;
}

/** 城市核对真实调用者及资源权限后，只返回当前主体自己的规则入口。 */
export type ResolveChatHooks = (context: import("../../block/index.js").BlockContext,
  workspace_id: string) => Pick<import("@downcity/agent").Agent, "hooks" | "sessions" | "subscriptions">;
