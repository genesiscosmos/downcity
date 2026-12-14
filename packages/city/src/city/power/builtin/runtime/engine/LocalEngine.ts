/** 本机仅在获准执行脚本后加载隔离线程，不为普通聊天创建引擎。 */
export const can_execute = true;

/** 加载完成后由池检查取消，再创建独立引擎。 */
export async function load_engine() {
  const { WorkerEngine } = await import("./WorkerEngine.js");
  return () => new WorkerEngine();
}
