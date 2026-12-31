/** Client 管理连接和代理，业务视图与宿主共用同一份源码。 */
import { connected_access } from './ConnectedAccess.js';
import { CityAccess, LocalHostClient, RemoteCity, local_endpoint, type CityChange } from '../../city/src/client.js';
import { ResourceError } from '@downcity/type';

export { ResourceError };
/** 只暴露业务操作，不包括宿主和连接的生命周期。 */
export type CityAPI = Pick<CityAccess, keyof CityAccess>;

/** 本机观察能力只能从本机连接取得。 */
class LocalAccess extends CityAccess {
  readonly mode = 'local';
  readonly model_imports = this.local_models();
  /** 监听本机资源和会话目录。断线不重放；重新订阅后应重新读取当前目录。 */
  async watch(changes: (change: CityChange) => void | Promise<void>, on_close: (error: Error) => void, desktop = false): Promise<() => void> {
    return this.local_management().watch({ desktop }, { changes, on_close });
  }
}

/** 远端视图没有本机观察或进程管理入口。 */
class RemoteAccess extends CityAccess {
  readonly mode = 'remote';
}

/** 一个客户端固定连接一个目标，切换目标需新建客户端。 */
export interface CityClientOptions {
  /** 本机数据目录或 HTTP(S) 地址。省略时使用默认本机数据目录。 */
  endpoint?: string;
  /** 仅限远程连接的授权令牌，不会发送给本机管理接口。 */
  token?: string;
}

/** 已连接本机实例的业务能力及目录观察入口。 */
export type LocalCity = Pick<LocalAccess, keyof LocalAccess>;
/** 已连接远程实例的业务能力，不提供本机管理入口。 */
export type RemoteCityConnection = Pick<RemoteAccess, keyof RemoteAccess>;

/** 同一目标复用握手和代理；关闭后拒绝所有后续连接。 */
export class CityClient {
  readonly #root?: string;
  readonly #remote?: RemoteCity;
  readonly #lifetime = new AbortController();
  #local?: LocalHostClient;
  #opening?: Promise<LocalCity | RemoteCityConnection>;
  #closing?: Promise<void>;

  constructor(options: CityClientOptions = {}) {
    if (!options || typeof options !== 'object' || Array.isArray(options) ||
        Object.keys(options).some(key => key !== 'endpoint' && key !== 'token')) throw new TypeError('Expected CityClient options');
    const { endpoint, token } = options;
    if (endpoint !== undefined && (typeof endpoint !== 'string' || !endpoint.trim())) throw new TypeError('Invalid City endpoint');
    if (endpoint && /^https?:\/\//i.test(endpoint.trim())) {
      if (token !== undefined && typeof token !== 'string') throw new TypeError('Invalid City token');
      this.#remote = new RemoteCity({ url: endpoint.trim(), token });
    } else {
      if ('token' in options) throw new TypeError('Only HTTP(S) endpoints accept a token');
      this.#root = local_endpoint(endpoint?.trim());
    }
  }

  city(): Promise<LocalCity | RemoteCityConnection> {
    if (this.#closing) return Promise.reject(this.#lifetime.signal.reason);
    return this.#opening ??= this.#connect().catch(error => {
      this.#opening = undefined;
      throw error;
    });
  }

  async #connect(): Promise<LocalCity | RemoteCityConnection> {
    const { signal } = this.#lifetime;
    const check = () => signal.throwIfAborted();
    if (this.#remote) {
      const city = new RemoteAccess(connected_access({ remote: this.#remote }, signal, check));
      // 升级响应校验版本；首次目录请求核验身份，不枚举业务数据或缓存授权。
      await city.capabilities();
      check();
      return city;
    }
    const local = await LocalHostClient.connect({ root_path: this.#root });
    if (!local) throw new ResourceError('host_offline', 'Start City before connecting', 5);
    this.#local = local;
    check();
    return new LocalAccess(connected_access({ local }, signal, check));
  }

  close(): Promise<void> { return this.#closing ??= this.#release(); }

  async #release(): Promise<void> {
    this.#lifetime.abort(new ResourceError('client_closed', 'City client is closed', 5));
    await this.#remote?.close();
    await this.#opening?.catch(() => undefined);
    await this.#local?.close();
  }
}
