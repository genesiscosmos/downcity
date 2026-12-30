/**
 * 只对 City 已绑定的 Downtown 提供服务目录和调用。每次读取当前账号的受控视图，
 * 不遍历模型导入目录。调用中的 ID 用于核验归属，不选择服务目标。
 */
import type { ServiceCatalogDetail, FetchResponseLike } from '@downcity/downtown';
import type { TownConnections } from '../../town/TownConnections.js';
import { TownError, lease_response } from '../../town/ExecutionLease.js';
import type { TownServiceEntry, TownServiceList, TownServiceCallInput } from '../../town/types/TownResources.js';

export class DowntownServices {
  private readonly id: string;

  readonly #source: TownConnections;

  constructor(source: TownConnections) {
    this.#source = source;
    if (!source.target_id) throw new TownError('downtown_binding_required');
    this.id = source.target_id;
    source.require(this.id);
  }

  private require_target(id: string) {
    if (id !== this.id) throw new TownError('town_connection_not_found');
    return this.#source.require(this.id);
  }

  /** 保留目录协议的状态数组，每次只报告唯一目标的状态。 */
  async list(options: { /** 取消本次目录读取。 */ signal?: AbortSignal } = {}): Promise<TownServiceList> {
    options.signal?.throwIfAborted();
    const state = this.#source.require(this.id);
    const release = this.#source.acquire(state);
    try {
      const items = await state.user.list_services();
      options.signal?.throwIfAborted();
      this.#source.assert_current(state);
      return {
        items: items.map(item => ({ ...item, downtown_id: this.id, source_name: state.source.name, binding_id: state.source.auth_scope_id })),
        sources: [{ ...state.source, status: 'available' }],
      };
    } catch (error) {
      options.signal?.throwIfAborted();
      return { items: [], sources: [{ ...state.source, status: 'unavailable', error_code: service_error_code(error) }] };
    } finally { release(); }
  }

  /** 读取目标连接 Service 详情。 */
  async describe(downtown_id: string, service_id: string, signal?: AbortSignal): Promise<TownServiceEntry & { detail: ServiceCatalogDetail }> {
    const state = this.require_target(downtown_id);
    const release = this.#source.acquire(state);
    try {
      const detail = await state.user.describe_service(service_id);
      this.#source.assert_current(state);
      return { ...detail, downtown_id, source_name: state.source.name, binding_id: state.source.auth_scope_id, detail };
    } finally { release(); }
  }

  /** 调用指定来源的原始 Action；保留 JSON/raw/stream 响应。 */
  async call(input: TownServiceCallInput): Promise<FetchResponseLike> {
    const state = this.require_target(input.downtown_id);
    if (input.binding_id !== undefined && input.binding_id !== state.source.auth_scope_id) throw new TownError("town_service_identity_confirmation_required");
    const release = this.#source.acquire(state);
    try {
      const response = await state.user.service(input.service_id).request(input.action_id, input.request);
      this.#source.assert_current(state);
      // 原始用户请求没有连接门禁，租约须随 raw/stream 正文消费完成后释放。
      return lease_response(response, release, input.request?.signal);
    } catch (error) { release(); throw error; }
  }
}

function service_error_code(error: unknown): string {
  const status = error && typeof error === "object" && "status" in error ? error.status : undefined;
  if (status === 401 || status === 403) return "town_authorization_required";
  return "town_source_unavailable";
}
