/** 无隔离执行器时显式拒绝脚本，禁止回落到宿主中的直接求值。 */
export const can_execute = false;

/** 直接调用也必须失败。 */
export async function load_engine(): Promise<never> {
  throw new Error("host_unavailable: isolated script execution is unavailable");
}
