/**
 * 本机宿主：区分内置部署和指定的单个目标，负责授权与客户端生命周期。
 * 同一实现用于常驻 City 和持有独占 root 租约的离线命令；不启动监听或进程。
 */
import { select_local_target } from './LocalDowntownTarget.js';
import { open_binding } from '../../city/runtime/BoundDowntown.js';
import type { DowntownRuntime } from '../../city/types/DowntownRuntime.js';
import { resolve_local_city_id } from './LocalCityIdentity.js';
import { z } from 'zod';
import { connection_paths } from '../resources/TownMethods.js';
import { ModelSources } from './ModelSources.js';
import { DowntownServices } from '../../city/runtime/DowntownServices.js';
import { TownError, create_downtown_id, type TownOptions, type TownAuthAdapter, type TownRegistration } from "../../town/index.js";
import { LocalDowntowns } from './LocalDowntowns.js';
import { TownLogins } from './TownLogins.js';
import { ResourceError } from '../resources/ResourceError.js';
import { TownImageJobRepository } from '../repositories/TownImageJobRepository.js';
import { normalize_town_url } from './TownConnectionMigration.js';
import { TownServiceDispatcher, TOWN_SERVICE_CAPABILITIES } from '../resources/TownServiceDispatcher.js';
import { Downtown, type UserSessionCredentials } from "@downcity/downtown";
import type { LocalCityData } from "../types/LocalHost.js";

/** 本机管理通道明确允许的 Town 操作。 */
export const LOCAL_TOWN_CAPABILITIES = [
  "model_imports.connections.list", "model_imports.connections.get", "model_imports.connections.add", "model_imports.connections.accounts",
  "model_imports.connections.login", "model_imports.connections.whoami", ...connection_paths, ...TOWN_SERVICE_CAPABILITIES,
] as const;

/** 成对环境来源不读取其他连接凭据，不覆盖持久连接。 */
export function read_local_town_environment(): { /** 临时 endpoint。 */ url: string; /** 临时凭据，仅进程内使用。 */ user_token: string } | undefined {
  const url = process.env.DOWNCITY_DOWNTOWN_URL?.trim();
  const user_token = process.env.DOWNCITY_USER_TOKEN?.trim();
  if (Boolean(url) !== Boolean(user_token)) throw new ResourceError("validation_error", "DOWNCITY_DOWNTOWN_URL and DOWNCITY_USER_TOKEN must be provided together", 2);
  return url && user_token ? { url: normalize_town_url(url), user_token } : undefined;
}

/** 宿主先装配模型来源，再向 City 提供唯一服务绑定。 */
export class LocalTownHost {
  private readonly options: TownOptions;
  /** Notify connected clients only after the account has been committed. */
  on_login?: (id: string) => void;
  readonly logins = new TownLogins(id => {
    const connection = this.require_connection(id);
    if (connection.status !== 'active') throw new ResourceError('resource_not_found', 'Service connection unavailable', 3);
    return connection;
  }, url => new Downtown({ url }), async ({ downtown_id, revision }, credentials, signal) => {
    await this.require_sources().login(downtown_id, { provider: 'cli-exchange', input: { credentials, revision }, signal });
    await this.refresh_catalog();
    this.on_login?.(downtown_id);
  });
  private sources?: ModelSources;
  private readonly upstream?: ModelSources;
  private readonly deployment_id?: string;
  private readonly direct_id?: string;
  /** 实际响应 reader 归当前 owner，不随单次管理请求结束释放。 */
  private service_bridge?: TownServiceDispatcher;
  private readonly clients = new Map<string, Downtown>();
  private readonly owned = new Set<Downtown>();
  private readonly changes = new Set<string>();
  /** 历史任务查询客户端按精确授权来源缓存，不影响当前身份。 */
  private readonly image_clients = new Map<string, Downtown>();

  constructor(private readonly data: Pick<LocalCityData, "database" | "town_connections" | "settings" | "root_path">) {
    if (data.settings?.get('desktop.model_migration') != null) throw Error('desktop_migration_requires_host');
    const deployment = data.settings?.get('desktop.model_deployment');
    if (deployment !== undefined && deployment !== null) {
      this.deployment_id = z.strictObject({ version: z.literal(1), downtown_id: z.templateLiteral(['local:', z.uuid()]) }).parse(deployment).downtown_id;
      if (!Array.isArray(data.settings.get('desktop.channel_groups'))) throw Error('desktop_missing_channels');
    }
    const environment = this.deployment_id ? undefined : read_local_town_environment();
    const environment_id = environment && create_downtown_id(environment.url);
    if (!this.deployment_id) {
      const target = select_local_target(data, environment_id, process.env.DOWNCITY_DOWNTOWN_ID);
      if (target.kind === 'embedded') this.deployment_id = target.id;
      else this.direct_id = target.id;
    }
    const connections: Record<string, TownRegistration> = {};
    for (const connection of data.town_connections.list()) {
      if (this.direct_id && connection.downtown_id !== this.direct_id) continue;
      const credentials = data.town_connections.credentials(connection.downtown_id);
      // 未核验迁移主体不得凭 Token 猜测执行身份；历史仍保留，明确重新登录。
      const verified = credentials?.auth_scope_id && credentials.user_id ? credentials : undefined;
      const client = this.create_client(connection.url, verified?.user_token, verified?.session_id);
      this.clients.set(connection.downtown_id, client);
      connections[connection.downtown_id] = { client, name: connection.name,
        auth_scope_id: verified?.auth_scope_id ?? `guest:${connection.downtown_id}`, durable: Boolean(verified) };
    }
    if (environment && this.direct_id === environment_id) {
      const downtown_id = create_downtown_id(environment.url);
      if (connections[downtown_id]) throw new ResourceError("dependency_conflict", "Environment Downtown address is already registered; use its saved login", 4);
      connections[downtown_id] = { client: this.create_client(environment.url, environment.user_token), name: "Environment (temporary)", durable: false };
    }
    const options: TownOptions = { connections, auth: this.create_auth_adapter(), image_jobs: new TownImageJobRepository(data.database),
      resolve_image_user: async (origin) => {
        const credentials = data.town_connections.credentials(origin.downtown_id, origin.auth_scope_id);
        if (!credentials || credentials.url !== origin.endpoint_url || credentials.auth_scope_id !== origin.auth_scope_id) throw new ResourceError("dependency_conflict", "Restore the original service identity to query this image", 4);
        const key = `${origin.downtown_id}:${origin.auth_scope_id}`;
        let client = this.image_clients.get(key);
        if (!client) { client = this.create_client(credentials.url, credentials.user_token, credentials.session_id); this.image_clients.set(key, client); }
        return client.user;
      },
    };
    if (this.deployment_id) {
      this.upstream = new ModelSources(resolve_local_city_id(data.root_path), 'imports', { ...options, catalog_timeout_ms: 12000 });
      // 本机仅绑定内置实例；外部账号负责导入和原任务查询。
      const upstream = this.upstream;
      this.options = {
        image_jobs: options.image_jobs,
        read_external_image_job: (origin, signal) => {
          if (origin.downtown_id === this.deployment_id) return;
          return upstream.models.image_result({ job_id: origin.job_id, signal });
        },
      };
    } else this.options = options;
  }

  local?: LocalDowntowns;
  /** 在构造 City 前完成装配。目录、模型执行和服务调用共用相同的服务身份。 */
  async open(on_model_success?: TownOptions['on_model_success']): Promise<DowntownRuntime> {
    if (this.sources) throw Error('local_services_already_open');
    const city_id = resolve_local_city_id(this.data.root_path);
    const options = { ...this.options, on_model_success };
    if (this.deployment_id && this.upstream) {
      const imports = this.sources = this.upstream;
      this.local = new LocalDowntowns(undefined, this.data, async () => {});
      const desktop = this.local.use_desktop(this.deployment_id, imports, () =>
        imports.list().map(item => ({
          id: `town:${item.downtown_id}`, protocol: 'town', connection_id: item.downtown_id,
        })), async () => { await runtime.models.list({ refresh: true }); });
      await this.local.restore();
      const { runtime, get } = open_binding(city_id, desktop.client, options, {
        name: 'Desktop', auth_scope_id: this.deployment_id, durable: true,
      }, desktop.model_routes);
      this.service_bridge = new TownServiceDispatcher({ ...runtime, get }, this.deployment_id);
      return runtime;
    }
    if (!this.direct_id) throw Error('downtown_binding_missing');
    const registry = this.sources = new ModelSources(city_id, { downtown_id: this.direct_id }, options);
    try {
      this.local = new LocalDowntowns(registry, this.data, async () => {});
      await this.local.restore();
      registry.get(this.direct_id); // 选中目标恢复失败时不发布空的 City。
      const runtime = Object.freeze({ models: registry.models, services: new DowntownServices(registry), close: () => registry.close() });
      this.service_bridge = new TownServiceDispatcher({ ...runtime, get: registry.get.bind(registry) }, this.direct_id);
      return runtime;
    } catch (error) {
      await registry.close();
      throw error;
    }
  }

  /** 账号修改已经提交，目录故障不能诱发调用方重试登录或创建。 */
  private async refresh_catalog() {
    if (!this.upstream) return;
    try { await this.local?.refresh_desktop(); }
    catch { console.warn('Desktop model catalog refresh failed'); }
  }

  /** 只向管理通道返回非秘密资料；密码、Token 和刷新信息从不进入返回值。 */
  async dispatch(method: string, input: Record<string, unknown>): Promise<unknown> {
    if (!(LOCAL_TOWN_CAPABILITIES as readonly string[]).includes(method)) throw new ResourceError("capability_missing", "Unsupported Town operation", 5);
    try {
      if ((TOWN_SERVICE_CAPABILITIES as readonly string[]).includes(method)) return await this.service_bridge!.dispatch(method, input);
      const result = await this.dispatch_operation(method, input);
      if (/^model_imports\.connections\.(add|restore|remove|login|logout|select_account)$/.test(method)) await this.refresh_catalog();
      if (/^model_imports\.connections\.(remove|rename|login|logout|select_account|delete_disabled)$/.test(method)) {
        this.logins.cancel_connection(String(input.downtown_id));
      }
      return result;
    }
    catch (error) {
      if (error instanceof TownError) throw new ResourceError(error.code, error.code, 4);
      throw error;
    }
  }

  private async dispatch_operation(method: string, input: Record<string, unknown>): Promise<unknown> {
    const town = this.require_sources();
    const repository = this.data.town_connections;
    if (this.direct_id && ['model_imports.connections.add', 'model_imports.connections.remove', 'model_imports.connections.restore'].includes(method)) {
      throw new ResourceError('dependency_conflict', 'Cannot change a fixed Downtown binding', 4);
    }
    const downtown_id = typeof input.downtown_id === "string" ? input.downtown_id : "";
    if (method === "model_imports.connections.list") {
      return { items: repository.list({ include_removed: input.include_removed === true })
          .filter(item => !this.direct_id || item.downtown_id === this.direct_id),
        sources: town.list().map(({ user: _user, ...source }) => source) };
    }
    // 固定宿主的管理范围和执行范围一致，避免直接写仓储绕开来源限制。
    if (this.direct_id && downtown_id !== this.direct_id) {
      throw new ResourceError('resource_not_found', 'Outside the fixed Downtown binding', 3);
    }
    if (method === "model_imports.connections.get") return this.require_connection(downtown_id);
    if (method === "model_imports.connections.accounts") {
      const connection = this.require_connection(downtown_id);
      if (connection.status !== "active") throw new ResourceError("resource_not_found", "Active service connection not found", 3);
      return repository.accounts(connection.downtown_id);
    }
    if (method === "model_imports.connections.whoami") {
      const connection = town.get(downtown_id);
      const current = await connection.user.current();
      return { downtown_id, auth_scope_id: connection.auth_scope_id, user: current.user, profile: current.profile };
    }
    // 同一连接的管理事务串行拒绝，不阻塞其他连接；Town 负责实际请求租约。
    const change_key = method === "model_imports.connections.add" ? `url:${normalize_town_url(String(input.url ?? ""))}` : downtown_id;
    if (this.changes.has(change_key)) throw new ResourceError("resource_busy", "Service connection is being changed", 4);
    this.changes.add(change_key);
    try {
      if (method === "model_imports.connections.add") {
        const url = normalize_town_url(String(input.url ?? ""));
        return this.data.database.transaction(() => {
          const connection = repository.add({ url, name: typeof input.name === "string" ? input.name : undefined });
          if (!town.list().some((item) => item.downtown_id === connection.downtown_id)) this.register(connection.downtown_id);
          return connection;
        });
      }
      const connection = this.require_connection(downtown_id);
      if (input.revision !== undefined && input.revision !== connection.revision) throw new ResourceError("dependency_conflict", "Service connection changed; retry with its latest revision", 4);
      if (method === "model_imports.connections.login") {
        if (input.url !== connection.url) throw new ResourceError("dependency_conflict", "Service endpoint changed during sign in", 4);
        return await town.login(downtown_id, { provider: "cli-exchange", input: { credentials: input.credentials, revision: connection.revision } });
      }
      if (method === "model_imports.connections.select_account") {
        const account_id = input.account_id;
        if (typeof account_id !== 'string' || !account_id || connection.status !== 'active') {
          throw new ResourceError('validation_error', 'Active connection and account ID required', 2);
        }
        const account = repository.accounts(downtown_id).find(item => item.account_id === account_id);
        if (!account?.auth_scope_id || !account.user_id || account.url !== connection.url) {
          throw new ResourceError('validation_error', 'Account requires verified sign in', 2);
        }
        const credentials = repository.credentials(downtown_id, account.auth_scope_id);
        if (!credentials || credentials.url !== connection.url || credentials.user_id !== account.user_id) {
          throw new ResourceError('validation_error', 'Account requires sign in', 2);
        }
        const revision = town.get(downtown_id).revision;
        const client = this.create_client(connection.url, credentials.user_token, credentials.session_id);
        try {
          const current = await client.user.current();
          if (current.user.user_id !== account.user_id) throw new ResourceError('dependency_conflict', 'Saved account identity changed', 4);
          await town.replace(downtown_id, { client, name: connection.name, auth_scope_id: account.auth_scope_id, durable: true }, revision, async () => {
            repository.select_account(downtown_id, account_id, connection.revision);
          });
        } catch (error) {
          this.owned.delete(client);
          await client.dispose();
          throw error;
        }
        const previous = this.clients.get(downtown_id);
        this.clients.set(downtown_id, client);
        if (previous) {
          try { await previous.dispose(); this.owned.delete(previous); }
          catch { console.warn('Previous Town client cleanup deferred'); }
        }
        return null;
      }
      if (method === "model_imports.connections.logout") { await town.logout(downtown_id); return this.require_connection(downtown_id); }
      if (method === "model_imports.connections.delete_disabled") {
        repository.delete_disabled(downtown_id, input.revision as number);
        return null;
      }
      if (method === "model_imports.connections.rename") {
        const result = repository.rename(downtown_id, String(input.name ?? ""), connection.revision);
        if (connection.status === "active") town.rename(downtown_id, result.name);
        return result;
      }
      if (method === "model_imports.connections.remove") {
        if (connection.status === "removed") return connection;
        const registration = this.registration(downtown_id);
        await town.remove(downtown_id); // Busy 发生在任何持久修改之前。
        try { return repository.remove(downtown_id, connection.revision); }
        catch (error) { town.add(downtown_id, registration.client, registration); throw error; }
      }
      if (method === "model_imports.connections.restore") {
        if (connection.status === "active") return connection;
        const result = repository.restore(downtown_id, connection.revision);
        try { this.register(downtown_id); return result; }
        catch (error) { repository.remove(downtown_id, result.revision); throw error; }
      }
      throw new ResourceError("capability_missing", "Unsupported Town operation", 5);
    } finally { this.changes.delete(change_key); }
  }

  /** Town 先释放借用后再释放宿主拥有的客户端。 */
  /** 在 Town.close 之前调用，先结束所有响应租约。 */
  async close_responses(): Promise<void> { await this.service_bridge?.dispose(); }

  async dispose(): Promise<void> {
    this.logins.dispose();
    await this.close_responses();
    const results = await Promise.allSettled([this.local?.dispose()]);
    if (this.upstream) results.push(...await Promise.allSettled([this.upstream.close()]));
    results.push(...await Promise.allSettled([...this.owned].map(client => client.dispose())));
    this.owned.clear(); this.clients.clear();
    const errors = results.flatMap((result) => result.status === "rejected" ? [result.reason] : []);
    if (errors.length) throw new AggregateError(errors, "本地 Town client cleanup failed");
  }

  private create_auth_adapter(): TownAuthAdapter {
    return {
      login: async (context, input) => {
        if (input.provider !== "cli-exchange") throw new ResourceError("validation_error", "Use city towns login <url> for CLI sign in", 2);
        const credentials = require_credentials(input.input?.credentials);
        const connection = this.require_connection(context.connection.downtown_id);
        if (input.input?.revision !== connection.revision || connection.url !== context.connection.endpoint_url) throw new ResourceError("dependency_conflict", "Service connection changed during sign in", 4);
        const client = this.create_client(connection.url, credentials.user_token);
        try {
          const verified = await client.user.current();
          input.signal?.throwIfAborted();
          const user_id = verified.user.user_id;
          if (!user_id) throw new ResourceError("validation_error", "Sign-in identity could not be verified", 2);
          const auth_scope_id = this.data.town_connections.prepare_account_scope(connection.downtown_id, user_id, connection.revision);
          const renewable = this.create_client(connection.url, credentials.user_token, credentials.session_id);
          try { await context.commit({ client: renewable, name: connection.name, auth_scope_id, durable: true }, async () => {
            input.signal?.throwIfAborted();
            this.data.town_connections.commit_account(connection, { user_id, user_token: credentials.user_token,
              session_id: credentials.session_id, auth_scope_id, display_name: verified.profile?.display_name, email: verified.profile?.email, avatar_url: verified.profile?.avatar_url }, credentials);
          }); } catch (error) { await renewable.dispose(); this.owned.delete(renewable); throw error; }
          // 保存后客户端续期始终只读取这一个 session，不跟随新选择的账户。
          const previous = this.clients.get(connection.downtown_id);
          this.clients.set(connection.downtown_id, renewable);
          if (previous) { await previous.dispose(); this.owned.delete(previous); }
          await client.dispose(); this.owned.delete(client);
          return { status: "done" };
        } catch (error) { await client.dispose(); this.owned.delete(client); throw error; }
      },
      logout: async (context) => {
        const connection = this.require_connection(context.connection.downtown_id);
        const previous = this.clients.get(connection.downtown_id);
        const credentials = this.data.town_connections.credentials(connection.downtown_id);
        const row = this.data.town_connections.logout_session(connection.downtown_id);
        const guest = this.create_client(connection.url);
        // 远端撤销使用原身份的静态快照；已失效的续期 resolver 不得阻止 logout 请求发出。
        const revoker = credentials ? this.create_client(connection.url, row?.user_token || credentials.user_token) : undefined;
        try {
          await context.commit({ client: guest, name: connection.name, auth_scope_id: `guest:${connection.downtown_id}`, durable: true }, async () => {
            this.data.town_connections.logout(connection.downtown_id, connection.revision);
          });
        } catch (error) {
          await guest.dispose(); this.owned.delete(guest);
          if (revoker) { await revoker.dispose(); this.owned.delete(revoker); }
          throw error;
        }
        this.clients.set(connection.downtown_id, guest);
        if (revoker) {
          try { await revoker.user.account.logout(row?.refresh_token); } catch { /* 本地退出已经提交，远端不可用不会恢复凭据。 */ }
          finally { await revoker.dispose(); this.owned.delete(revoker); }
        }
        if (previous) { await previous.dispose(); this.owned.delete(previous); }
      },
    };
  }

  private create_client(url: string, user_token?: string, session_id?: string): Downtown {
    const client = new Downtown({ url, user_token, resolve_user_token: session_id ? (fetcher) => this.data.town_connections.session_token(url, session_id, fetcher) : undefined });
    this.owned.add(client);
    return client;
  }

  private registration(downtown_id: string): TownRegistration {
    const connection = this.require_connection(downtown_id);
    const credentials = this.data.town_connections.credentials(downtown_id);
    const verified = credentials?.auth_scope_id && credentials.user_id ? credentials : undefined;
    const client = this.clients.get(downtown_id) ?? this.create_client(connection.url, verified?.user_token, verified?.session_id);
    return { client, name: connection.name, auth_scope_id: verified?.auth_scope_id ?? `guest:${downtown_id}`, durable: true };
  }

  private register(downtown_id: string): void {
    const registration = this.registration(downtown_id);
    this.require_sources().add(downtown_id, registration.client, registration);
    this.clients.set(downtown_id, registration.client);
  }

  private require_connection(downtown_id: string) {
    const connection = this.data.town_connections.get(downtown_id);
    if (!connection) throw new ResourceError("resource_not_found", "Service connection not found", 3);
    return connection;
  }

  require_sources(): ModelSources {
    if (!this.sources) throw new ResourceError("host_offline", "Model sources are not ready", 5);
    return this.sources;
  }
}

/** 管理通道输入必须包含完整可续期凭据，具体协议与主体由远端和仓储再次校验。 */
function require_credentials(value: unknown): UserSessionCredentials {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new ResourceError("validation_error", "Login exchange is required", 2);
  const fields = ["user_token", "session_id", "refresh_token", "expires_at", "refresh_expires_at"];
  if (fields.some((field) => typeof (value as Record<string, unknown>)[field] !== "string" || !(value as Record<string, unknown>)[field])) throw new ResourceError("validation_error", "Login exchange did not return renewable credentials", 2);
  return value as UserSessionCredentials;
}
