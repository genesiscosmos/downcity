/** 统一 root 的显式生命周期展示适配；status 无副作用，启停仍由用户命令触发。 */
import { spawn } from "node:child_process";
import { read_city_host_state } from "@downcity/city";
import { LocalHostClient, resolve_resource_root, RootLease, ResourceError } from "@downcity/city/local";

/**
 * 不改父进程全局环境，显式 --root 的启停交给绑定该 root 的 CLI 子进程。
 * child 沿用唯一生命周期实现，daemon 的后代继承同一数据根。
 */
export async function run_root_lifecycle(root: string | undefined, operation: () => Promise<void>): Promise<void> {
  if (root === undefined) { await operation(); return; }
  const root_path = resolve_resource_root(root);
  const argv = process.argv.slice(2);
  const filtered: string[] = [];
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === "--root") { index += 1; continue; }
    if (argv[index]?.startsWith("--root=")) continue;
    filtered.push(argv[index]!);
  }
  const child = spawn(process.execPath, [process.argv[1]!, ...filtered], { stdio: "inherit", env: { ...process.env, DC_PLATFORM_ROOT: root_path } });
  await new Promise<void>((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code, signal) => { process.exitCode = code ?? (signal === "SIGINT" ? 130 : 1); resolve(); });
  });
}

/**
 * 只读查询，复用资源客户端的身份握手。仅输出确认过的宿主事实，
 * 不透传管理通道描述，也不把读取异常或启动中的宿主误报为离线。
 */
export async function read_host_status(root_path: string, abort_signal: AbortSignal) {
  const client = await LocalHostClient.inspect({ root_path, abort_signal });
  if (!client) {
    const lease = RootLease.acquire_read(root_path);
    try {
      // 发现和取得只读租约之间可能有新宿主接管目录。
      if (await read_city_host_state(root_path)) {
        throw new ResourceError("host_unreachable", "City became active; retry status", 5, true);
      }
      return {
        data: { state: "offline" as const },
        meta: { root_path, host: null, source: "local", observed_at: new Date().toISOString() },
      };
    } finally { lease.release(); }
  }
  try {
    const { owner, instance_id, started_at, pid, rpc_host, rpc_port } = client.state;
    return {
      data: {
        state: "ready" as const, owner, instance_id, started_at, pid,
        rpc: rpc_host && rpc_port ? { host: rpc_host, port: rpc_port } : null,
        runtime: client.runtime, capabilities: client.capabilities,
      },
      meta: { root_path, host: { owner, instance_id }, source: "host", observed_at: new Date().toISOString() },
    };
  } finally { await client.close(); }
}
