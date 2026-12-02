/** Memory 对外 Provider 的生命周期边界；读取也可能激活 scope，必须与直接事务写同样受保护。 */
import type { MemoryProvider } from "../types/MemoryProtocol.js";
import type { MemoryAgentLifecycle } from "../storage/MemoryAgentLifecycle.js";

/** 显式投影最小 Provider 协议，避免调用者取得未受保护的 transactions 句柄。 */
export function protect_memory_provider(provider: MemoryProvider, lifecycle: MemoryAgentLifecycle): MemoryProvider {
  const transactions = provider.transactions;
  return {
    name: provider.name,
    capabilities: provider.capabilities,
    initialize: () => provider.initialize(),
    inspect: () => provider.inspect(),
    dispose: () => provider.dispose(),
    status: (access) => lifecycle.with_access(access, () => provider.status(access)),
    assert_ready: (access) => lifecycle.with_access(access, () => provider.assert_ready(access)),
    recall: (input) => lifecycle.with_access(input.access, () => provider.recall(input)),
    read: (input) => lifecycle.with_access(input.access, () => provider.read(input)),
    list: (input) => lifecycle.with_access(input.access, () => provider.list(input)),
    ...(transactions ? { transactions: {
      commit: (input) => lifecycle.with_access(input.access, () => transactions.commit(input)),
      read_history: (input) => lifecycle.with_access(input.access, () => transactions.read_history(input)),
      read_version: (input) => lifecycle.with_access(input.access, () => transactions.read_version(input)),
      read_commit_receipt: (input) => lifecycle.with_access(input.access, () => transactions.read_commit_receipt(input)),
    } satisfies NonNullable<MemoryProvider["transactions"]> } : {}),
  };
}
