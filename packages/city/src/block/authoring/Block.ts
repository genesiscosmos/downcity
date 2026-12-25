/** 宿主 Block SDK。普通 Package 使用显式输入契约，单文件使用编译产物的签名。 */
import { z } from "zod";
import type { BlockAction, BlockActionResult, BlockActions, BlockContext, BlockDefinition, BlockJsonObject, BlockJsonValue } from "../index.js";

import { bind_package_events, bind_service } from "./Event.js";
import { method_input, method_output, type BlockGet, type BlockMethod } from "./Signature.js";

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

/** 只有显式标记的方法对 City 可见；每个实例独立绑定。 */
export function action<S extends z.ZodType<BlockJsonValue>>(options: PackageAction<S> & {
  /** 直接返回完整执行结果，保留错误、摘要及附带消息。 */
  result: "full";
}): (method: Handler<S, BlockActionResult>, context: ClassMethodDecoratorContext<Block>) => void;
export function action<S extends z.ZodType<BlockJsonValue>>(options: PackageAction<S> & {
  /** 省略时自动包装业务 JSON 为成功结果。 */
  result?: never;
}): (method: Handler<S, BlockJsonValue>, context: ClassMethodDecoratorContext<Block>) => void;
export function action(options?: PackageAction<z.ZodType<BlockJsonValue>> & {
  /** 仅可信 Package 可以选择完整结果。 */
  result?: "full";
}) {
  return (method: Function, context: ClassMethodDecoratorContext<Block>): void => {
    const name = context.name;
    if (context.private || context.static || typeof name !== "string") throw new Error("block_instance_method_required");
    if (!options || !("input_schema" in options)) {
      exposed.add(method);
      context.addInitializer(function () {
        if (packages.has(this)) throw new Error(`block_input_required: ${name} needs input_schema and access in a package; use build_block for single-file source`);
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
            const value = await method.call(this, input, context);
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

  /** 请求端口只在当前动作执行期间绑定，不跨并发调用共享。 */
  protected declare readonly request: { /** 获取本次调用对应的原始 JSON。 */ get(): Promise<unknown> };

  /** 可信产品只注入接收端口；网络实现和凭据不进入构建结果。 */
  protected declare readonly connect: (url: string, frame: Record<string, unknown> | null,
    message: (raw: unknown) => void | Promise<void>) => void;

  /** npm 包必须提供身份；单文件的构造器与装饰器签名由 build_block 的虚拟 SDK 提供。 */
  constructor(identity: PackageIdentity);
  constructor(get?: BlockGet | PackageIdentity, open?: (url: string, frame: BlockJsonObject | null,
    message: (raw: unknown) => void | Promise<void>, signal: AbortSignal) => void) {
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
    if (!metadata) throw new Error("block_build_required: use build_block(name, source) for single-file classes or super({ name, title, description }) for packages");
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
      });
    }
    this.name = metadata.name;
    this.title = metadata.title;
    this.description = metadata.description;
    for (const method of metadata.methods as readonly BlockMethod[]) {
      const fn = Object.getOwnPropertyDescriptor(new.target.prototype, method.name)?.value;
      if (!exposed.has(fn)) throw new Error(`block_method_unavailable: ${method.name}`);
      const zod = method_input(method);
      this.actions[method.name] = {
        description: method.description, access: method.access,
        ...(method.access === "write" ? { approval: "always" as const } : {}),
        input_schema: { zod, json_schema: z.toJSONSchema(zod, { io: "input" }) as BlockJsonObject },
        execute: async ({ input, context }: { input: BlockJsonValue; context: BlockContext }) => {
          const payload = input as BlockJsonObject;
          const args = method.parameters.map(({ name }) => payload[name]);
          let pending: Promise<unknown> | undefined;
          const http = { get: async () => {
            if (!method.http || !get) throw new Error("block_http_unavailable");
            return pending ??= get(method.http, payload, context.call.abort_signal);
          } };
          const receiver = metadata.persistent ? this : Object.create(this, { request: { value: http } });
          return { success: true, data: method_output(method, await Reflect.apply(fn, receiver, args)) };
        },
      };
    }
  }
}
