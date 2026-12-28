/** 可信 Package 的 Session 方法装饰器。只绑定实例，调度和回调身份仍由 City 编译。 */
import { SESSION_HOOK_POINTS as points } from "@downcity/type";
import type {
  ModelReference, SessionExecutionStateHookValue, SessionSystemContextHookValue,
  SessionTurnCommittedHookValue, SessionTurnContextHookValue, SessionViewContent,
} from "@downcity/type";
import type { BlockContext, BlockDefinition, BlockSessionHooks } from "../index.js";

/** 来自 Session 在模型调用前捕获的实际模型，不能以 Agent 默认配置替换。 */
type ExecutionModel = {
  /** 当前模型客户端的标识，未绑定时为空。 */
  readonly model_id: string | null;
  /** 已解析的模型来源与身份。 */
  readonly model_reference: ModelReference | null;
  /** 当前请求实际使用的账号绑定。 */
  readonly binding_id: string | null;
};

/** 要求每个正式检查点都选择一种调度语义。 */
const kinds = {
  [points.system_context]: "pipeline",
  [points.turn_context]: "pipeline",
  [points.iui_view]: "pipeline",
  [points.model_execution]: "guard",
  [points.execution_state]: "effect",
  [points.turn_committed]: "effect",
} as const satisfies Record<typeof points[keyof typeof points], keyof BlockSessionHooks>;

type Point = keyof typeof kinds;

/** 每个点使用生产端的值类型；管线后续处理器也可能收到前一个处理器生成的视图。 */
type Values = {
  /** 当前系统上下文与已收集的片段。 */
  [points.system_context]: SessionSystemContextHookValue;
  /** 本轮用户输入及增量上下文。 */
  [points.turn_context]: SessionTurnContextHookValue;
  /** Markdown 源码或已处理的视图。 */
  [points.iui_view]: string | SessionViewContent;
  /** 模型执行前的授权事实。 */
  [points.model_execution]: ExecutionModel;
  /** 当前会话的执行状态变化。 */
  [points.execution_state]: SessionExecutionStateHookValue;
  /** 已提交的轮次及完成事件身份。 */
  [points.turn_committed]: SessionTurnCommittedHookValue;
};

/** 处理器按检查点选择输入。上下文由 City 在调用时提供。 */
export type HookInput<P extends Point> = {
  /** 当前调用所属的 Agent、Workspace 和 Session 等真实上下文。 */
  readonly context: BlockContext;
  /** 当前检查点的数据或前一处理器的输出。 */
  readonly value: Values[P];
  /** 当前 Block 的注册名。 */
  readonly block: string;
};

type Output<P extends Point> = typeof kinds[P] extends "pipeline" ? Values[P] : void;
type Handler<P extends Point> = (input: HookInput<P>) => Output<P> | Promise<Output<P>>;
type Completion = {
  /** 同一 Block 内唯一且跨版本稳定的完成回调标识。 */
  handler_id: string;
};

/** 登记阶段只存储已检查的函数，不能在没有检查点参数时调用它们。 */
type BoundHook = (input: never) => unknown;

/** 使用实例自有的映射，避免继承、多个实例或同名方法共享回调。 */
const bindings = new WeakMap<BlockDefinition, Partial<Record<keyof BlockSessionHooks, Record<string, BoundHook[]>>>>();

/** 原生工程与直接注册的实例共用 Session 检查点；隔离 Worker 不提供此装饰器。 */
export function hook<P extends Point>(point: P, ...options: P extends typeof points.turn_committed ? [Completion] : []) {
  if (!Object.hasOwn(kinds, point)) throw new Error(`Unknown Session hook: ${point}`);
  const handler_id = options[0]?.handler_id?.trim();
  if (point === points.turn_committed ? !handler_id : options.length > 0)
    throw new Error(`Invalid handler_id for ${point}`);
  return function <T extends BlockDefinition>(method: Handler<P>, context: ClassMethodDecoratorContext<T, Handler<P>>): void {
    if (context.private || context.static || typeof context.name !== "string") throw new Error("block_instance_method_required");
    context.addInitializer(function () {
      if (context.access.get(this) !== method) throw new Error(`block_method_conflict: ${String(context.name)}`);
      let hooks = bindings.get(this);
      if (!hooks) {
        if ("session_hooks" in this) throw new Error("Conflicting Session hook declarations");
        hooks = {};
        bindings.set(this, hooks);
        Object.defineProperty(this, "session_hooks", { value: hooks, enumerable: true });
      }
      // 旧协议按字符串分组，在登记边界擦除单个检查点的类型，调度仍使用原处理器数组。
      const group: Record<string, BoundHook[]> = hooks[kinds[point]] ??= {};
      const handlers = group[point] ??= [];
      const bound = method.bind(this);
      handlers.push(handler_id ? Object.assign(bound, { handler_id }) : bound);
    });
  };
}
