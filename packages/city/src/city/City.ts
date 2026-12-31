/** 应用自持有的 City。执行核心仅在本进程创建；访问已有实例请使用 CityClient。 */
import { Downtown } from '@downcity/downtown';
import { bind_downtown } from './runtime/BoundDowntown.js';
import { owner_access } from './OwnerAccess.js';
import { CityAccess } from './CityAccess.js';
import { CityCore } from './runtime/CityCore.js';
import type { CityCreateOptions, CityStatus } from './types/CityOptions.js';
import { ResourceError } from '../local/resources/ResourceError.js';

/** 创建者负责模型和服务装配、启动、监听与关闭。 */
export class City extends CityAccess {
  readonly mode = 'owned';
  readonly #creation: CityCreateOptions & { /** 规范化后的应用名称。 */ name: string };
  readonly #lifetime: AbortController;
  #core?: CityCore;
  #starting?: Promise<void>;
  #closing?: Promise<void>;
  #ready = false;

  constructor(options: CityCreateOptions) {
    const lifetime = new AbortController();
    super(owner_access(() => this.host, lifetime.signal, () => {
      this.assert_open();
      if (!this.#ready) throw new Error('Call city.start() first');
    }));
    if (!options || !(options.downtown instanceof Downtown) || 'town' in options || 'downtowns' in options) {
      throw new TypeError('City requires exactly one Downtown');
    }
    const name = options.name === undefined ? 'City' : options.name;
    if (typeof name !== 'string' || !name.trim() ||
        'endpoint' in options || 'token' in options || 'root' in options) {
      throw new TypeError('Expected City creation options; use CityClient for an endpoint');
    }
    this.#lifetime = lifetime;
    this.#creation = { ...options, name: name.trim() };
  }

  get name() { return this.#creation.name; }
  get models() { return this.host.models; }
  get host(): CityCore {
    this.assert_open();
    if (this.#core) return this.#core;
    const { downtown, ...options } = this.#creation;
    const city_id = options.city_id ?? `city_${globalThis.crypto.randomUUID()}`;
    const binding = bind_downtown(city_id, downtown);
    try { return this.#core = new CityCore({ ...options, city_id }, binding); }
    catch (error) { void binding.close(); throw error; }
  }

  async start(): Promise<void> {
    this.assert_open();
    if (this.#ready) return;
    this.#starting ??= this.host.blocks.settled().then(() => {
      this.assert_open();
      this.#ready = true;
    }).finally(() => { this.#starting = undefined; });
    await this.#starting;
  }

  async status(): Promise<CityStatus> {
    this.assert_open();
    return { state: this.#ready ? 'ready' : this.#starting ? 'starting' : 'offline' };
  }

  async http(options: Parameters<CityCore['http']>[0]) {
    await this.start();
    return this.host.http(options);
  }

  stop(): Promise<void> { return this.close(); }
  close(): Promise<void> { return this.#closing ??= this.release(); }

  private async release(): Promise<void> {
    this.#lifetime.abort(new Error('City is closed'));
    await this.#starting?.catch(() => undefined);
    await this.#core?.close();
  }

  private assert_open(): void {
    if (this.#lifetime.signal.aborted) throw new ResourceError('client_closed', 'City is closed', 5);
  }
}
