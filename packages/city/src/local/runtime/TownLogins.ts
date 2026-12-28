/** 交互式登录由本机 City 持有。每条连接独占一个事务，窗口只持有临时标识。 */
import type { Downtown, UserSessionCredentials } from '@downcity/downtown';
import type { TownConnection } from '../types/TownConnection.js';
import { TownLoginTransaction } from './TownLoginTransaction.js';
import { ResourceError } from '../resources/ResourceError.js';

interface PendingLogin {
  /** 启动时的连接及其修订。 */ connection: TownConnection;
  /** 仅用于取消该窗口的请求。 */ owner?: string;
  /** 浏览器回调或输入表单的生命周期。 */ transaction: TownLoginTransaction;
  /** 已经启动的临时事务标识。 */ id?: string;
}

export class TownLogins {
  private readonly pending = new Map<string, PendingLogin>();

  constructor(
    private readonly active: (id: string) => TownConnection,
    private readonly create_client: (url: string) => Downtown,
    private readonly commit: (connection: TownConnection, credentials: UserSessionCredentials, signal: AbortSignal) => Promise<void>,
  ) {}

  async login(id: string, provider: string, owner?: string) {
    const connection = this.active(id);
    if (typeof provider !== 'string' || !provider.trim() || (owner !== undefined && (typeof owner !== 'string' || !owner))) {
      throw new ResourceError('validation_error', 'Invalid sign-in request', 2);
    }
    this.cancel_connection(id);
    const transaction = new TownLoginTransaction({
      now: Date.now, create_downtown: this.create_client,
      on_close: () => { if (this.pending.get(id) === entry) this.pending.delete(id); },
      complete_login: async (_url, token, signal, credentials) => {
        signal.throwIfAborted();
        this.check(entry);
        await this.commit(connection, { ...credentials, user_token: token }, signal);
      },
    });
    const entry: PendingLogin = { connection, transaction, owner };
    this.pending.set(id, entry);
    try {
      const result = await transaction.start({ downtown_url: connection.url, provider_id: provider });
      if (result.status === 'done') this.release(entry);
      else {
        this.check(entry);
        if (result.url && !['https:', 'http:'].includes(new URL(result.url).protocol)) throw new Error('Invalid sign-in URL');
        entry.id = result.login_id;
      }
      return result;
    } catch {
      this.release(entry);
      throw new ResourceError('login_failed', 'Could not start sign-in', 4);
    }
  }

  async login_result(id: string) {
    const entry = this.find(id);
    try {
      const result = await entry.transaction.poll(id);
      if (result.status === 'done') this.release(entry);
      return result;
    } catch { throw new ResourceError('login_failed', 'Could not complete sign-in', 4); }
  }

  async continue_login(id: string, input: Record<string, string>) {
    const entry = this.find(id);
    try {
      const result = await entry.transaction.continue_login(id, input);
      if (result.status === 'done') this.release(entry);
      return result;
    } catch { throw new ResourceError('login_failed', 'Could not submit sign-in form', 4); }
  }

  async cancel_login(id: string) {
    if (typeof id === 'string' && id) for (const entry of this.pending.values()) if (entry.id === id) this.release(entry);
    return true;
  }

  async cancel_logins(owner: string) {
    if (typeof owner !== 'string' || !owner) throw new ResourceError('validation_error', 'Missing login owner', 2);
    for (const entry of this.pending.values()) if (entry.owner === owner) this.release(entry);
    return true;
  }

  cancel_connection(id: string) {
    const entry = this.pending.get(id);
    if (entry) this.release(entry);
  }

  dispose() { for (const entry of this.pending.values()) this.release(entry); }

  private release(entry: PendingLogin) {
    const id = entry.connection.downtown_id;
    if (this.pending.get(id) === entry) this.pending.delete(id);
    entry.transaction.dispose();
  }

  private check(entry: PendingLogin) {
    const { downtown_id, revision } = entry.connection;
    if (this.pending.get(downtown_id) !== entry || this.active(downtown_id).revision !== revision) {
      throw new ResourceError('dependency_conflict', 'Service connection changed during sign-in', 4);
    }
  }

  private find(id: string) {
    const entry = typeof id === 'string' && id && [...this.pending.values()].find(item => item.id === id);
    if (!entry) throw new ResourceError('resource_not_found', 'Login transaction expired', 3);
    this.check(entry);
    return entry;
  }
}
