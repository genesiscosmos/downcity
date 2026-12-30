/** CLI 目标目录。只保存别名和连接指纹；连接码由每次调用提供，永不写盘。 */
import { createHash, randomUUID } from 'node:crypto';
import { closeSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { resolve_resource_root } from '@downcity/city/local';
import { CityClient, type CityAPI } from '@downcity/client';
import { decode_city_connection } from '@downcity/city/browser';
import { with_running_city } from './ResourceClient.js';
import prompts from '../tui/Prompts.js';

export interface CityTargets {
  /** 当前选中的别名，local 永远只代表本机。 */
  current: string;
  /** 规范化连接信息指纹，用于在联网之前识别误贴的连接码。 */
  targets: Record<string, string>;
}

export function valid_target(name: string): boolean {
  return typeof name === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,62}$/.test(name) && name.toLowerCase() !== 'local';
}

/** 只有首次使用才默认本机。损坏的选择或读取失败必须阻断命令。 */
export function read_targets(): CityTargets {
  const file = join(resolve_resource_root(), 'cli-targets.json');
  let raw: string;
  try { raw = readFileSync(file, 'utf8'); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { current: 'local', targets: {} };
    throw error;
  }
  const { current, targets } = JSON.parse(raw);
  if (!targets || typeof targets !== 'object' || Array.isArray(targets)
    || Object.entries(targets).some(([name, hash]) => !valid_target(name) || typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash))
    || (current !== 'local' && (!valid_target(current) || !Object.hasOwn(targets, current)))) {
    throw new Error('Invalid City target settings');
  }
  return { current, targets };
}

/** 验证期间不持锁。提交前检测其他 CLI 的并发修改，原子替换完整快照。 */
export function save_targets(previous: CityTargets, next: CityTargets): void {
  const root = resolve_resource_root();
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const file = join(root, 'cli-targets.json');
  const temp = `${file}.${randomUUID()}`;
  const lock = `${file}.lock`;
  const fd = openSync(lock, 'wx', 0o600);
  try {
    if (JSON.stringify(read_targets()) !== JSON.stringify(previous)) throw new Error('City targets changed');
    writeFileSync(temp, JSON.stringify(next), { flag: 'wx', mode: 0o600 });
    renameSync(temp, file);
  } finally {
    closeSync(fd);
    rmSync(lock, { force: true });
    rmSync(temp, { force: true });
  }
}

/** 终端隐藏输入；流水线从 stdin 读取一个有界的连接码。 */
async function read_code(): Promise<string> {
  if (process.stdin.isTTY) {
    const answer = await prompts({ type: 'password', name: 'code', message: 'City connection code' });
    return String(answer.code ?? '').trim();
  }
  let code = '';
  for await (const chunk of process.stdin) {
    code += chunk;
    if (code.length > 32770) throw new Error('Invalid connection code');
  }
  return code.trim();
}

/** 每次操作独占 SDK 客户端，正常完成、超时和异常路径都关闭连接。 */
export async function with_target<T>(expected: string | undefined, run: (city: CityAPI, fingerprint: string) => Promise<T>, signal?: AbortSignal): Promise<T> {
  const code = await read_code();
  const connection = decode_city_connection(code);
  const fingerprint = createHash('sha256').update(JSON.stringify(connection)).digest('hex');
  if (expected !== undefined && expected !== fingerprint) throw new Error('Connection mismatch');
  const client = new CityClient({ endpoint: connection.url, token: connection.token });
  const disconnect = () => { void client.close().catch(() => {}); };
  const timeout = setTimeout(disconnect, 30000);
  signal?.addEventListener('abort', disconnect, { once: true });
  try {
    signal?.throwIfAborted();
    const city = await client.city();
    const result = await run(city, fingerprint);
    const output = JSON.stringify(result);
    if (output?.includes(code) || output?.includes(connection.token)) throw new Error('Credential in response');
    return result;
  } finally {
    signal?.removeEventListener('abort', disconnect);
    clearTimeout(timeout);
    await client.close();
  }
}

/** 公开操作仅连接已运行的目标。连接失败、授权失败和写入结果未知均不得切换传输或重试。 */
export async function with_resource_city<T>(target: CityTargets, run: (city: CityAPI) => Promise<T>, signal: AbortSignal): Promise<T> {
  if (target.current !== "local") {
    const fingerprint = target.targets[target.current];
    if (!fingerprint) throw new Error("Unknown City target");
    return with_target(fingerprint, run, signal);
  }
  return with_running_city(resolve_resource_root(), run, signal, "Start City explicitly with city on");
}
