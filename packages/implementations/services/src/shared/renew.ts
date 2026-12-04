/** 服务更新的严格对象边界；只校验声明字段，不复制 Reader、函数或基础资源。 */
export function assert_renew_fields(input: unknown, allowed: readonly string[]): void {
  if (!input || typeof input !== "object" || Array.isArray(input)
    || Object.keys(input).some((key) => !allowed.includes(key))) {
    throw new TypeError(`renew accepts only: ${allowed.join(", ")}`);
  }
}
