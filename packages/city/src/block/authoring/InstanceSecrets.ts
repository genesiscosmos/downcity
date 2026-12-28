/** 原生 Block 凭据端口。明文由宿主采集和保管，不通过 Action 参数、工程快照或普通 Storage。 */
import type { BlockDefinition, BlockHostAction, BlockJsonValue, HostCredentials } from "../index.js";

/** 宿主绑定单一安装身份后提供的凭据操作，负责私密输入、持久化和取消时不提交。 */
export interface SecretVault {
  /** 按业务键读取；不存在时返回 undefined，不可访问时抛错。 */
  get(key: string, signal: AbortSignal): Promise<string | undefined>;
  /** 仅供宿主接收表单或 Interaction 提交的私密值；不暴露为 Block 方法。 */
  set(key: string, value: string, signal: AbortSignal): Promise<void>;
  /** 删除指定凭据，只有实际删除才返回 true。 */
  delete(key: string, signal: AbortSignal): Promise<boolean>;
}

/** 业务类只能按单个键使用当前安装的凭据，不接受明文写入或选择其他作用域。 */
export interface InstanceSecrets {
  /** 初始化、后台连接和 Action 均可读取；不得将明文放入消息、日志或返回值。 */
  get(key: string): Promise<string | undefined>;
  /** 仅在获批写操作中删除一个账号的凭据。 */
  delete(key: string): Promise<boolean>;
}

/** 原生类的用户交互，答案只写入宿主绑定的凭据域。 */
export interface InstanceInteraction {
  /** 请求用户确认，拒绝或取消时返回 false。 */
  confirm(input: { /** 公开确认标题。 */ title: string }): Promise<boolean>;
  /** 仅获批写操作可发起，返回是否成功保存。 */
  secret(input: {
    /** 非敏感业务键，由宿主绑定当前安装。 */ key: string;
    /** 在 Inbox 展示的请求标题。 */ title: string;
    /** 说明输入的用途，不包含敏感值。 */ question: string;
  }): Promise<boolean>;
}

/** 只声明发起交互所需的两个回调，公开 SDK 不依赖 City 内部运行时类型。 */
export interface InteractionHost {
  /** 向 City 提交实例绑定的确认。 */
  readonly request_confirmation?: (block_id: string, title: string, signal: AbortSignal) => Promise<boolean>;
  /** 私密回答只交给原请求绑定的宿主写入回调。 */
  readonly request_secret?: (block_id: string, title: string, question: string, signal: AbortSignal, save: (value: string) => Promise<void>) => Promise<boolean>;
}

const vaults = new WeakMap<BlockDefinition, SecretVault>();
const valid_key = /^[a-zA-Z0-9][a-zA-Z0-9_.:@-]{0,127}$/u;

/** 宿主页面操作单独绑定本次提交，不能跨调用保存端口或修改交互采集的其他键。 */
export async function run_host_action(block: BlockDefinition, action: BlockHostAction, input?: BlockJsonValue) {
  const vault = vaults.get(block);
  const controller = new AbortController();
  const lifetime = lifetimes.get(block);
  const signal = lifetime ? AbortSignal.any([lifetime.signal, controller.signal]) : controller.signal;
  async function use(key: string, operation: (port: SecretVault) => Promise<void>) {
    if (!vault) throw new Error("block_secrets_unavailable");
    if (!valid_key.test(key) || !key.startsWith("form:")) throw new Error("block_secret_key_invalid");
    signal.throwIfAborted();
    try { await operation(vault); } catch { throw new Error("block_secret_operation_failed"); }
    signal.throwIfAborted();
  }
  const credentials = Object.freeze<HostCredentials>({
    stage: (key, value) => use(key, async port => {
      if (typeof value !== "string" || !value || await port.get(key, signal) !== undefined) throw new Error();
      try {
        await port.set(key, value, signal);
        if (await port.get(key, signal) !== value) throw new Error();
      } catch (error) {
        await port.delete(key, signal).catch(() => false);
        throw error;
      }
    }),
    remove: key => use(key, async port => { await port.delete(key, signal); }),
  });
  try { return await action.run(input, { credentials }); }
  finally { controller.abort(); }
}

const lifetimes = new WeakMap<BlockDefinition, AbortController>();

/** 实例绑定后即使回调仍持有端口，释放时也能取消尚未结束的宿主输入。 */
export function bind_secrets(block: BlockDefinition, vault: SecretVault | undefined,
  host: InteractionHost,
  current: (write: boolean) => AbortSignal | undefined, observe: (value: string) => void) {
  const lifetime = new AbortController();
  lifetimes.set(block, lifetime);
  if (vault) vaults.set(block, vault);
  async function call<T>(key: string, write: boolean, run: (port: SecretVault, signal: AbortSignal) => Promise<T>) {
    if (!vault) throw new Error("block_secrets_unavailable");
    if (typeof key !== "string" || !valid_key.test(key) || (write && key.startsWith("form:"))) throw new Error("block_secret_key_invalid");
    const action = current(write);
    const signal = action ? AbortSignal.any([action, lifetime.signal]) : lifetime.signal;
    signal.throwIfAborted();
    let result: T;
    try { result = await run(vault, signal); }
    catch { throw new Error("block_secret_operation_failed"); }
    signal.throwIfAborted();
    current(write);
    return result;
  }
  const secrets = Object.freeze<InstanceSecrets>({
    async get(key) {
      const value = await call(key, false, (port, signal) => port.get(key, signal));
      if (value !== undefined) {
        if (typeof value !== "string" || !value.length) throw new Error("block_secret_operation_failed");
        observe(value);
      }
      return value;
    },
    delete: key => call(key, true, async (port, signal) => (await port.delete(key, signal)) === true),
  });
  const interaction = Object.freeze<InstanceInteraction>({
    async confirm({ title }) {
      const action = current(true);
      if (!action || !host.request_confirmation) throw new Error("block_interaction_unavailable");
      return host.request_confirmation(block.name, title, AbortSignal.any([action, lifetime.signal]));
    },
    secret: ({ key, title, question }) => call(key, true, (port, signal) => {
      if (!host.request_secret || !question?.trim()) throw new Error("block_interaction_unavailable");
      return host.request_secret(block.name, title, question, signal, async value => {
        signal.throwIfAborted();
        await port.set(key, value, signal);
      });
    }),
  });
  return { secrets, interaction };
}

export function revoke_secrets(block: BlockDefinition) {
  lifetimes.get(block)?.abort();
  lifetimes.delete(block);
  vaults.delete(block);
}
