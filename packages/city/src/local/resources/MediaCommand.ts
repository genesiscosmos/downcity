/** City 在发送播放请求前用当前调用身份核验本地音频。 */
import { realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import type { BlockContext } from '../../block/index.js';
import type { LocalCityData } from '../types/LocalHost.js';
import { get_local_agents_path } from '../runtime/LocalPaths.js';

/** 播放命令不绑定 Session。path 是调用者提供的文件名，由宿主按当前身份授权。 */
export type MediaCommand =
  | { /** 播放或追加一条本地音频。 */ action: "play" | "enqueue"; /** City 校验前为输入路径，发往 Desktop 时为授权后的真实路径。 */ path: string }
  | { /** 定位当前曲目。 */ action: "seek"; /** 从文件起点计算的秒数。 */ seconds: number }
  | { /** 调整全局音量。 */ action: "volume"; /** 百分比，0 表示静音。 */ percent: number }
  | { /** 无副作用地读取 Block 当前保存的状态。 */ action: "status" }
  | { /** 不携带文件的播放与队列操作。 */ action: "pause" | "resume" | "stop" | "clear" | "next" };

/** 播放文件只能来自调用方本地工作区或自身 Agent 目录。解析符号链接后再次判定边界。 */
export async function resolve_media_path(data: LocalCityData, file: string, context: BlockContext): Promise<string> {
  const workspace = context.workspace && data.workspaces.get(context.workspace.id);
  const root = workspace && !workspace.source ? workspace.workspace_path : undefined;
  if ((!root && !path.isAbsolute(file)) || file.includes("\0") || /^[a-z][a-z\d+.-]*:/i.test(file)) throw new Error("Expected a local audio file");
  const allowed = [path.join(get_local_agents_path(data.root_path), context.agent.id)];
  if (root) allowed.push(root);
  const candidate = path.resolve(root ?? "/", file);
  const inside = (base: string, target: string) => {
    const relative = path.relative(base, target);
    return !!relative && !path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(`..${path.sep}`);
  };
  for (const base of allowed) {
    if (!inside(base, candidate)) continue;
    const target = await realpath(candidate);
    if (!inside(await realpath(base), target)) continue;
    if (!/\.(mp3|m4a|wav|ogg|oga|opus|flac|aac|webm)$/i.test(target) || !(await stat(target)).isFile()) break;
    return target;
  }
  throw new Error('Audio must be a file in the local Workspace or the current Agent directory');
}
