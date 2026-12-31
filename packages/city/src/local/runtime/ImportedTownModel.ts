/**
 * Desktop 本地 Downtown 的远端模型适配器。配置引用只依赖连接和模型，内部执行 ID 额外限定账号。
 * 目录和迁移共用同一映射；不解析模型 ID，也不复制账号凭据。渠道仅负责调用适配。
 */
import { createHash } from 'node:crypto';
import { AIChannel, type AIChannelActionInput, type AIChannelModel } from '@downcity/downtown';
import type { TownModels } from '../../town/TownModels.js';
import type { TownModelEntry } from '../../town/types/TownModels.js';

/** 不带账号时生成稳定引用，带账号时保留原执行 ID，防止刷新期间旧请求切换授权。 */
export function imported_town_model_id(connection: string, model: string, scope?: string): string {
  const identity = scope === undefined ? [connection, model] : [connection, scope, model];
  if (!identity.every(item => typeof item === 'string' && item && item.trim() === item)) throw Error('invalid_town_model_identity');
  return `town-${createHash('sha256').update(JSON.stringify(identity)).digest('hex')}`;
}

/** 只暴露执行接口；任务来源、租约、授权检查仍由原来源管理。 */
export type TownUpstream = Pick<TownModels, 'client' | 'decision' | 'image_create' | 'image_result' | 'tts' | 'asr'>;

/** 每个目录项只挂载真实支持的方法；同一连接共用渠道 ID。 */
export class ImportedTownChannel extends AIChannel {
  constructor(upstream: TownUpstream, private readonly entry: TownModelEntry) {
    super({ id: `town:${entry.source_id}` });
    if (!('downtown' in entry.model) || entry.model.downtown !== entry.source_id || entry.model.id !== entry.id) {
      throw Error('invalid_town_entry');
    }
    const model = { downtown: entry.source_id, id: entry.id };
    const binding_id = entry.binding_id;
    const local_id = imported_town_model_id(model.downtown, model.id, binding_id);
    function verify(actual: AIChannelModel) {
      if (actual.id !== local_id || actual.upstream_model !== model.id) throw Error('town_model_identity_mismatch');
    }
    function request(action: AIChannelActionInput) {
      verify(action.model);
      // 转发业务字段，剥离本地模型、客户端任务号，授权身份只来自导入时的快照。
      const { model: _model, model_id: _id, client_job_id: _job, ...input } = action.input;
      return { model, binding_id, input, signal: action.abort_signal };
    }
    for (const kind of new Set(entry.modalities)) {
      switch (kind) {
        case 'stream':
          this.stream = async action => {
            verify(action.model);
            const client = upstream.client(model, { binding_id });
            return { stream: await client.stream(action.call, action.abort_signal) };
          };
          break;
        case 'decision':
          this.decision = async action => ({ output: await upstream.decision(request(action)) });
          break;
        case 'tts':
          this.tts = async action => ({ output: Response.json(await upstream.tts(request(action))) });
          break;
        case 'asr':
          this.asr = async action => ({ output: Response.json(await upstream.asr(request(action))) });
          break;
        case 'image':
          this.image_create = action => upstream.image_create(request(action));
          this.image_fetch = async action => {
            verify(action.model);
            const job_id = action.image_job?.record.job_id;
            if (!job_id) throw Error('town_image_job_id_missing');
            return upstream.image_result({ job_id, signal: action.abort_signal });
          };
          break;
        default: throw Error('town_channel_unsupported_modality');
      }
    }
  }

  /** 远端执行并计费，本地仅登记目录，不装配第二套扣费规则。 */
  definition() {
    const { source_id, binding_id, id, name, context_window, description, reasoning } = this.entry;
    return this.model({ id: imported_town_model_id(source_id, id, binding_id), upstream_model: id,
      name, context_window, description, reasoning });
  }
}
