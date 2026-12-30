/** 受信本机客户端的账户投影。只返回显示字段；跨越异步请求时重新检查连接版本。 */
import { normalize_town_credits, normalize_usage_days, resource_failure_status } from './TownResourceProjection.js';
import type { TownAccountResources } from '../types/TownAccountResources.js';
import type { ResourceHost } from './types.js';
import type { LocalCityData } from '../types/LocalHost.js';
import { ResourceError } from './ResourceError.js';

export class TownAccountViews {
  constructor(
    private readonly town: NonNullable<ResourceHost['account_views']>['accounts'],
    private readonly repository: Pick<LocalCityData['town_connections'], 'get' | 'accounts'>,
  ) {}

  private active(id: string, revision?: number) {
    const connection = typeof id === 'string' && this.repository.get(id);
    if (!connection || connection.status !== 'active') throw new ResourceError('resource_not_found', 'Service connection unavailable', 3);
    if (revision !== undefined && revision !== connection.revision) throw new ResourceError('dependency_conflict', 'Service account changed; retry this request', 4);
    return connection;
  }

  /** 每个资源读取固定一个连接视图；切换账户后晚到数据不能显示给新身份。 */
  async resources(downtown_id: string, resource?: "credits" | "usage"): Promise<TownAccountResources> {
    if (resource !== undefined && resource !== "credits" && resource !== "usage") throw new Error("Unknown account resource");
    const connection = this.active(downtown_id);
    const user = this.town.get(downtown_id).user;
    const now = new Date();
    const from_date = new Date(now); from_date.setDate(now.getDate() - 364);
    const date_key = (date: Date) => date.toLocaleDateString("en-CA");
    const [credits, usage] = await Promise.allSettled([
      resource !== "usage" ? user.service("credits").get<Record<string, unknown>>("me") : Promise.resolve(undefined),
      resource !== "credits" ? user.service("usage").get<Record<string, unknown>>("me", { from: date_key(from_date), to: date_key(now), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }) : Promise.resolve(undefined),
    ]);
    this.active(downtown_id, connection.revision);
    const result: TownAccountResources = { usage_days: [], credits_unit: "Credits", from_date: date_key(from_date), to_date: date_key(now) };
    if (credits.status === "fulfilled" && credits.value) {
      try { result.credits = normalize_town_credits(credits.value); result.credits_status = "available"; }
      catch { result.credits_error = "Invalid account resource response"; result.credits_status = "error"; }
    } else if (credits.status === "rejected") { result.credits_error = "Credits temporarily unavailable"; result.credits_status = resource_failure_status(credits.reason); }
    if (usage.status === "fulfilled" && usage.value) {
      try {
        const rate_value = usage.value.credits_per_usd;
        const rate = typeof rate_value === "number" || typeof rate_value === "string" ? Number(rate_value) : NaN;
        if (Number.isFinite(rate) && rate > 0) result.credits_per_usd = rate;
        result.timezone = typeof usage.value.timezone === "string" ? usage.value.timezone : undefined;
        result.from_date = typeof usage.value.from === "string" ? usage.value.from : undefined;
        result.to_date = typeof usage.value.to === "string" ? usage.value.to : undefined;
        result.usage_days = normalize_usage_days(usage.value.days);
        result.usage_status = "available";
      } catch { result.usage_error = "Invalid account resource response"; result.usage_status = "error"; }
    } else if (usage.status === "rejected") { result.usage_error = "Usage temporarily unavailable"; result.usage_status = resource_failure_status(usage.reason); }
    return result;
  }

  /** 网络离线仍展示选中账户。只有明确的 401 使客户端显示登录失效。 */
  async current(id: string) {
    const { revision, url } = this.active(id);
    const view = this.town.get(id);
    try {
      const { user, profile } = await view.user.current();
      this.active(id, revision);
      return { authenticated: true, downtown_url: url, user_id: user.user_id,
        display_name: profile?.display_name, email: profile?.email, avatar_url: profile?.avatar_url };
    } catch (error) {
      this.active(id, revision);
      const account = this.repository.accounts(id).find(entry => entry.selected);
      const expired = error instanceof Object && 'status' in error && error.status === 401;
      return { authenticated: !!account && !expired, downtown_url: url, user_id: account?.user_id,
        display_name: account?.display_name, email: account?.email, avatar_url: account?.avatar_url,
        error: expired ? '登录已失效，请重新登录' : 'Service account temporarily unavailable' };
    }
  }

  /** 只公开可用的登录方式，不返回提供方的配置。 */
  async providers(id: string) {
    const { revision } = this.active(id);
    const entries = await this.town.login_providers(id);
    this.active(id, revision);
    return entries.filter(entry => entry.enabled && entry.login_enabled !== false).map(entry => ({
      provider_id: entry.id, label: entry.label || entry.id, type: entry.type, description: entry.description, login_enabled: true,
    }));
  }
}
