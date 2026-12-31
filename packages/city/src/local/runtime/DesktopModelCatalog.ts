/**
 * Desktop 本机部署的模型装配。导入来源只提供模型定义，不能读取发布后的目录。
 * 首次装配完成后交付唯一客户端；后续只更新同一个 AIService。
 */
import type { AIModelDefinition } from '@downcity/downtown';
import type { TownModelEntry } from '../../town/types/TownModels.js';
import type { MigratedLocalChannel, MigratedTownChannel } from './ChannelMigration.js';
import type { CredentialStore } from './LocalCredentials.js';
import type { ImportedModelRoute } from '../../town/types/TownModelCatalog.js';
import { imported_town_model_id, ImportedTownChannel, type TownUpstream } from './ImportedTownModel.js';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import type { TownModels } from '../../town/TownModels.js';
import { local_models, open_local_runtime } from './local_downtown_runtime.js';

/** 校验整个目录后才交给 AIService，缺失的上游不能由其他同名模型补位。 */
export async function desktop_model_catalog(
  channels: readonly (MigratedLocalChannel | MigratedTownChannel)[],
  store: CredentialStore,
  ensure_network_ready: () => Promise<void>,
  upstream: TownUpstream,
  entries: readonly TownModelEntry[],
  required: readonly string[] = [],
) {
  const models: AIModelDefinition[] = [];
  // 仅记录本次真正发布的模型归属，供 Desktop 定位配置。禁止按名称或上游 ID 反推。
  const routes = new Map<string, ImportedModelRoute>();
  const owners = new Map<string, string>();
  const unavailable: string[] = [];
  for (const channel of channels) {
    if (channel.protocol !== 'town') {
      if (!channel.enabled) continue;
      // 密钥锁定、地址无效只隔离该渠道。身份冲突仍在完整目录上检查。
      try {
        const definitions = await local_models({ channels: [channel], enabled: true }, store, ensure_network_ready, required.includes(channel.id));
        for (const model of definitions) owners.set(model.id, channel.id);
        models.push(...definitions);
      }
      catch { unavailable.push(channel.id); }
      continue;
    }
    const items = entries.filter(entry => entry.source_kind === 'downtown' && entry.source_id === channel.connection_id);
    const first = items[0];
    if (!first) { unavailable.push(channel.id); continue; }
    for (const item of items) {
      if (item.binding_id !== first.binding_id) throw Error('town_catalog_mixed_accounts');
      const model = new ImportedTownChannel(upstream, item).definition();
      const id = imported_town_model_id(item.source_id, item.id);
      const route = { id, execution_id: model.id, binding_id: item.binding_id };
      // 两种 ID 指向同一份快照。目录从执行 ID 投影，调用从稳定 ID 反查。
      routes.set(model.id, route);
      routes.set(id, route);
      owners.set(id, channel.id);
      models.push(model);
    }
  }
  if (new Set(models.map(model => model.id)).size !== models.length) throw Error('desktop_duplicate_model');
  return { models, unavailable, owners, routes };
}

/**
 * 单一部署的运行期。调用方持有独立的模型导入目录，本机 City 只借用一个 Downtown 客户端。
 * 配置编辑与登录完成事件共用串行刷新；关停先等目录操作结束，再由宿主释放底层连接。
 */
export class DesktopDowntown {
  private runtime?: Awaited<ReturnType<typeof open_local_runtime>>;
  private pending = Promise.resolve();
  private closed = false;
  private routes = new Map<string, ImportedModelRoute>();
  /** 只发布已经由本机 AIService 接受的授权快照。 */
  readonly model_routes = () => this.routes;
  constructor(
    private readonly root: string,
    private readonly downtown_id: string,
    private readonly invalidate: () => Promise<void>,
    private readonly upstream: TownUpstream & Pick<TownModels, 'list'>,
    private readonly store: CredentialStore,
    private readonly ensure_network_ready: () => Promise<void>,
  ) {
    z.templateLiteral(['local:', z.uuid()]).parse(downtown_id);
  }

  /** 只有完成首次目录装配后，宿主才可构造 City。 */
  get client() {
    if (!this.runtime || this.closed) throw Error('desktop_downtown_not_ready');
    return this.runtime.client;
  }

  refresh(channels: readonly (MigratedLocalChannel | MigratedTownChannel)[], required: readonly string[] = []) {
    if (this.closed) return Promise.reject(Error('desktop_downtown_closed'));
    const snapshot = structuredClone(channels);
    const operation = this.pending.then(async () => {
      if (this.closed) throw Error('desktop_downtown_closed');
      const remote = snapshot.some(channel => channel.protocol === 'town');
      const catalog = remote ? await this.upstream.list({ refresh: true }) : { items: [], sources: [] };
      const { models, unavailable, owners, routes } = await desktop_model_catalog(snapshot, this.store, this.ensure_network_ready, this.upstream, catalog.items, required);
      if (required.some(id => unavailable.includes(id))) throw Error('local_downtown_key_required');
      if (this.closed) throw Error('desktop_downtown_closed');
      if (!this.runtime) {
        const identity = { downtown_id: this.downtown_id, name: 'Desktop' };
        const runtime = await open_local_runtime(this.root, identity, models, true);
        try {
          if (this.closed) throw Error('desktop_downtown_closed');
          this.runtime = runtime;
          this.routes = routes;
        } catch (error) {
          await runtime.dispose();
          throw error;
        }
      } else {
        await this.runtime.ai.renew({ models });
        this.routes = routes;
        // 刷新空目录也必须使旧模型过期；不借助某个可能刚被删除的模型触发刷新。
        await this.invalidate();
      }
      const issues = catalog.sources.filter(item => item.status === 'unavailable').map(item => ({
        downtown_id: item.downtown_id, error_code: item.error_code ?? 'town_unavailable',
      }));
      return { unavailable, issues, deployment: { downtown_id: this.downtown_id, owners: Object.fromEntries(owners) } };
    });
    this.pending = operation.then(() => {}, () => {});
    return operation;
  }

  /** 从同一只读快照获取本机统计。窗口按宿主自然日计算，0 表示全部历史。 */
  usage(days = 0) {
    if (![0, 7, 30].includes(days)) throw Error('local_downtown_invalid_range');
    const filename = path.join(this.root, 'downtown', this.downtown_id.slice(6), 'runtime.db');
    const database = new DatabaseSync(filename, { readOnly: true });
    try {
      database.exec('BEGIN');
      const start = new Date();
      start.setHours(0, 0, 0, 0);
      start.setDate(start.getDate() - days + 1);
      const since = days ? start.toISOString() : '';
      const from = 'FROM service_ai_usage_records WHERE completed_at >= ?';
      const count = (value: unknown) => typeof value === 'number' ? value : null;
      const totals = database.prepare(`SELECT COUNT(*) AS records,
        SUM(uncached_input_tokens) AS uncached, SUM(cached_input_tokens) AS cached,
        SUM(output_tokens) AS output ${from}`).get(since)!;
      // SUM 忽略完全未上报的调用；全组未计量时保留 null，不能显示为零。
      const tokens = `CASE WHEN COALESCE(uncached_input_tokens,cached_input_tokens,output_tokens) IS NOT NULL
        THEN COALESCE(uncached_input_tokens,0)+COALESCE(cached_input_tokens,0)+COALESCE(output_tokens,0) END`;
      const day = days ? "date(completed_at,'localtime')" : "strftime('%Y-%m',completed_at,'localtime')";
      const trend = database.prepare(`SELECT ${day} AS period, SUM(${tokens}) AS tokens ${from}
        GROUP BY period ORDER BY period`).all(since).map(row => ({ period: String(row.period), tokens: count(row.tokens) }));
      const distribution = database.prepare(`SELECT channel_id, model_id, MAX(upstream_model) AS model,
        COUNT(*) AS calls, SUM(${tokens}) AS tokens ${from} GROUP BY channel_id, model_id
        ORDER BY tokens DESC, calls DESC, channel_id, model_id LIMIT 50`).all(since).map(row => ({
          channel: String(row.channel_id ?? ''), model: String(row.model ?? ''), calls: Number(row.calls), tokens: count(row.tokens),
        }));
      const recent = database.prepare(`SELECT completed_at, channel_id, upstream_model, outcome, ${tokens} AS tokens
        ${from} ORDER BY completed_at DESC, usage_id DESC LIMIT 30`).all(since).map(row => ({
          time: String(row.completed_at), channel: String(row.channel_id ?? ''), model: String(row.upstream_model ?? ''),
          outcome: String(row.outcome), tokens: count(row.tokens),
        }));
      return { records: Number(totals.records), uncached: count(totals.uncached), cached: count(totals.cached),
        output: count(totals.output), trend, distribution, recent };
    } finally { database.close(); }
  }

  /** 在 City 已释放所有借用后关闭，重复调用共用一次释放。 */
  dispose() {
    if (!this.closed) {
      this.closed = true;
      this.pending = this.pending.then(async () => { await this.runtime?.dispose(); });
    }
    return this.pending;
  }
}
