/** 会话上下文策略。只有普通推理使用此限制，模型声明的物理容量保持不变。 */

/** 正整数为 token 上限，auto 显式使用完整模型容量并停止继承。 */
export type ContextWindowPolicy = number | "auto";

/** 各层仅保存本层的选择，缺省时动态继承。 */
export interface ContextWindows {
  /** 当前 City 的默认策略。 */
  city?: ContextWindowPolicy;
  /** 当前 Agent 对 City 的覆盖。 */
  agent?: ContextWindowPolicy;
  /** 当前 Session 对 Agent 的覆盖。 */
  session?: ContextWindowPolicy;
}

/** 更新单一作用域，null 删除本层配置。 */
export interface ContextWindowUpdate {
  /** 正整数或 auto，清除后重新跟随上级。 */
  context_window: ContextWindowPolicy | null;
}

/** 在配置写入及恢复边界验证，拒绝字符串数字和非安全整数。 */
export function read_context_window(value: unknown): ContextWindowPolicy | undefined {
  if (value === undefined || value === "auto") return value;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) throw new Error("session_context_window_invalid");
  return value;
}

/** 先选最近的显式配置，再把 auto 解析为无额外限制。来源用于界面解释。 */
export function resolve_context_window({ city, agent, session }: ContextWindows) {
  const source = session !== undefined ? "session" : agent !== undefined ? "agent" : city !== undefined ? "city" : "model";
  const policy = session ?? agent ?? city ?? "auto";
  return { source, limit: policy === "auto" ? undefined : policy } as const;
}

/** 模型延迟加载完成后再应用物理上限，容量未知时仍遵守显式限制。 */
export function effective_context_window(capacity?: number, limit?: number): number | undefined {
  return capacity === undefined || limit === undefined ? capacity ?? limit : Math.min(capacity, limit);
}
