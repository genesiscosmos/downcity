/** 宿主私有系统凭据端口。按根和用途隔离，不挂到管理 RPC。 */
import { createHash, randomUUID } from 'node:crypto';

export interface CredentialStore {
  /** 新建版本，只返回不含秘密的引用。 */ put(value: string): Promise<string>;
  /** 仅查询当前用途的凭据。 */ get(reference: string): Promise<string>;
  /** 清除已撤销或未提交的版本。 */ remove(reference: string): Promise<void>;
}

import type { CityBlockHost } from '../../index.js';

/** 统一选择系统后端，Linux 不使用仅在当前会话中有效的内核存储。 */
function credential_scope(root_path: string, purpose: string) {
  const scope = createHash('sha256').update(JSON.stringify([root_path, purpose])).digest('hex');
  return async (reference: string) => {
    const { AsyncEntry } = await import('@napi-rs/keyring');
    return new AsyncEntry(`downcity.${scope}`, reference, { linux: { store: 'secret-service' } });
  };
}

/** 直接注册由本地产品持有稳定的 Block 槽位；安装实例另按 UUID 隔离。 */
export function local_block_secrets(root_path: string): NonNullable<CityBlockHost['secrets']> {
  return ({ installation, block_id }) => {
    const entry = credential_scope(root_path, JSON.stringify(['block', block_id, installation ?? 'shared']));
    async function access<T>(key: string, signal: AbortSignal,
      operation: (item: Awaited<ReturnType<typeof entry>>) => Promise<T>): Promise<T> {
      signal.throwIfAborted();
      try {
        const item = await entry(createHash('sha256').update(key).digest('hex'));
        signal.throwIfAborted();
        return await operation(item);
      } catch {
        signal.throwIfAborted();
        throw new Error('block_encryption_unavailable');
      }
    }
    return {
      get: (key, signal) => access(key, signal, async item => (await item.getPassword(signal)) ?? undefined),
      set: (key, value, signal) => access(key, signal, item => item.setPassword(value, signal)),
      delete: (key, signal) => access(key, signal, item => item.deleteCredential(signal)),
    };
  };
}

/** Downtown 使用随机版本引用，配置提交前不替换已生效的密钥。 */
export function local_credentials(root_path: string, purpose: 'downtown'): CredentialStore {
  const entry = credential_scope(root_path, purpose);
  const valid = (reference: string) => /^keyring:v1:[a-f0-9-]{36}$/u.test(reference);
  return {
    async put(value) {
      const reference = `keyring:v1:${randomUUID()}`;
      try {
        await (await entry(reference)).setPassword(value);
        return reference;
      } catch { throw new Error('local_downtown_key_store_unavailable'); }
    },
    async get(reference) {
      if (!valid(reference)) throw new Error('local_downtown_key_required');
      let value: string | null;
      try { value = await (await entry(reference)).getPassword(); }
      catch { throw new Error('local_downtown_key_store_unavailable'); }
      if (!value) throw new Error('local_downtown_key_required');
      return value;
    },
    async remove(reference) {
      if (!valid(reference)) return;
      try { await (await entry(reference)).deleteCredential(); }
      catch { throw new Error('local_downtown_key_store_unavailable'); }
    },
  };
}
