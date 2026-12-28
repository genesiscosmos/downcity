/** 本机 City 持有的可选 HTTP 服务，串行应用监听配置与分享地址。 */
import type { CityHost as City } from '../../index.js';
import type { LocalCityData } from '../types/LocalHost.js';
import type { CityRemoteConfig, CityRemoteState } from '../types/CityRemote.js';
import { encode_city_connection, decode_city_connection } from '../../remote/CityConnection.js';

const key = "desktop.city_remote";
const remote_url_key = "desktop.city_remote_url";

/** 使用 SDK 相同规则校验地址，再限定分享默认值使用 HTTPS；错误不回显输入。 */
function normalize_remote_url(input: string | null): string | null {
  if (input === null || input === "") return null;
  if (typeof input !== "string") throw new Error("Remote address must be an HTTPS URL");
  const value = input.trim();
  if (!value) return null;
  const url = decode_city_connection(encode_city_connection({ url: value, token: "validation-only" })).url;
  if (new URL(url).protocol !== "https:") throw new Error("Remote address must use HTTPS");
  return url;
}
const defaults: CityRemoteConfig = { enabled: false, host: "127.0.0.1", port: 5314 };

/** 拥有独立 HTTP 监听句柄，复用 City 的路由及授权。 */
export class LocalRemote {
  private server: Awaited<ReturnType<City["http"]>> | undefined;
  private chain: Promise<unknown> = Promise.resolve();
  private state: CityRemoteState;
  private disposed = false;

  constructor(private readonly data: Pick<LocalCityData, 'settings'>, private readonly city: City, private readonly changed: () => void) {
    this.state = {
      config: { ...defaults, ...data.settings.get<CityRemoteConfig>(key) },
      remote_url: normalize_remote_url(data.settings.get<string | null>(remote_url_key) ?? null),
      status: "disabled", url: null, error: null,
    };
  }

  async get(): Promise<CityRemoteState> { return structuredClone(this.state); }

  /** 保存分享地址与监听操作共用串行链，但不关闭或重新装配 HTTP Server。 */
  set_remote_url(input: string | null): Promise<CityRemoteState> {
    let remote_url: string | null;
    try { remote_url = normalize_remote_url(input); }
    catch (error) { return Promise.reject(error); }
    const operation = this.chain.then(() => {
      if (this.disposed) throw new Error("City Remote is closed");
      this.data.settings.set(remote_url_key, remote_url);
      this.state = { ...this.state, remote_url };
      this.changed();
      return this.get();
    });
    this.chain = operation.catch(() => {});
    return operation;
  }

  /** 在 Agent 初始化结束后恢复服务；错误保留在状态，不阻止 City 启动。 */
  async restore(): Promise<void> { if (this.state.config.enabled) await this.configure(this.state.config); }

  configure(config: CityRemoteConfig): Promise<CityRemoteState> {
    if (typeof config?.enabled !== "boolean" || typeof config.host !== "string" || !config.host.trim() || !Number.isInteger(config.port) || config.port < 1 || config.port > 65535) return Promise.reject(new Error("Invalid City Remote host or port"));
    const next = { enabled: config.enabled, host: config.host.trim(), port: config.port };
    const operation = this.chain.then(async () => {
      if (this.disposed) throw new Error("City Remote is closed");
      this.data.settings.set(key, next);
      await this.server?.close();
      this.server = undefined;
      this.state = { ...this.state, config: next, status: "disabled", url: null, error: null };
      if (next.enabled) {
        try {
          this.server = await this.city.http({ host: next.host, port: next.port });
          const binding = this.server.binding()!;
          this.state = { ...this.state, config: next, status: "running", url: binding.url, error: null };
        } catch (error) {
          await this.server?.close().catch(() => {});
          this.server = undefined;
          this.state = { ...this.state, config: next, status: "error", url: null, error: error instanceof Error ? error.message : String(error) };
        }
      }
      this.changed();
      return this.get();
    });
    this.chain = operation.catch(() => {});
    return operation;
  }

  /** 退出时关闭服务，然后才允许组合根关闭 City 和数据库。 */
  async close(): Promise<void> {
    this.disposed = true;
    await this.chain;
    await this.server?.close();
    this.server = undefined;
  }
}
