/** CLI 与 SDK 通过同一个本机管理通道核实正在运行的实例。 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build_city_run_args } from "@/city/process/daemon/CliArgs.js";
import { start_daemon_process } from "@/city/process/daemon/Manager.js";
import type { CityDaemonOptions } from "@/city/process/daemon/Types.js";
import { emitCliBlock } from "@/shared/CliReporter.js";
import { CliError } from "@/shared/CliError.js";
import { City } from "@downcity/city";

/** 启动 City；foreground=true 时由当前进程直接持有。 */
export async function city_on(options: CityDaemonOptions): Promise<void> {
  const existing_host = await new City().status();
  if (existing_host.state === "ready") {
    emitCliBlock({ tone: "info", title: "City is already running", facts: [{ label: "PID", value: String(existing_host.pid) }] });
    return;
  }
  if (existing_host.state !== "offline") throw new CliError({ title: "City is starting" });
  if (options.foreground) {
    // 只有前台宿主进程需要装配 City、Block 和监听器。
    const { run_city_foreground } = await import("./Run.js");
    await run_city_foreground(options);
    return;
  }
  const host = String(options.host || "127.0.0.1").trim() || "127.0.0.1";
  const http_port = options.http_port ?? 5314;
  const rpc_port = options.rpc_port ?? 15314;
  // daemon meta 不作为资源索引；装配后的实时列表由宿主管理通道读取。
  const agent_ids: string[] = [];
  const args = build_city_run_args({ host, http_port, rpc_port });
  const current_file = fileURLToPath(import.meta.url);
  const cli_path = path.resolve(path.dirname(current_file), "../../index.js");
  try {
    const result = await start_daemon_process({
      cli_path,
      args,
      host,
      http_port,
      rpc_port,
      agent_ids,
    });
    emitCliBlock({
      tone: "success",
      title: "City started",
      facts: [
        { label: "PID", value: String(result.pid) },
        { label: "HTTP", value: `http://${host}:${http_port}` },
        { label: "RPC", value: `rpc://127.0.0.1:${rpc_port}/<agent_id>` },
      ],
    });
  } catch (error) {
    throw new CliError({
      title: "Failed to start City",
      note: error instanceof Error ? error.message : String(error),
    });
  }
}

/** 停止握手确认的实例。未开启停止权限的宿主会明确拒绝。 */
export async function city_off(): Promise<void> {
  const city = new City();
  try {
    const status = await city.status();
    if (status.state === "offline") {
      emitCliBlock({ tone: "info", title: "City is not running" });
      return;
    }
    if (status.state !== "ready") throw new Error("City is starting");
    await city.stop();
    emitCliBlock({ tone: "success", title: "City stopped" });
  } catch (error) {
    throw new CliError({ title: "Failed to stop City", note: error instanceof Error ? error.message : String(error) });
  } finally { await city.close(); }
}

/** 确认旧实例停止后再使用调用者指定的监听选项。 */
export async function city_restart(options: CityDaemonOptions): Promise<void> {
  await city_off();
  await city_on(options);
}
