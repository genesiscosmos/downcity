/** 本地文件 action 的资源与调用状态；Session 仅借用版本状态，不转移所有权。 */
import type { WorkspaceSandboxMount } from "@downcity/type/shell";
import type { WorkspaceFileMutationObserver } from "@downcity/type/workspace";

/** 文件 action 共用的项目上下文。 */
export interface FileActionContext {
  /** Shell 当前绑定的项目根目录。 */
  readonly root_path: string;
  /** 当前隔离环境已成立的挂载，用于翻译沙箱内绝对路径。 */
  readonly mounts?: readonly WorkspaceSandboxMount[];
  /** 成功提交的修改观察者。 */
  readonly mutation_observer?: WorkspaceFileMutationObserver;
  /** 当前工具读取取消信号，在读取块边界检查。 */
  readonly abort_signal?: AbortSignal;
  /** Session 持有的瞬时版本记录；不得在 Workspace 中建立共享 Session 缓存。 */
  readonly observed_versions?: Map<string, string>;
}

