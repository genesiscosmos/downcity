/** 只连接已运行的 City。共享业务实现由构建器打入产物，发布包不引用宿主入口。 */
import { LocalAccess, RemoteAccess, type CityAPI } from '../../city/bin/city/CityAccess.js';
import { LocalHostClient } from '../../city/bin/local/resources/LocalHostClient.js';
import { ResourceError } from '../../city/bin/local/resources/ResourceError.js';
import { local_endpoint } from '../../city/bin/local/process/Endpoint.js';
import { RemoteCity } from '../../city/bin/remote/RemoteCity.js';

export { ResourceError, type CityAPI };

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
      await this.#remote.agents.list();
      check();
      return new RemoteAccess(this.#remote, signal, check);
    }
    const local = await LocalHostClient.connect({ root_path: this.#root });
    if (!local) throw new ResourceError('host_offline', 'Start City before connecting', 5);
    this.#local = local;
    check();
    return new LocalAccess(local, signal, check);
  }

  close(): Promise<void> { return this.#closing ??= this.#release(); }

  async #release(): Promise<void> {
    this.#lifetime.abort(new ResourceError('client_closed', 'City client is closed', 5));
    await this.#remote?.close();
    await this.#opening?.catch(() => undefined);
    await this.#local?.close();
  }
}
