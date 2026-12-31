/**
 * 本机配置由 ResourceCoordinator 串行写入。内置部署更新渠道，独立部署仅更新选定实例。
 * 实例由宿主持有，在 City 释放执行租约后销毁；配置数量不决定实例数量。
 */
import { DesktopDowntown } from './DesktopModelCatalog.js';
import type { MigratedTownChannel } from './ChannelMigration.js';
import { local_credentials, type CredentialStore } from './LocalCredentials.js';
import type { ModelSources } from './ModelSources.js';
import type { LocalCityData } from "../types/LocalHost.js";
import { read_gateway_models } from "./GatewayModels.js";
import { split_desktop_channels, open_local_key, local_view, prepare_local_config, read_local_config, type StoredLocalDowntown } from "./local_downtown_config.js";
import { local_models, open_local_runtime } from "./local_downtown_runtime.js";

const settings_key = "desktop.local_downtowns";
type LocalRuntime = Awaited<ReturnType<typeof open_local_runtime>>;

export class LocalDowntowns {
  private desktop?: DesktopDowntown;
  private status?: Awaited<ReturnType<DesktopDowntown['refresh']>>;
  private remote_channels?: () => MigratedTownChannel[];
  private runtime?: LocalRuntime;
  private configs: StoredLocalDowntown[] = [];
  private invalid_storage = false;
  private rejected: unknown[] = [];

  constructor(
    private readonly registry: ModelSources | undefined,
    private readonly data: Pick<LocalCityData, "settings" | "root_path">,
    private readonly ensure_network_ready: () => Promise<void>,
    private readonly store: CredentialStore = local_credentials(data.root_path, 'downtown'),
  ) {}

  /** 独立配置登记只适用于尚未迁移的宿主，Desktop 没有这个入口。 */
  private get town() {
    if (!this.registry) throw Error('desktop_registry_not_available');
    return this.registry;
  }

  /** 先装配内置部署，再向宿主交付单个客户端。 */
  use_desktop(id: string, upstream: ModelSources, remote_channels: () => MigratedTownChannel[], invalidate: () => Promise<void>) {
    if (this.registry || this.desktop || this.runtime) throw Error('desktop_already_configured');
    this.desktop = new DesktopDowntown(this.data.root_path, id, invalidate, upstream.models, this.store, this.ensure_network_ready);
    this.remote_channels = remote_channels;
    return this.desktop;
  }

  /** 远程登录和渠道编辑均使用当前完整目录；停用渠道不读取凭据。 */
  async refresh_desktop(configs = this.configs, required: string[] = []) {
    if (!this.desktop || !this.remote_channels) return;
    const channels = configs.flatMap(config => config.channels.map(channel => ({
      ...channel, enabled: config.enabled, name: config.name,
    })));
    this.status = await this.desktop.refresh([...channels, ...this.remote_channels()], required);
  }

  /** 逐项恢复。单项无法解密或打开数据库时仍保留其配置供修复。 */
  async restore(): Promise<void> {
    try {
      const snapshot = read_local_config(this.data.settings.get(this.desktop ? 'desktop.channel_groups' : settings_key) ?? []);
      this.configs = snapshot.configs;
      this.rejected = snapshot.rejected;
      this.invalid_storage = false;
    } catch {
      this.invalid_storage = true;
      if (this.desktop) throw Error('desktop_invalid_channels');
      console.warn("Local Downtown configuration could not be read");
      return;
    }
    if (this.desktop) {
      if (this.rejected.length) throw Error('desktop_invalid_channels');
      if (this.configs.some(item => item.channels.length > 1)) {
        const split = split_desktop_channels(this.configs);
        this.persist(split);
        this.configs = split;
      }
      return this.refresh_desktop();
    }
    const config = this.configs.find(item => item.downtown_id === this.town.target_id);
    if (!config || !config.enabled || this.runtime) return;
    const models = await local_models(config, this.store, this.ensure_network_ready);
    const runtime = await open_local_runtime(this.data.root_path, config, models);
    try {
      const { downtown_id, name } = config;
      this.town.add(downtown_id, runtime.client, { name, auth_scope_id: downtown_id, durable: true });
      this.runtime = runtime;
    } catch (error) {
      await runtime.dispose();
      throw error;
    }
  }

  /** 重新读取网关时仅允许复用该 Downtown、同一目标的已保存渠道密钥。 */
  gateway_models(input: unknown) {
    return read_gateway_models(input, this.ensure_network_ready, async (id, address) => {
      const config = this.configs.find(item => item.downtown_id === id);
      const channel = config?.channels.find(item => item.origin?.kind === "magpie"
        && item.protocol === "completions" && item.base_url === address);
      return channel && open_local_key(this.store, channel);
    });
  }

  async list() {
    if (this.invalid_storage) throw new Error("local_downtown_invalid_config");
    const items = this.configs.map(config => local_view(config, config.enabled && (this.desktop
      ? config.channels.some(channel => this.status?.unavailable.includes(channel.id))
      : this.runtime?.client.id !== config.downtown_id)));
    return { items, partial: this.rejected.length > 0, issues: this.status?.issues ?? [], deployment: this.status?.deployment };
  }

  /** 手动刷新只读取已登记来源，不接受外部传入的渠道或凭据。 */
  async reload() {
    await this.refresh_desktop();
  }

  /** 只在本机部署完成后提供累计技术用量。 */
  async usage(days: number = 0) { return this.desktop?.usage(days) ?? null; }

  private persist(configs: StoredLocalDowntown[]): void {
    this.data.settings.set(this.desktop ? 'desktop.channel_groups' : settings_key, [...configs, ...this.rejected]);
  }

  /** 准备工作不影响现有运行时；持久化失败不发布，SDK 拒绝变更时回写上一版。 */
  async save(input: unknown) {
    if (this.invalid_storage) throw new Error("local_downtown_invalid_config");
    // 全部输入校验通过后才创建凭据；发布失败仅回收本次新增的版本。
    const staged: string[] = [];
    const config = prepare_local_config(input, this.configs, value => `pending:${staged.push(value) - 1}`);
    if (!this.desktop && (config.downtown_id !== this.town.target_id || !config.enabled)) {
      throw Error('downtown_binding_conflict');
    }
    if (this.desktop && config.channels.length !== 1) throw Error('local_downtown_invalid_channel');
    const previous = this.configs.find(item => item.downtown_id === config.downtown_id);
    const created: string[] = [];
    try {
      for (const channel of config.channels) {
        if (!channel.sealed_key.startsWith('pending:')) continue;
        const value = staged[Number(channel.sealed_key.slice(8))];
        if (!value) throw new Error('local_downtown_key_required');
        channel.sealed_key = await this.store.put(value);
        created.push(channel.sealed_key);
      }
      return await this.publish(config);
    } finally {
      const committed = this.configs.includes(config);
      await this.cleanup(committed ? previous?.channels.map(channel => channel.sealed_key) ?? [] : created);
    }
  }

  private async cleanup(references: string[]) {
    const retained = new Set(this.configs.flatMap(config => config.channels.map(channel => channel.sealed_key)));
    for (const reference of references) {
      if (retained.has(reference)) continue;
      try { await this.store.remove(reference); }
      catch { console.warn('Local Downtown credential cleanup failed'); }
    }
  }

  private async publish(config: StoredLocalDowntown) {
    const id = config.downtown_id;
    const next = config.revision === 1 ? [...this.configs, config] : this.configs.map(item => item.downtown_id === id ? config : item);
    if (this.desktop) {
      this.persist(next);
      try { await this.refresh_desktop(next, config.enabled ? config.channels.map(channel => channel.id) : []); }
      catch (error) { this.persist(this.configs); throw error; }
      this.configs = next;
      return local_view(config, false);
    }
    const runtime = this.runtime;
    if (!runtime || runtime.client.id !== id) throw Error('downtown_binding_conflict');
    const models = await local_models(config, this.store, this.ensure_network_ready, true);
    this.persist(next);
    try {
      await runtime.ai.renew({ models });
      this.town.rename(id, config.name);
    } catch (error) {
      this.persist(this.configs);
      throw error;
    }
    this.configs = next;
    // 模型已发布；刷新失败不能诱发重复写入。
    try { await this.town.models.list({ refresh: true }); }
    catch { console.warn('Local Downtown catalog refresh failed', id); }
    return local_view(config, false);
  }

  /** 永久移除已停用的登记及其密文，保留历史用量和会话引用。 */
  async remove(id: string, revision: number) {
    const config = this.configs.find(item => item.downtown_id === id);
    if (!this.desktop || this.invalid_storage || !config || config.enabled || config.revision !== revision) throw new Error("local_downtown_conflict");
    const next = this.configs.filter(item => item !== config);
    this.persist(next);
    this.configs = next;
    await this.cleanup(config.channels.map(channel => channel.sealed_key));
    return true;
  }

  /** City 释放执行租约后才可关闭数据库。 */
  async dispose(): Promise<void> {
    await this.desktop?.dispose();
    await this.runtime?.dispose();
    this.runtime = undefined;
  }
}
