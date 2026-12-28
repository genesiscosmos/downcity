/** 宿主 Block SDK。显式契约由实例提供，简写契约由构建器生成。 */
import type { BindSessions, InstanceSessions } from "./InstanceSessions.js";
import { service_handlers, type ServiceCall } from "./ServiceCall.js";
import { bind_secrets, type InstanceSecrets, type SecretVault } from "./InstanceSecrets.js";
import { local_directory } from "../../city/CityDirectory.js";
import { AsyncLocalStorage } from "node:async_hooks";
import { z } from "zod";
import type { CityBlockActions, BlockAction, BlockActionResult, BlockActions, BlockContext, BlockDefinition, BlockJsonObject, BlockJsonValue } from "../index.js";

import { action_directory, type ActionDirectory } from "./ActionDirectory.js";
import { bind_package_events, bind_service } from "./Event.js";
import { method_schemas, method_output, type BlockGet, type BlockMethod } from "./Signature.js";

/** 调用身份只借给正在执行的实例；回调不能把上次调用的身份带入下次调用。 */
interface ActionScope {
  /** 当前 Action 的接收实例，常驻 Block 在多条并发调用之间共享实例。 */
  readonly receiver: Block;
  /** 仅当前调用可访问的托管 HTTP 请求。 */
  request?: () => Promise<unknown>;
  /** 只有要求逐次审批的写操作才允许变更宿主凭据。 */
  readonly approved_write: boolean;
  /** 仅本次执行内防止意外回传读取的值，执行结束立即清空。 */
  readonly private_values: Set<string>;
  /** 仅方法运行期间保留宿主上下文，返回或异常后立即释放。 */
  context?: BlockContext | ServiceCall;
  /** 每次下游调用前重新检查工程是否仍然生效。 */
  readonly check?: () => void;
}
const action_scope = new AsyncLocalStorage<ActionScope>();

/** 凭据操作必须绑定实际接收调用的实例。 */
export function attach_secrets(block: Block, host: Parameters<typeof bind_secrets>[2], vault?: SecretVault) {
  const { secrets, interaction } = bind_secrets(block, vault, host, write => {
    const scope = action_scope.getStore();
    if (!scope && !write) return undefined;
    if (!scope?.context || scope.receiver !== block
      || (write && !scope.approved_write)) throw new Error("block_secret_scope_denied");
    scope.check?.();
    return scope.context.abort_signal;
  }, value => action_scope.getStore()?.private_values.add(value));
  Object.defineProperty(block, "interaction", { value: interaction, configurable: true });
  Object.defineProperty(block, "secrets", { value: secrets, configurable: true });
}

async function invoke<T>(receiver: Block, context: BlockContext | ServiceCall, run: () => T, approved_write: boolean, check?: () => void, request?: ActionScope["request"]) {
  const scope: ActionScope = { receiver, context, check, request, approved_write, private_values: new Set() };
  try {
    const result = await action_scope.run(scope, run);
    if (scope.private_values.size) {
      const text = JSON.stringify(result) ?? "";
      for (const value of scope.private_values) {
        if (text.includes(JSON.stringify(value).slice(1, -1))) throw new Error("block_private_result");
      }
    }
    return result;
  } catch (error) {
    if (scope.private_values.size) throw new Error("block_private_result");
    throw error;
  } finally {
    scope.request = undefined;
    scope.private_values.clear();
    scope.context = undefined;
  }
}

/** 目录只负责选中原始 ID。实际调用重新检查作用域和注册状态，并经过统一审批。 */
type ActionPort = Pick<BlockContext["city"]["blocks"], "get" | "run_action">;
type Channel = import('../types/BlockInteraction.js').ChannelInteraction;
function block_methods(current: () => ActionPort, interaction?: Channel) {
  const run_action: BlockContext["city"]["blocks"]["run_action"] = input => current().run_action(input);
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
      if (block === 'interaction') return interaction;
      if (block === "run_action") return target.run_action;
      if (typeof block !== "string" || block === "then") return undefined;
      const definition = current().get(block) as BlockDefinition | null;
      if (!definition) throw new Error(`Block unavailable: ${block}`);
      return bind(block, action_directory(block, Object.keys(definition.actions ?? {})));
    },
  }) as CityBlockActions & {
    /** 仅受信渠道可用；不能作为通用 Action 调用。 */ readonly interaction?: Channel;
  } & Pick<BlockContext["city"]["blocks"], "run_action">;
}

/** 每个注册周期独立绑定；释放后引用只能失效，不能自动指向下一次注册。 */
interface CityBinding {
  /** 宿主在注册时绑定，普通实例无此入口。 */ interaction?: Channel;
  /** 会话入口与实例同时撤销。 */ sessions?: BindSessions;
  /** 当前实例所属城市的稳定标识。 */ readonly id: string;
  /** 宿主绑定真实调用来源；不得由业务参数指定。 */
  background?: (signal?: AbortSignal) => ActionPort;
  /** 实时目录入口；释放时移除对宿主的引用。 */ directory?: Parameters<typeof local_directory>;
}
const cities = new WeakMap<object, CityBinding>();

/** 外部渠道事件必须来自实例后台，不能由模型 Action 代签。 */
export function assert_channel_origin() {
  if (action_scope.getStore()) throw new Error('interaction_channel_origin_required');
}

export function attach_city(block: Block, id: string, sessions: BindSessions, interaction: Channel | undefined, background: NonNullable<CityBinding["background"]>, ...directory: Parameters<typeof local_directory>) {
  if (cities.has(block)) throw new Error("block_city_already_bound");
  cities.set(block, { id, directory, background, sessions, interaction });
}

export function revoke_city(block: BlockDefinition) {
  const binding = cities.get(block);
  if (binding) { binding.directory = undefined; binding.background = undefined; binding.sessions = undefined; binding.interaction = undefined; }
  cities.delete(block);
}

/** 已退出的异步链不能退回后台身份。 */
function action_context(receiver: Block) {
  const scope = action_scope.getStore();
  if (!scope) return undefined;
  if (!scope.context || scope.receiver !== receiver) throw new Error("block_action_context_required");
  scope.check?.();
  scope.context.abort_signal.throwIfAborted();
  return scope.context;
}

/** 使用显式目录契约，避免声明生成器经 City 根入口引入宿主数据库和网络类型。 */
type Directory = ReturnType<typeof local_directory>;
export type InstanceCity = Omit<Directory, 'agents'> & {
  /** 单个 Agent 的引用额外提供绑定实例的会话操作，列表仍只返回资料。 */
  readonly agents: Pick<Directory['agents'], 'list'> & {
    /** 找不到时返回 null，不暴露宿主 Agent。 */
    get(id: string): Promise<(Awaited<ReturnType<Directory['agents']['list']>>[number] & {
      /** 只允许访问本实例拥有的会话。 */ readonly sessions: InstanceSessions;
    }) | null>;
  };
  /** 实例初始化时绑定的 City 标识。 */ readonly id: string;
  /** 需要调用者身份的嵌套操作。 */ readonly blocks: Readonly<ReturnType<typeof block_methods>>;
};

function current_city(receiver: Block): InstanceCity {
  const scope = action_scope.getStore();
  const binding = cities.get(receiver);
  if (!binding) throw new Error("block_city_unavailable");
  function directory() {
    if (!binding?.directory) throw new Error("block_city_unavailable");
    if (scope && action_scope.getStore() !== scope) throw new Error("block_action_context_required");
    action_context(receiver);
    return binding.directory;
  }
  directory();
  const queries = local_directory({
    get: id => directory()[0].get(id), list: () => directory()[0].list(),
  }, { list: () => directory()[1].list() });
  const blocks = block_methods(() => {
    directory();
    const context = action_context(receiver);
    if (context && 'agent' in context) return context.city.blocks;
    if (!binding.background) throw new Error('block_city_unavailable');
    return binding.background(context?.abort_signal);
  }, binding.interaction);
  const agents = Object.freeze({ ...queries.agents, async get(id: string) {
    const info = await queries.agents.get(id);
    directory();
    if (!info) return null;
    if (!binding?.sessions) throw new Error('block_city_unavailable');
    const sessions = binding.sessions(info.id, write => {
      directory();
      const active = action_scope.getStore();
      if (write && active && !active.approved_write) throw new Error('block_session_write_denied');
    });
    return Object.freeze({ ...info, sessions: Object.freeze(sessions) });
  }});
  return Object.freeze({ id: binding.id, ...queries, agents, blocks: Object.freeze(blocks) });
}

const exposed = new WeakSet<object>();

/** 可信包在构造时提供服务身份，避免依赖构建器注入的静态字段。 */
type PackageIdentity = Pick<Block, "name" | "title" | "description"> & {
  /** 将依赖或业务异常转为可公开的错误信息；不提供时交由 City 处理。 */
  public_error?: (error: unknown) => string;
};
const packages = new WeakMap<Block, PackageIdentity>();

/** 两种声明最终只负责参数和返回值适配，身份和执行策略由同一个注册入口处理。 */
interface ActionAdapter {
  /** 消费 City 已解析的输入，不能再次执行 Schema 转换。 */
  call(input: BlockJsonValue, context: BlockContext | ServiceCall): unknown;
  /** 显式返回完整回执时不再包装业务值。 */
  full?: boolean;
  /** 是否接受没有 Agent 的后台读取。 */
  background?: boolean;
  /** 可选的业务异常公开映射。 */
  public_error?: PackageIdentity["public_error"];
  /** 固定端点使用本次输入及取消信号，每次调用独立缓存。 */
  http?: (input: BlockJsonObject, signal: AbortSignal) => Promise<unknown>;
}

/** 安装守卫按实际实例绑定，与参数声明方式无关。 */
export const installation_checks = new WeakMap<Block, () => void>();

/** 后台与前台复用同一个运行函数，授权跟随实际执行函数，替换方法不会继承授权。 */
function register_action(block: Block, name: string, definition: Omit<BlockAction, "execute">, adapter: ActionAdapter) {
  if (Object.hasOwn(block.actions, name)) throw new Error(`block_method_conflict: ${name}`);
  const approved_write = definition.access === "write" && definition.approval === "always";
  const run = async (input: BlockJsonValue, context: BlockContext | ServiceCall): Promise<BlockActionResult> => {
    const check = installation_checks.get(block);
    check?.();
    context.abort_signal.throwIfAborted();
    let pending: Promise<unknown> | undefined;
    const request = adapter.http && (() => {
      action_context(block);
      return pending ??= adapter.http!(input as BlockJsonObject, context.abort_signal);
    });
    try {
      const value = await invoke(block, context, () => adapter.call(input, context), approved_write, check, request);
      check?.();
      return adapter.full ? value as BlockActionResult : { success: true, data: value as BlockJsonValue };
    } catch (error) {
      if (!adapter.public_error) throw error;
      const message = adapter.public_error(error);
      return { success: false, error: message, message };
    }
  };
  const execute: BlockAction["execute"] = ({ input, context }) => run(input, context);
  block.actions[name] = { ...definition, execute };
  if (adapter.background && definition.access === "read" && !definition.approval) service_handlers.set(execute, run);
}

/** 可信方法的调用契约。City 先解析输入，再将结果和本次上下文交给方法。 */
interface PackageAction<S extends z.ZodType<BlockJsonValue>> {
  /** 公开动作名与 SDK 属性重名时，允许使用不同的实现方法名。 */
  name?: string;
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
/** 无 Agent 调用只提供取消信号，不能声明依赖 Agent 的第二参数。 */
export function action<S extends z.ZodType<BlockJsonValue>>(options: PackageAction<S> & {
  /** 此方法也接受 Block 直接调用。 */ background: true;
  /** 后台只能读取。 */ access: 'read';
  /** 不存在可用于审批的用户会话。 */ approval?: false;
}): (method: (input: z.output<S>, context: Pick<BlockContext, 'abort_signal'>) => BlockJsonValue | Promise<BlockJsonValue>, context: ClassMethodDecoratorContext<Block>) => void;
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
  /** 明确支持无 Agent 的读取。 */ background?: boolean;
  /** 仅可信 Package 可以选择完整结果。 */
  result?: "full";
}) {
  return (method: Function, context: ClassMethodDecoratorContext<Block>): void => {
    const name = options?.input_schema ? options.name ?? context.name : context.name;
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
      if (!identity || context.access.get(this) !== method)
        throw new Error(`block_method_conflict: ${name}`);
      register_action(this, name, {
        access, approval, description, returns, examples, input_schema: { zod: input_schema },
      }, {
        background: options.background,
        public_error: identity.public_error,
        full: result === "full",
        call: (input, context) => method.call(this, input, context),
      });
    });
  };
}

/** 可信产品导入构建后的类，每次 new 都生成独立的动作绑定。 */
export abstract class Block implements BlockDefinition {
  /** 由宿主私密采集和保管的凭据，不经普通业务存储。 */
  protected declare readonly secrets: InstanceSecrets;
  /** 向当前 City 的 Inbox 发起请求，返回决定，不返回用户的私密输入。 */
  protected declare readonly interaction: import("./InstanceSecrets.js").InstanceInteraction;
  /** City 在初始化前绑定的共享业务存储；构造函数和字段初始化阶段尚不可用。 */
  protected declare readonly storage: import("./InstanceStorage.js").InstanceStorage;
  readonly name: string;
  readonly title: string;
  readonly description: string;
  /** 字段装饰器或单文件编译器生成的只读事件目录。 */
  declare readonly events?: BlockDefinition["events"];
  readonly actions: BlockActions = Object.create(null);

  /** 调用身份快照。后台没有调用者；不向持有快照的异步任务转交操作权限。 */
  protected get context() {
    const current = action_context(this);
    if (!current) return undefined;
    if ('caller_block' in current) return Object.freeze({
      caller_block: current.caller_block, agent: undefined, workspace: undefined, session: undefined,
      turn: undefined, abort_signal: current.abort_signal,
    });
    const identity = ({ id }: { /** 当前资源标识。 */ id: string }) => Object.freeze({ id });
    return Object.freeze({
      caller_block: undefined, agent: identity(current.agent), workspace: current.workspace && identity(current.workspace),
      session: current.session && identity(current.session), turn: current.turn && identity(current.turn),
      abort_signal: current.call.abort_signal,
    });
  }

  /** 所属 City 的公开目录在实例存活期间可用，跨 Block 动作继承当前调用身份。 */
  protected get city() { return current_city(this); }

  /** 请求端口只在当前动作执行期间绑定，不跨并发调用共享。 */
  protected get request() {
    const scope = action_scope.getStore();
    return { get: async () => {
      if (!scope?.request || scope.receiver !== this || scope !== action_scope.getStore()) throw new Error("block_http_unavailable");
      return scope.request();
    } };
  }

  /** 可信产品只注入接收端口；网络实现和凭据不进入构建结果。 */
  protected declare readonly connect: (url: string, frame: Record<string, unknown> | null,
    message: (raw: unknown) => void | Promise<void>) => void;

  /** 显式包自行提供身份。简写类从生成的 ESM 导入后实例化，不直接构造未编译的源码类。 */
  constructor(identity: PackageIdentity);
  constructor(get?: BlockGet | PackageIdentity, open?: (url: string, frame: BlockJsonObject | null,
    message: (raw: unknown) => void | Promise<void>, signal: AbortSignal) => void, version?: string, check_active?: () => void, release?: () => Promise<void>) {
    if (check_active) installation_checks.set(this, check_active);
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
      if (metadata.socket) Object.defineProperty(this, "connect", { value: (_url: string, _frame: unknown, handler: typeof receive) => {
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
      register_action(this, method.name, {
        description: method.description, access: method.access,
        ...(method.access === "write" ? { approval: "always" as const } : {}),
        ...method_schemas(method),
      }, {
        background: method.access === "read",
        call: async input => {
          const payload = input as BlockJsonObject;
          const args = method.parameters.map(({ name }) => payload[name]);
          return method_output(method, await Reflect.apply(fn, this, args));
        },
        http: method.http && get ? (input, signal) => get(method.http!, input, signal) : undefined,
      });
    }
  }
}
