/**
 * City 宿主进程协调协议。
 *
 * 该模块协调独立进程、CLI 与 Desktop 的 City 宿主，不保存 Agent 配置，也不改变
 * Agent 的生命周期模型。宿主启动前读取状态，确认后可以请求已有宿主退出。
 */

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createConnection } from "node:net";
import { randomUUID } from "node:crypto";

/** City 宿主类型。 */
export type CityHostOwner = "city" | "cli" | "desktop";

/** City 宿主状态文件内容。 */
export interface CityHostState {
  /** 当前宿主类型。 */
  owner: CityHostOwner;
  /** 操作系统进程 ID。 */
  pid: number;
  /** 本次宿主实例的唯一 ID。 */
  instance_id: string;
  /** 宿主启动时间。 */
  started_at: string;
  /** 可选 HTTP 地址。 */
  http_host?: string;
  /** 可选 HTTP 端口。 */
  http_port?: number;
  /** 可选 RPC 地址。 */
  rpc_host?: string;
  /** 可选 RPC 端口。 */
  rpc_port?: number;
  /** 本机管理协议版本；资源客户端必须验证。 */
  management_version?: number;
  /** root 规范路径的身份摘要。 */
  root_identity?: string;
  /** 受当前用户权限保护的本机管理地址。 */
  management_endpoint?: string;
  /** 宿主当前生命周期阶段。 */
  state?: "starting" | "ready" | "stopping" | "failed";
  /** 当前宿主实际装配的方法列表。 */
  available_methods?: string[];
  /** 旧客户端使用的管理用例能力列表。 */
  capabilities?: string[];
}

/** 当前宿主状态文件路径。 */
export function get_city_host_state_path(root_path_input?: string): string {
  const root_path = String(root_path_input || process.env.DC_PLATFORM_ROOT || "").trim()
    || path.join(os.homedir(), ".downcity");
  return path.join(path.resolve(root_path), "runtimes", "city", "host.json");
}

/** 生成本次宿主实例 ID。 */
export function create_city_host_instance_id(): string {
  return randomUUID();
}

/** 只读探测宿主登记；损坏内容和权限错误不伪装成离线，也不清理文件。 */
export async function read_city_host_state(root_path_input?: string): Promise<CityHostState | null> {
  const file_path = get_city_host_state_path(root_path_input);
  try {
    const file_handle = await fs.open(file_path, "r");
    let content: string;
    try {
      content = await file_handle.readFile("utf8");
    } finally {
      await file_handle.close();
    }
    const value = JSON.parse(content) as Partial<CityHostState>;
    if (!value || (value.owner !== "city" && value.owner !== "cli" && value.owner !== "desktop") || !Number.isInteger(value.pid) || Number(value.pid) <= 0 || !String(value.instance_id || "").trim() || !String(value.started_at || "").trim()) {
      throw Object.assign(new Error(`Invalid City host descriptor: ${file_path}`), { code: "host_identity_mismatch" });
    }
    if (!is_process_alive(Number(value.pid))) return null;
    return {
      owner: value.owner,
      pid: Number(value.pid),
      instance_id: String(value.instance_id),
      started_at: String(value.started_at),
      ...(typeof value.http_host === "string" ? { http_host: value.http_host } : {}),
      ...(valid_port(value.http_port) ? { http_port: Number(value.http_port) } : {}),
      ...(typeof value.rpc_host === "string" ? { rpc_host: value.rpc_host } : {}),
      ...(valid_port(value.rpc_port) ? { rpc_port: Number(value.rpc_port) } : {}),
      ...(typeof value.management_version === "number" ? { management_version: value.management_version } : {}),
      ...(typeof value.root_identity === "string" ? { root_identity: value.root_identity } : {}),
      ...(typeof value.management_endpoint === "string" ? { management_endpoint: value.management_endpoint } : {}),
      ...(value.state ? { state: value.state } : {}),
      ...(Array.isArray(value.available_methods) ? { available_methods: value.available_methods.filter((entry): entry is string => typeof entry === "string") } : {}),
      ...(Array.isArray(value.capabilities) ? { capabilities: value.capabilities.filter((entry): entry is string => typeof entry === "string") } : {}),
    };
  } catch (error) {
    if (has_error_code(error, "ENOENT")) return null;
    if (error instanceof SyntaxError) throw Object.assign(new Error(`Invalid City host JSON: ${file_path}`), { code: "host_identity_mismatch" });
    throw error;
  }
}

/** 登记当前 City 宿主。 */
export async function register_city_host(state: CityHostState, root_path_input?: string): Promise<void> {
  const file_path = get_city_host_state_path(root_path_input);
  await fs.mkdir(path.dirname(file_path), { recursive: true });
  if (await claim_city_host_state(file_path, state)) return;

  const current = await read_city_host_state(root_path_input);
  if (current) {
    throw new Error(
      `City is already owned by ${current.owner} (pid: ${current.pid})`,
    );
  }
  // 登记是显式写操作，可清理已退出实例的描述；纯查询从不清理。
  const stale_stat = await fs.stat(file_path).catch((error: unknown) => {
    if (has_error_code(error, "ENOENT")) return null;
    throw error;
  });
  if (stale_stat && !await read_city_host_state(root_path_input)) {
    await remove_city_host_state_if_same(file_path, stale_stat);
  }
  if (!await claim_city_host_state(file_path, state)) {
    const owner = await read_city_host_state(root_path_input);
    throw new Error(owner
      ? `City is already owned by ${owner.owner} (pid: ${owner.pid})`
      : "City host ownership could not be acquired");
  }
}

/** 仅由持有根写租约的宿主调用。原子替换登记，避免读者看到半份 JSON。 */
export async function mark_city_host_stopping(instance_id: string, root_path: string): Promise<void> {
  const file = get_city_host_state_path(root_path);
  const current = await read_city_host_state(root_path);
  if (current?.instance_id !== instance_id || current.pid !== process.pid) return;
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(temporary, JSON.stringify({ ...current, state: 'stopping' }), { flag: 'wx', mode: 0o600 });
    await fs.rename(temporary, file);
  } finally { await fs.rm(temporary, { force: true }); }
}

/** 只删除仍属于当前实例的宿主状态。 */
export async function unregister_city_host(instance_id: string, root_path_input?: string): Promise<void> {
  const file_path = get_city_host_state_path(root_path_input);
  try {
    const file_handle = await fs.open(file_path, "r");
    let current: Partial<CityHostState>;
    let file_identity: { dev: number; ino: number };
    try {
      const [content, stat] = await Promise.all([
        file_handle.readFile("utf8"),
        file_handle.stat(),
      ]);
      current = JSON.parse(content) as Partial<CityHostState>;
      file_identity = { dev: stat.dev, ino: stat.ino };
    } finally {
      await file_handle.close();
    }
    if (String(current.instance_id || "") !== String(instance_id || "")) return;
    await remove_city_host_state_if_same(file_path, file_identity);
  } catch {
    return;
  }
}

/** 请求已有宿主退出并等待进程释放资源。 */
export async function request_city_host_shutdown(
  state: CityHostState,
  timeout_ms = 10_000,
): Promise<void> {
  if (state.rpc_host && state.rpc_port) {
    const accepted = await request_rpc_shutdown(state);
    if (!accepted && is_process_alive(state.pid)) process.kill(state.pid, "SIGTERM");
  } else if (is_process_alive(state.pid)) {
    process.kill(state.pid, "SIGTERM");
  }
  await wait_for_city_host_exit(state, timeout_ms);
}

/** 等待指定宿主进程退出；超时不会强制杀死进程。 */
export async function wait_for_city_host_exit(
  state: CityHostState,
  timeout_ms = 10_000,
): Promise<void> {
  const started_at = Date.now();
  while (is_process_alive(state.pid)) {
    if (Date.now() - started_at >= timeout_ms) {
      throw new Error(
        `Timed out waiting for ${state.owner} City to stop (pid: ${state.pid})`,
      );
    }
    await sleep(100);
  }
  await unregister_city_host(state.instance_id);
}

/** 检查进程是否存活。 */
export function is_process_alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function request_rpc_shutdown(state: CityHostState): Promise<boolean> {
  const rpc_host = state.rpc_host;
  const rpc_port = state.rpc_port;
  if (!rpc_host || !rpc_port) return false;
  return await new Promise((resolve) => {
    const socket = createConnection({ host: rpc_host, port: rpc_port });
    let buffered = "";
    let settled = false;
    const finish = (accepted: boolean): void => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(accepted);
    };
    socket.setTimeout(1_500);
    socket.once("connect", () => socket.write(`${JSON.stringify({
      id: `city-shutdown-${randomUUID()}`,
      method: "internal.city.shutdown",
    })}\n`));
    socket.on("data", (chunk) => {
      buffered += chunk.toString("utf8");
      const newline_index = buffered.indexOf("\n");
      if (newline_index < 0) return;
      try {
        const frame = JSON.parse(buffered.slice(0, newline_index)) as { success?: unknown };
        finish(frame.success === true);
      } catch {
        finish(false);
      }
    });
    socket.once("timeout", () => finish(false));
    socket.once("error", () => finish(false));
    socket.once("close", () => finish(false));
  });
}

function valid_port(value: unknown): boolean {
  return Number.isInteger(value) && Number(value) > 0 && Number(value) <= 65_535;
}

function has_error_code(error: unknown, code: string): boolean {
  return error instanceof Error && "code" in error && error.code === code;
}

async function claim_city_host_state(
  file_path: string,
  state: CityHostState,
): Promise<boolean> {
  const temporary_path = `${file_path}.${state.instance_id}.tmp`;
  await fs.writeFile(temporary_path, `${JSON.stringify(state, null, 2)}\n`, "utf8");
  try {
    await fs.link(temporary_path, file_path);
    return true;
  } catch (error) {
    if (has_error_code(error, "EEXIST")) return false;
    throw error;
  } finally {
    await fs.rm(temporary_path, { force: true });
  }
}

async function remove_city_host_state_if_same(
  file_path: string,
  file_identity: { dev: number; ino: number },
): Promise<void> {
  try {
    const current = await fs.stat(file_path);
    if (current.dev !== file_identity.dev || current.ino !== file_identity.ino) return;
    await fs.rm(file_path, { force: true });
  } catch {
    return;
  }
}

async function sleep(timeout_ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, timeout_ms));
}
