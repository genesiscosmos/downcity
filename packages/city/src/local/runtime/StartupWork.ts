/** 本机 City 启动阶段计时与异常展开；工作恢复由本机 City 负责。 */
import { inspect } from "node:util";

/** 记录连续阶段各自的耗时；每个阶段只输出一条日志。 */
export function create_startup_timer(): (stage: string) => void {
  let started_at = performance.now();
  return (stage) => {
    const current_time = performance.now();
    console.info(`[startup] ${stage} settled in ${Math.round(current_time - started_at)}ms`);
    started_at = current_time;
  };
}

/** 展开 AggregateError 和 cause，同时保留非 Error 异常的可读字段。 */
export function startup_error_details(error: unknown, seen = new Set<unknown>()): string {
  if (seen.has(error)) return "[circular error]";
  seen.add(error);
  if (!(error instanceof Error)) return typeof error === "string" ? error : inspect(error, { depth: 8 });
  const details = [error.stack ?? `${error.name}: ${error.message}`];
  if (error instanceof AggregateError) {
    for (const nested_error of error.errors) details.push(startup_error_details(nested_error, seen));
  }
  if (error.cause !== undefined) details.push(`Caused by: ${startup_error_details(error.cause, seen)}`);
  return details.join("\n");
}
