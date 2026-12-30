/**
 * 宿主持有的模型来源及登录事务。只管理账号和模型执行，不构造服务目录。
 * 登录提交复查原登记代次，授权变化不得重定向正在运行的请求。
 */
import type { DowntownAccountProvider } from '@downcity/downtown';
import { TownConnections } from '../../town/TownConnections.js';
import { TownModels } from '../../town/TownModels.js';
import { TownError } from '../../town/ExecutionLease.js';
import type { SourceScope, TownLoginInput, TownLoginResult, TownOptions } from '../../town/types/Town.js';

export class ModelSources extends TownConnections {
  /** 目录和任务执行共享同一组来源租约。 */
  readonly models: TownModels;
  private readonly auth: TownOptions['auth'];

  constructor(city_id: string, scope: SourceScope, options: TownOptions = {}) {
    super(city_id, scope);
    const { connections, auth, ...execution } = options;
    this.auth = auth;
    this.models = new TownModels(this, execution);
    for (const [id, registration] of Object.entries(connections ?? {})) {
      this.add(id, registration.client, registration);
    }
  }

  /** 读取指定连接的登录 Provider；无宿主适配器时直接读取公开 Accounts Service。 */
  async login_providers(downtown_id: string): Promise<DowntownAccountProvider[]> {
    const state = this.require(downtown_id);
    const release = this.acquire(state);
    try {
      const providers = this.auth?.login_providers
        ? await this.auth.login_providers(state.source)
        : await state.user.account.providers();
      this.assert_current(state);
      return providers;
    } finally { release(); }
  }

  /** 交互登录由宿主实现；SDK 没有浏览器或凭据持久化能力时明确拒绝。 */
  async login(downtown_id: string, input: TownLoginInput): Promise<TownLoginResult> {
    const auth = this.auth;
    if (!auth) throw new TownError("town_auth_adapter_required");
    const state = this.require(downtown_id);
    const connection = { ...state.source };
    return auth.login({
      connection,
      commit: async (registration, persist) => this.replace(downtown_id, registration, connection.revision, persist),
    }, input);
  }

  /** 退出只作用于目标连接；适配器决定远端撤销与本地 guest/无凭据注册。 */
  async logout(downtown_id: string): Promise<void> {
    const auth = this.auth;
    if (!auth) throw new TownError("town_auth_adapter_required");
    const state = this.require(downtown_id);
    await auth.logout({
      connection: { ...state.source },
      commit: async (registration, persist) => { await this.replace(downtown_id, registration, state.source.revision, persist); return this.get(downtown_id); },
    });
  }

  /** 先关闭模型执行，再释放宿主客户端的借用。 */
  override async close(): Promise<void> {
    await this.models.close();
    await super.close();
  }
}
