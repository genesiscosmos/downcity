/** CLI 与 SDK 通过同一个本机管理通道核实正在运行的实例。 */
import { fileURLToPath } from "node:url";
import { build_city_run_args, daemon_endpoint } from "@/city/process/daemon/CliArgs.js";
import { start_daemon_process } from "@/city/process/daemon/Manager.js";
import type { CityDaemonOptions } from "@/city/process/daemon/Types.js";
import { emitCliBlock } from "@/shared/CliReporter.js";
import { CliError } from "@/shared/CliError.js";
import { local_endpoint, local_status, ensure_local_city, shutdown_local_city, ResourceError } from "@downcity/city/local";

/** 网关协调只返回已核验的实例状态；前台进程直接接管运行时。 */
export async function ensure_gateway(options: CityDaemonOptions) {
  const { host, http_port, rpc_port } = daemon_endpoint(options);
  const root = local_endpoint();
  if (options.foreground) {
    const status = await local_status(root);
    if (status.state === 'offline') {
      const { run_city_foreground } = await import('./Run.js');
      await run_city_foreground(options);
      return;
    }
  }
  let launched_pid: number | undefined;
  // SDK 决定是否需要启动；CLI 仅为新进程提供现有网关参数。
  await ensure_local_city(root, async root_path => {
    if (options.foreground) throw new Error('City exited during startup');
    const result = await start_daemon_process({
      root_path, host, http_port, rpc_port, agent_ids: [],
      cli_path: fileURLToPath(new URL('../process/daemon/Host.js', import.meta.url)),
      args: build_city_run_args({ host, http_port, rpc_port }),
    });
    launched_pid = result.pid;
  });
  const status = await local_status(root);
  if (status.state !== 'ready' || !status.pid) throw new Error('City is not ready');
  const started = status.pid === launched_pid;
  return { pid: status.pid, started, endpoint: started ? { host, http_port, rpc_port } : undefined };
}

/** SDK 按原实例身份停止，保留独立 City 宿主的启动方式。 */
export async function restart_gateway(options: CityDaemonOptions) {
  // 重启先核对目标配置，避免已停止旧实例才发现参数冲突。
  daemon_endpoint(options);
  const root = local_endpoint();
  const status = await local_status(root);
  if (status.state === 'stopping') throw new ResourceError('runtime_closing', 'City is stopping', 5, true);
  if (status.state === 'starting') throw new Error('City is starting');
  if (status.state === 'ready') {
    if (!status.instance_id) throw new Error('Missing City identity');
    await shutdown_local_city(root, status.instance_id);
    if (status.owner === 'city') {
      await ensure_local_city(root);
      const ready = await local_status(root);
      if (ready.state !== 'ready' || !ready.pid) throw Error('City is not ready');
      return { pid: ready.pid, started: true, endpoint: undefined };
    }
  }
  return ensure_gateway(options);
}

/** 内部引导界面的启动提示。 */
async function report_gateway(options: CityDaemonOptions, restart: boolean) {
  try {
    const result = await (restart ? restart_gateway(options) : ensure_gateway(options));
    if (!result) return;
    const { started } = result;
    emitCliBlock({
      tone: started ? 'success' : 'info', title: restart ? 'City restarted' : started ? 'City started' : 'City is already running',
      facts: [
        { label: 'PID', value: String(result.pid) },
        ...(started && result.endpoint ? [
          { label: 'HTTP', value: `http://${result.endpoint.host}:${result.endpoint.http_port}` },
          { label: 'RPC', value: `rpc://127.0.0.1:${result.endpoint.rpc_port}/<agent_id>` },
        ] : []),
      ],
    });
  } catch (error) {
    throw new CliError({
      title: "Failed to start City",
      note: error instanceof Error ? error.message : String(error),
    });
  }
}

export async function city_on(options: CityDaemonOptions): Promise<void> {
  await report_gateway(options, false);
}

/** 停止握手确认的实例。未开启停止权限的宿主会明确拒绝。 */
export async function city_off(): Promise<void> {
  const root = local_endpoint();
  try {
    const status = await local_status(root);
    if (status.state === "offline") {
      emitCliBlock({ tone: "info", title: "City is not running" });
      return;
    }
    if (status.state !== "ready") throw new Error("City is starting");
    await shutdown_local_city(root, status.instance_id ?? '');
    emitCliBlock({ tone: "success", title: "City stopped" });
  } catch (error) {
    throw new CliError({ title: "Failed to stop City", note: error instanceof Error ? error.message : String(error) });
  }
}

/** 确认旧实例停止后再使用调用者指定的监听选项。 */
export async function city_restart(options: CityDaemonOptions): Promise<void> {
  await report_gateway(options, true);
}
