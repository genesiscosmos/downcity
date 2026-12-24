/** 订阅共享执行入口。事件来源负责持久化和幂等，执行目标只由宿主绑定。 */
import type { DecisionModel } from "@downcity/type";

/** 在创建或复用目标前后检查当前授权，纯程序可返回无会话目标。 */
export async function run_subscription<E, T, R>(event: E, binding: {
  /** 检查来源版本、成员资格及停止状态。 */
  current(): boolean;
  /** 创建、恢复或复用目标；禁止从事件中取会话地址。 */
  target(): Promise<T>;
  /** 在有效绑定中执行事件，结果由事件来源持久化。 */
  execute(event: E, target: T): Promise<R>;
}): Promise<R> {
  if (!binding.current()) throw new Error("subscription_revoked");
  const target = await binding.target();
  if (!binding.current()) throw new Error("subscription_revoked");
  return binding.execute(event, target);
}

/** 无可用模型、超时或返回不符合协议时不自动执行。 */
export async function decide_subscription(model: DecisionModel | undefined, instructions: string, data: unknown, signal: AbortSignal): Promise<boolean> {
  if (!model || signal.aborted) return false;
  const id = JSON.stringify(["subscription", "accept"]);
  let cancel!: () => void;
  const cancelled = new Promise<false>(resolve => { cancel = () => resolve(false); });
  signal.addEventListener("abort", cancel, { once: true });
  try {
    const result = await Promise.race([cancelled, model.decision({
      state: { type: "text", text: JSON.stringify(data) },
      questions: [{ type: "boolean", id, instructions }],
    }, signal)]);
    if (!result || signal.aborted || result.answers.length !== 1) return false;
    const answer = result.answers[0];
    return answer?.question_id === id && answer.value === true;
  } catch { return false; }
  finally { signal.removeEventListener("abort", cancel); }
}

/** 并发受限，按注册顺序返回结果。 */
export async function map_subscriptions<T, R>(items: readonly T[], execute: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  let cursor = 0;
  async function worker() {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await execute(items[index]!, index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(5, items.length) }, worker));
  return results;
}
