/** SDK 业务契约独立于管理帧版本；只在不兼容变化时提升对应版本。 */
import { z } from 'zod';
import { ResourceError } from '../../local/resources/ResourceError.js';
import { version, build_id } from './Build.js';

/** 公开连接只传兼容信息，不发布本机构建、进程和管理能力。 */
export const contracts = Object.freeze({ protocol: 2, session: 1, interaction: 2 });
export const runtime_identity = Object.freeze({ version, build_id, ...contracts });
const revision = z.number().int().positive();
const contract_schema = z.object({ protocol: revision, session: revision, interaction: revision });
const host_schema = contract_schema.extend({ version: z.string().regex(/^[a-zA-Z0-9.+-]{1,80}$/), build_id: z.string().regex(/^(source|[0-9a-f]{64})$/) });

/** 只比较业务契约。增量能力通过目录发现，构建差异只作提示。 */
export function compatible(input: unknown): boolean {
  const parsed = contract_schema.safeParse(input);
  return parsed.success && (Object.keys(contracts) as (keyof typeof contracts)[]).every(key => parsed.data[key] === contracts[key]);
}

/** 只从通过身份核验的握手响应读取宿主信息；旧宿主仍可诊断或显式停止。 */
export function inspect_runtime(input: unknown) {
  const runtime = host_schema.safeParse(input).data;
  return Object.freeze({
    ...runtime,
    compatible: compatible(runtime),
    build_differs: runtime && build_id !== 'source' && runtime.build_id !== 'source' ? runtime.build_id !== build_id : undefined,
  });
}

export function incompatible_runtime(remote = false) {
  return new ResourceError('protocol_incompatible', remote
    ? 'Remote City RPC contract incompatible or missing. Check the proxy and update City or the SDK.'
    : 'City RPC contract incompatible or missing. Check city status, then update the SDK or restart City after running tasks finish.',
    5, false, { required: contracts, outcome: 'not_accepted' });
}
