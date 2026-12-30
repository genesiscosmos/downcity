/**
 * Desktop 单 Downtown 升级的离线转换阶段。只消费旧代快照，不读取凭据、不连接 Town。
 * 同一组输入产生相同渠道身份。提交方须在所有仓储转换成功后整体发布，不能逐条回写。
 */
import { format_model_source, is_model_reference, parse_model_source, read_model_set, type JsonObject, type ModelConfig, type ModelReference } from '@downcity/type';
import { imported_town_model_id } from './ImportedTownModel.js';
import { z } from 'zod';
import { store_models } from '../repositories/AgentModels.js';
import type { TownConnection } from '../types/TownConnection.js';
import { read_local_config, type StoredLocalChannel } from './local_downtown_config.js';

/** 本地渠道保留原始凭据引用；宿主私有，不可用于渲染层投影。 */
export interface MigratedLocalChannel extends StoredLocalChannel {
  /** 原来源展示名称，不参与查找模型。 */
  name: string;
  /** 来源的启停状态下放至各条渠道。 */
  enabled: boolean;
}

/** Town 渠道只存账号仓储的稳定外键，不复制令牌或冻结当前账号。 */
export interface MigratedTownChannel {
  /** 使用独立命名空间，避免与本地 UUID 冲突。 */
  id: string;
  /** 远端模型通过 Town SDK 执行。 */
  protocol: 'town';
  /** 指向原连接，授权及移除状态由连接仓储维护。 */
  connection_id: string;
}

/** 根据旧来源和模型 ID 建立精确索引，不能按展示名或上游名称推断归属。 */
export function prepare_channel_migration(target: string, snapshot: unknown, connections: readonly TownConnection[]) {
  // 新库身份由升级事务预先分配，重试时复用，不能占用任何既有实例的数据库路径。
  z.templateLiteral(['local:', z.uuid()]).parse(target);
  const { configs, rejected } = read_local_config(snapshot);
  if (rejected.length) throw Error('channel_migration_invalid_sources');
  const channels: Array<MigratedLocalChannel | MigratedTownChannel> = [];
  const local = new Map<string, Map<string, string>>();
  const channel_ids = new Set<string>();
  const remote = new Set<string>();
  // 仅完整的执行引用可证明模型使用，登记记录和无绑定的最近项不算。
  const referenced = new Set<string>();
  const model_ids = new Set<string>();
  const extensions = new Set<string>();
  for (const config of configs) {
    if (config.downtown_id === target) throw Error('channel_migration_target_exists');
    const index = new Map<string, string>();
    local.set(config.downtown_id, index);
    for (const channel of config.channels) {
      if (channel_ids.has(channel.id)) throw Error('channel_migration_duplicate_channel');
      channel_ids.add(channel.id);
      for (const model of channel.models) {
        if (model_ids.has(model.id)) throw Error('channel_migration_ambiguous_model');
        model_ids.add(model.id);
        index.set(model.id, channel.id);
      }
      channels.push({ ...channel, name: config.name, enabled: config.enabled });
    }
  }
  for (const connection of connections) {
    const key = connection.downtown_id;
    if (!key || key === target || local.has(key) || remote.has(key) || extensions.has(key)) throw Error('channel_migration_duplicate_source');
    if (connection.source === 'extension') { extensions.add(key); continue; }
    if (connection.source !== 'remote') throw Error('channel_migration_invalid_connection');
    const id = `town:${key}`;
    remote.add(key);
    channels.push({ id, protocol: 'town', connection_id: key });
  }

  /** 只有本机登记的来源参与合并。扩展与直接客户端保持各自的 SDK 身份。 */
  function reference(value: unknown, binding?: string | null): ModelReference {
    if (!is_model_reference(value) || 'channel' in value) throw Error('channel_migration_invalid_reference');
    if ('client' in value) return { client: value.client, id: value.id };
    const { downtown, id } = value;
    if (extensions.has(downtown)) return { downtown, id };
    if (remote.has(downtown)) {
      // 当前登录账号并不能证明旧选择使用了该账号。
      if (!binding) throw Error('channel_migration_missing_account');
      referenced.add(downtown);
      return { downtown: target, id: imported_town_model_id(downtown, binding, id) };
    }
    if (!local.get(downtown)?.has(id)) throw Error('channel_migration_unknown_model');
    if (binding != null && binding !== downtown) throw Error('channel_migration_binding_mismatch');
    return { downtown: target, id };
  }

  /** 外层绑定属于本机 Downtown，远端账号约束由导入模型的身份及执行时校验共同保证。 */
  function selection(source: string, binding_id?: string | null) {
    if (source === '@agent') {
      if (binding_id != null) throw Error('channel_migration_invalid_inheritance');
      return { source, binding_id };
    }
    const next = reference(parse_model_source(source), binding_id);
    return { source: format_model_source(next),
      binding_id: 'downtown' in next && next.downtown === target ? target : binding_id };
  }

  function models(input: unknown) {
    const result = read_model_set(input);
    for (const item of Object.values(result)) {
      if (!item) continue;
      const next = selection(item.source, item.binding_id);
      item.source = next.source;
      if (next.binding_id) item.binding_id = next.binding_id;
    }
    return result;
  }

  /** 会话将绑定与 source 分开保存，其他用途的显式关闭和上下文设置均原样保留。 */
  function session<T extends {
    /** 会话显式选择或 @agent 继承。 */
    config: ModelConfig;
    /** 存在于配置外部的原始授权身份。 */
    binding_id: string | null;
    /** 会话非对话用途的覆盖项。 */
    models?: unknown;
  }>(value: T) {
    const next = selection(value.config.source, value.binding_id);
    const result = structuredClone(value);
    result.config.source = next.source;
    result.binding_id = next.binding_id ?? null;
    if (value.models !== undefined) result.models = models(value.models);
    return result;
  }

  function execution(input: JsonObject) {
    const result = store_models(input);
    if (result.models !== undefined) result.models = models(result.models) as JsonObject;
    return result;
  }

  function recent(input: unknown) {
    if (!Array.isArray(input)) throw Error('channel_migration_invalid_recent');
    // 最近使用记录没有保存账号。丢弃不能证明身份的远端快捷项，不影响可执行配置。
    return input.flatMap(item => is_model_reference(item) && 'downtown' in item && remote.has(item.downtown)
      ? [] : [reference(item)]);
  }

  return { downtown_id: target, channels, referenced, reference, session, models, execution, recent };
}
