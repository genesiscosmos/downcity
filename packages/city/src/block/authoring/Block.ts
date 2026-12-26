/** 宿主 Block SDK。显式契约由实例提供，简写契约由构建器生成。 */
import { AsyncLocalStorage } from "node:async_hooks";
import { z } from "zod";
import type { CityBlockActions, BlockAction, BlockActionResult, BlockActions, BlockContext, BlockDefinition, BlockJsonObject, BlockJsonValue } from "../index.js";

import { action_directory, type ActionDirectory } from "./ActionDirectory.js";
import { bind_package_events, bind_service } from "./Event.js";
import { method_schemas, method_output, type BlockGet, type BlockMethod } from "./Signature.js";

/** 城市句柄只借给正在执行的实例；回调不能把上次调用的身份带入下次调用。 */
interface ActionScope {
  /** 当前 Action 的接收实例，常驻 Block 在多条并发调用之间共享实例。 */
  readonly receiver: Block;
  /** 仅方法运行期间保留宿主上下文，返回或异常后立即释放。 */
  context?: BlockContext;
  /** 每次下游调用前重新检查工程是否仍然生效。 */
  readonly check?: () => void;
}
const action_scope = new AsyncLocalStorage<ActionScope>();

async function invoke<T>(receiver: Block, context: BlockContext, run: () => T, check?: () => void) {
  const scope: ActionScope = { receiver, context, check };
  try { return await action_scope.run(scope, run); }
  finally { scope.context = undefined; }
}

/** 目录只负责选中原始 ID。实际调用重新检查作用域和注册状态，并经过统一审批。 */
function block_methods(current: () => BlockContext["city"]) {
  const run_action: BlockContext["city"]["blocks"]["run_action"] = input => current().blocks.run_action(input);
  function bind(block: string, directory: ActionDirectory): object {
    const methods = Object.create(null);
    for (const [key, action] of directory) {
      methods[key] = typeof action === "string" ? async (payload: BlockJsonValue = {}) => {
        const result = await run_action({ block, action, payload });
        if (!result.success) throw new Error(result.error || result.message || `Block action failed: ${block}.${action}`);
        return result.data;
      } : bind(block, action);
    }
    return Object.freeze(methods);
  }
  return new Proxy(Object.assign(Object.create(null), { run_action }), {
    get(target, block) {
      if (block === "run_action") return target.run_action;
      if (typeof block !== "string" || block === "then") return undefined;
      const definition = current().blocks.get(block) as BlockDefinition | null;
      if (!definition) throw new Error(`Block unavailable: ${block}`);
      return bind(block, action_directory(block, Object.keys(definition.actions ?? {})));
    },
  }) as CityBlockActions & Pick<BlockContext["city"]["blocks"], "run_action">;
}

function current_city(receiver: Block) {
  const scope = action_scope.getStore();
  function current() {
    if (!scope?.context || scope.receiver !== receiver || action_scope.getStore() !== scope)
      throw new Error("block_action_context_required");
    scope.check?.();
    scope.context.call.abort_signal.throwIfAborted();
    return scope.context.city;
  }
  return Object.freeze({ id: current().id, blocks: Object.freeze(block_methods(current)) });
}

const exposed = new WeakSet<object>();

/** 可信包在构造时提供服务身份，避免依赖构建器注入的静态字段。 */
type PackageIdentity = Pick<Block, "name" | "title" | "description"> & {
  /** 将依赖或业务异常转为可公开的错误信息；不提供时交由 City 处理。 */
  public_error?: (error: unknown) => string;
};
const packages = new WeakMap<Block, PackageIdentity>();

/** 可信方法的调用契约。City 先解析输入，再将结果和本次上下文交给方法。 */
interface PackageAction<S extends z.ZodType<BlockJsonValue>> {
  /** 面向调用者的用途和参数语义。 */
  description: string;
  /** 说明成功结果的结构和语义，供调用者发现。 */
  returns?: string;
  /** City 在审批之前执行的同步校验器。 */
  input_schema: S;
  /** 业务操作的读写性质，必须显式声明。 */
  access: "read" | "write";
  /** City 目录中展示的输入示例。 */
  examples?: BlockAction["examples"];
  /** 交给 City 执行的审批策略，always 表示始终审批。 */
  approval?: boolean | "always";
}

/** 返回模式由声明决定，不能用业务数据中的 success 字段猜测。 */
type Handler<S extends z.ZodType<BlockJsonValue>, R> =
  (input: z.output<S>, context: BlockContext) => R | Promise<R>;

/** 编译型 Action 只声明静态选项；输入和返回值由编译器读取方法签名。 */
interface SourceAction {
  /** 省略时使用方法的 JSDoc 或方法名。 */
  description?: string;
  /** 常驻服务必须声明读写性质；无状态方法默认为只读。 */
  access?: "read" | "write";
  /** 无状态动作可使用的固定 HTTPS 请求地址。 */
  http?: string;
  /** 显式 Schema 只能匹配下方 Zod 重载，禁止绕过输入类型检查。 */
  input_schema?: never;
  /** 完整回执只适用于显式契约。 */
  result?: never;
}

/** 简写方法允许多个具名参数；运行前使用 compile_block 或 build_block 生成元数据。 */
export function action(options?: SourceAction): <Args extends unknown[], Result>(
  method: (...args: Args) => Result, context: ClassMethodDecoratorContext<Block>,
) => void;
/** 只有显式标记的方法对 City 可见；每个实例独立绑定。 */
export function action<S extends z.ZodType<BlockJsonValue>>(options: PackageAction<S> & {
  /** 直接返回完整执行结果，保留错误、摘要及附带消息。 */
  result: "full";
}): (method: Handler<S, BlockActionResult>, context: ClassMethodDecoratorContext<Block>) => void;
export function action<S extends z.ZodType<BlockJsonValue>>(options: PackageAction<S> & {
  /** 省略时自动包装业务 JSON 为成功结果。 */
  result?: never;
}): (method: Handler<S, BlockJsonValue>, context: ClassMethodDecoratorContext<Block>) => void;
export function action(options?: SourceAction | PackageAction<z.ZodType<BlockJsonValue>> & {
  /** 仅可信 Package 可以选择完整结果。 */
  result?: "full";
}) {
  return (method: Function, context: ClassMethodDecoratorContext<Block>): void => {
    const name = context.name;
    if (context.private || context.static || typeof name !== "string") throw new Error("block_instance_method_required");
    if (!options || !options.input_schema) {
      exposed.add(method);
      context.addInitializer(function () {
        if (packages.has(this)) throw new Error(`block_input_required: ${name} needs input_schema and access in a package; use compile_block or build_block for shorthand source`);
      });
      return;
    }
    const { access, approval, description, returns, input_schema, examples, result } = options;
    context.addInitializer(function () {
      const identity = packages.get(this);
      if (!identity || Object.hasOwn(this.actions, name) || context.access.get(this) !== method)
        throw new Error(`block_method_conflict: ${name}`);
      const { public_error } = identity;
      this.actions[name] = {
        access, approval, description, returns, examples, input_schema: { zod: input_schema },
        execute: async ({ input, context }: Parameters<BlockAction["execute"]>[0]) => {
          try {
            context.abort_signal.throwIfAborted();
            const value = await invoke(this, context, () => method.call(this, input, context));
            return result === "full" ? value : { success: true, data: value };
          } catch (error) {
            if (!public_error) throw error;
            const message = public_error(error);
            return { success: false, error: message, message };
          }
        },
      };
    });
  };
}

/** 可信产品导入构建后的类，每次 new 都生成独立的动作绑定。 */
export abstract class Block implements BlockDefinition {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  /** 字段装饰器或单文件编译器生成的只读事件目录。 */
  declare readonly events?: BlockDefinition["events"];
  readonly actions: BlockActions = Object.create(null);

  /** 仅 Action 内可用；嵌套调用沿用当前身份、取消信号和审批端口。 */
  protected get city() { return current_city(this); }

  /** 请求端口只在当前动作执行期间绑定，不跨并发调用共享。 */
  protected declare readonly request: { /** 获取本次调用对应的原始 JSON。 */ get(): Promise<unknown> };

  /** 可信产品只注入接收端口；网络实现和凭据不进入构建结果。 */
  protected declare readonly connect: (url: string, frame: Record<string, unknown> | null,
    message: (raw: unknown) => void | Promise<void>) => void;

  /** 显式包自行提供身份。简写类从生成的 ESM 导入后实例化，不直接构造未编译的源码类。 */
  constructor(identity: PackageIdentity);
  constructor(get?: BlockGet | PackageIdentity, open?: (url: string, frame: BlockJsonObject | null,
    message: (raw: unknown) => void | Promise<void>, signal: AbortSignal) => void, version?: string, check_active?: () => void, release?: () => Promise<void>) {
    const metadata = Object.getOwnPropertyDescriptor(new.target, "metadata")?.value;
    if (!metadata && get && typeof get === "object") {
      packages.set(this, get);
      bind_package_events(this);
      this.name = get.name;
      this.title = get.title;
      this.description = get.description;
      return;
    }
    if (typeof get === "object") throw new Error("block_build_conflict");
    if (!metadata) throw new Error("block_build_required: use compile_block or build_block for shorthand classes or super({ name, title, description }) for packages");
    if (metadata.persistent) {
      let receive: ((raw: unknown) => void | Promise<void>) | undefined;
      Object.defineProperty(this, "connect", { value: (_url: string, _frame: unknown, handler: typeof receive) => {
        if (!metadata.socket || receive || !handler) throw new Error("block_socket_denied");
        receive = handler;
      } });
      bind_service(this, metadata.events, signal => {
        if (!metadata.socket) return;
        if (!open || !receive) throw new Error("block_socket_unavailable");
        const handler = receive;
        open(metadata.socket.url, structuredClone(metadata.socket.frame), raw => {
          signal.throwIfAborted();
          return handler(raw);
        }, signal);
      }, version, release);
    } else if (release) Object.defineProperty(this, "dispose", { value: release });
    this.name = metadata.name;
    this.title = metadata.title;
    this.description = metadata.description;
    for (const method of metadata.methods as readonly BlockMethod[]) {
      const fn = Object.getOwnPropertyDescriptor(new.target.prototype, method.name)?.value;
      if (!exposed.has(fn)) throw new Error(`block_method_unavailable: ${method.name}`);
      this.actions[method.name] = {
        description: method.description, access: method.access,
        ...(method.access === "write" ? { approval: "always" as const } : {}),
        ...method_schemas(method),
        execute: async ({ input, context }: { input: BlockJsonValue; context: BlockContext }) => {
          check_active?.();
          const payload = input as BlockJsonObject;
          const args = method.parameters.map(({ name }) => payload[name]);
          let pending: Promise<unknown> | undefined;
          const http = { get: async () => {
            if (!method.http || !get) throw new Error("block_http_unavailable");
            return pending ??= get(method.http, payload, context.call.abort_signal);
          } };
          const receiver = metadata.persistent ? this : Object.create(this, { request: { value: http } });
          const data = method_output(method, await invoke(receiver, context, () => Reflect.apply(fn, receiver, args), check_active));
          check_active?.();
          return { success: true, data };
        },
      };
    }
  }
}
