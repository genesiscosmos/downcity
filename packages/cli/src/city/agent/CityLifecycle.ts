/** CLI 与 SDK 通过同一个本机管理通道核实正在运行的实例。 */
import { fileURLToPath } from "node:url";
import { build_city_run_args } from "@/city/process/daemon/CliArgs.js";
import { start_daemon_process } from "@/city/process/daemon/Manager.js";
import type { CityDaemonOptions } from "@/city/process/daemon/Types.js";
import { emitCliBlock } from "@/shared/CliReporter.js";
import { CliError } from "@/shared/CliError.js";
import { City } from "@downcity/city";

/** 启动 City；foreground=true 时由当前进程直接持有。 */
export async function city_on(options: CityDaemonOptions): Promise<void> {
  const city = new City();
  try {
    if (options.foreground) {
      const status = await city.status();
      if (status.state === 'offline') {
        const { run_city_foreground } = await import('./Run.js');
        return await run_city_foreground(options);
      }
    }
    const host = options.host?.trim() || '127.0.0.1';
    const http_port = options.http_port ?? 5314;
    const rpc_port = options.rpc_port ?? 15314;
    let launched_pid: number | undefined;
    // SDK 决定是否需要启动；CLI 仅为新进程提供现有网关参数。
    await city.start(async root_path => {
      if (options.foreground) throw new Error('City exited during startup');
      const result = await start_daemon_process({
        root_path, host, http_port, rpc_port, agent_ids: [],
        cli_path: fileURLToPath(new URL('../../index.js', import.meta.url)),
        args: build_city_run_args({ host, http_port, rpc_port }),
      });
      launched_pid = result.pid;
    });
    const status = await city.status();
    if (status.state !== 'ready' || !status.pid) throw new Error('City is not ready');
    const started = status.pid === launched_pid;
    emitCliBlock({
      tone: started ? 'success' : 'info', title: started ? 'City started' : 'City is already running',
      facts: [
        { label: 'PID', value: String(status.pid) },
        ...(started ? [
          { label: 'HTTP', value: `http://${host}:${http_port}` },
          { label: 'RPC', value: `rpc://127.0.0.1:${rpc_port}/<agent_id>` },
        ] : []),
      ],
    });
  } catch (error) {
    throw new CliError({
      title: "Failed to start City",
      note: error instanceof Error ? error.message : String(error),
    });
  } finally { await city.close(); }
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
    await city.stop(status.instance_id);
    emitCliBlock({ tone: "success", title: "City stopped" });
  } catch (error) {
    throw new CliError({ title: "Failed to stop City", note: error instanceof Error ? error.message : String(error) });
  } finally { await city.close(); }
}

/** 确认旧实例停止后再使用调用者指定的监听选项。 */
export async function city_restart(options: CityDaemonOptions): Promise<void> {
  const current = new City();
  try {
    const status = await current.status();
    if (status.state === 'starting') throw new Error('City is starting');
    if (status.state === 'ready') {
      if (!status.instance_id) throw new Error('Missing City identity');
      await current.stop(status.instance_id);
      if (status.owner === 'city') {
        const next = new City();
        try {
          await next.start();
          emitCliBlock({ tone: 'success', title: 'City restarted', facts: [{ label: 'PID', value: String((await next.status()).pid) }] });
        } finally { await next.close(); }
        return;
      }
    }
  } finally { await current.close(); }
  await city_on(options);
}
