/**
 * 每个手动配置就是一个 Downtown。写操作由 City 的 ResourceCoordinator 串行化；
 * 账户仓储只管理远端，Town 负责统一路由，主进程持有本地实例直到解除登记。
 */
import { local_credentials, type CredentialStore } from './LocalCredentials.js';
import type { Town } from "../../town/Town.js";
import type { LocalCityData } from "../types/LocalHost.js";
import { preview_import } from "./downtown_import.js";
import { open_local_key, local_view, prepare_local_config, read_local_config, type StoredLocalDowntown } from "./local_downtown_config.js";
import { local_models, open_local_runtime } from "./local_downtown_runtime.js";

const settings_key = "desktop.local_downtowns";
type LocalRuntime = Awaited<ReturnType<typeof open_local_runtime>>;

export class LocalDowntowns {
  private readonly runtimes = new Map<string, LocalRuntime>();
  private configs: StoredLocalDowntown[] = [];
  private invalid_storage = false;
  private rejected: unknown[] = [];

  constructor(
    private readonly town: Town,
    private readonly data: Pick<LocalCityData, "settings" | "root_path">,
    private readonly ensure_network_ready: () => Promise<void>,
    private readonly store: CredentialStore = local_credentials(data.root_path, 'downtown'),
  ) {}

  /** 逐项恢复。单项无法解密或打开数据库时仍保留其配置供修复。 */
  async restore(): Promise<void> {
    try {
      const snapshot = read_local_config(this.data.settings.get(settings_key) ?? []);
      this.configs = snapshot.configs;
      this.rejected = snapshot.rejected;
      this.invalid_storage = false;
    } catch {
      this.invalid_storage = true;
      console.warn("Local Downtown configuration could not be read");
      return;
    }
    for (const config of this.configs) {
      if (!config.enabled || this.runtimes.has(config.downtown_id)) continue;
      try {
        const models = await local_models(config, this.store, this.ensure_network_ready);
        const runtime = await open_local_runtime(this.data.root_path, config, models);
        try { this.register(config, runtime); }
        catch (error) { await runtime.dispose(); throw error; }
      } catch { console.warn("Local Downtown unavailable", config.downtown_id); }
    }
  }

  /** 重新读取网关时仅允许复用该 Downtown、同一目标的已保存渠道密钥。 */
  preview(input: unknown) {
    return preview_import(input, this.ensure_network_ready, async (id, address) => {
      const config = this.configs.find(item => item.downtown_id === id);
      const channel = config?.channels.find(item => item.origin?.kind === "magpie"
        && item.protocol === "completions" && item.base_url === address);
      return channel && open_local_key(this.store, channel);
    });
  }

  async list() {
    if (this.invalid_storage) throw new Error("local_downtown_invalid_config");
    const items = this.configs.map(config => local_view(config, config.enabled && !this.runtimes.has(config.downtown_id)));
    return { items, partial: this.rejected.length > 0 };
  }

  private persist(configs: StoredLocalDowntown[]): void {
    this.data.settings.set(settings_key, [...configs, ...this.rejected]);
  }

  private register(config: StoredLocalDowntown, runtime: LocalRuntime): void {
    const { downtown_id, name } = config;
    this.town.add(downtown_id, runtime.client, { name, auth_scope_id: downtown_id, durable: true });
    this.runtimes.set(downtown_id, runtime);
  }

  /** 准备工作不影响现有运行时；持久化失败不发布，SDK 拒绝变更时回写上一版。 */
  async save(input: unknown) {
    if (this.invalid_storage) throw new Error("local_downtown_invalid_config");
    // 全部输入校验通过后才创建凭据；发布失败仅回收本次新增的版本。
    const staged: string[] = [];
    const config = prepare_local_config(input, this.configs, value => `pending:${staged.push(value) - 1}`);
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
    const runtime = this.runtimes.get(id);
    const models = await local_models(config, this.store, this.ensure_network_ready);
    const candidate = config.enabled && !runtime ? await open_local_runtime(this.data.root_path, config, models) : undefined;
    const next = config.revision === 1 ? [...this.configs, config] : this.configs.map(item => item.downtown_id === id ? config : item);
    try {
      this.persist(next);
      try {
        if (candidate) this.register(config, candidate);
        else if (runtime && config.enabled) {
          await runtime.ai.renew({ models });
          this.town.rename(id, config.name);
        } else if (runtime) {
          await this.town.remove(id);
          this.runtimes.delete(id);
        }
      } catch (error) {
        this.persist(this.configs);
        throw error;
      }
      this.configs = next;
    } catch (error) {
      await candidate?.dispose();
      throw error;
    }
    if (runtime && config.enabled) {
      // renew 不会通知 Town；针对本地连接刷新整份目录，不等待远程来源。
      // 此时已提交。刷新失败时 Town 会让缓存过期，由目录界面显示可用状态。
      const model = config.channels[0]!.models[0]!;
      try { await this.town.models.resolve({ downtown: id, id: model.id }, { refresh: true }); }
      catch { console.warn("Local Downtown catalog refresh failed", id); }
    }
    if (!config.enabled && runtime) await runtime.dispose();
    return local_view(config, false);
  }

  /** 永久移除已停用的登记及其密文，保留历史用量和会话引用。 */
  async remove(id: string, revision: number) {
    const config = this.configs.find(item => item.downtown_id === id);
    if (this.invalid_storage || !config || config.enabled || config.revision !== revision) throw new Error("local_downtown_conflict");
    const next = this.configs.filter(item => item !== config);
    this.persist(next);
    this.configs = next;
    await this.cleanup(config.channels.map(channel => channel.sealed_key));
    return true;
  }

  /** City 解除 Town 租约后再释放所有本地数据库。 */
  async dispose(): Promise<void> {
    const results = await Promise.allSettled([...this.runtimes.values()].map(item => item.dispose()));
    this.runtimes.clear();
    const errors = results.flatMap(result => result.status === "rejected" ? [result.reason] : []);
    if (errors.length) throw new AggregateError(errors, "Failed to close local Downtown instances");
  }
}
