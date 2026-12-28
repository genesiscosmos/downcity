/**
 * 从现有 Workspace 的进程事实投影会话 Shell。只沿可信来源的父链读取元数据，
 * 不依赖 Renderer 已加载目录，不创建 Session、Workspace、Sandbox 或执行器。
 */
import { stripVTControlCharacters } from "node:util";
import type { WorkspaceRuntime } from "@downcity/type";
import type { WorkspaceActiveShell } from "@downcity/type/shell";
import type { SessionResources } from './SessionResources.js';
import { require_agent_id } from './ResourceError.js';

type SessionSummary = Awaited<ReturnType<SessionResources['record']>>['metadata'];
import type { SessionShell, SessionShellAddress, SessionShellOutput } from "../types/SessionShell.js";

type ShellOwner = NonNullable<WorkspaceActiveShell["owner"]>;

/** 使用完整身份，避免跨 Agent 或分类的同名记录串入。 */
function owner_key(owner: ShellOwner): string {
  return JSON.stringify([owner.agent_id, owner.type, owner.session_id]);
}

/** 列表和输出共用可信来源父链校验；每次查询内缓存摘要，循环、缺失或归档均停止。 */
function create_shell_source_reader(root: ShellOwner, read_summary: (owner: ShellOwner) => Promise<SessionSummary>) {
  const root_key = owner_key(root);
  const summaries = new Map<string, Promise<SessionSummary | undefined>>();
  const summary_of = (owner: ShellOwner) => {
    const key = owner_key(owner);
    let pending = summaries.get(key);
    if (!pending) {
      pending = read_summary(owner).catch((error: unknown) => {
        if (error instanceof Error && error.message === "session_not_found") return undefined;
        throw error;
      });
      summaries.set(key, pending);
    }
    return pending;
  };
  return async (owner: ShellOwner): Promise<SessionSummary | undefined> => {
    const source = await summary_of(owner);
    let current: ShellOwner | undefined = owner;
    const visited = new Set<string>();
    while (current) {
      const key = owner_key(current);
      if (visited.has(key)) return undefined;
      visited.add(key);
      const summary = await summary_of(current);
      if (!summary) return undefined;
      if (key === root_key) return source;
      current = summary.parent?.agent_id && summary.parent.session_id && summary.parent_session_type
        ? { agent_id: summary.parent.agent_id, session_id: summary.parent.session_id, type: summary.parent_session_type } : undefined;
    }
    return undefined;
  };
}

/** 每次读取只解析活动来源，不创建或恢复执行资源。 */
async function project_session_shells(
  workspaces: readonly WorkspaceRuntime[],
  root: ShellOwner,
  read_summary: (owner: ShellOwner) => Promise<SessionSummary>,
): Promise<SessionShell[]> {
  const source_of = create_shell_source_reader(root, read_summary);
  const scoped = await Promise.all(workspaces.flatMap(workspace => (workspace.shell?.get_active_sessions?.() ?? [])
    .map(async shell => {
      if (!shell.owner) return undefined;
      const source = await source_of(shell.owner);
      return source ? { ...shell, key: JSON.stringify([workspace.id, shell.shell_id]), workspace_id: workspace.id,
        session_label: `${source.title || shell.owner.session_id} · ${shell.owner.agent_id} · ${shell.owner.session_id}` } : undefined;
    })));
  // 读取父链期间进程可能退出；发布前再次核对内存事实，终态不残留。
  const active = new Map(workspaces.flatMap(workspace => (workspace.shell?.get_active_sessions?.() ?? [])
    .map(shell => [JSON.stringify([workspace.id, shell.shell_id]), shell] as const)));
  return scoped.flatMap(item => {
    const current = item && active.get(item.key);
    return item?.owner && current?.owner && owner_key(item.owner) === owner_key(current.owner) && item.started_at === current.started_at ? [{ ...item, status: current.status }] : [];
  }).sort((left, right) => left.started_at - right.started_at || left.key.localeCompare(right.key));
}

/** 读取已存在 Shell 的脱敏输出快照，返回前重新校验来源；终态读取不依赖活动列表。 */
async function read_session_shell_output(
  workspaces: readonly WorkspaceRuntime[],
  address: SessionShellAddress,
  read_summary: (owner: ShellOwner) => Promise<SessionSummary>,
): Promise<SessionShellOutput | null> {
  if (![address.agent_id, address.session_id, address.type, address.workspace_id, address.shell_id]
    .every(value => typeof value === "string" && value.trim())) throw new Error("invalid_shell_address");
  const shell = workspaces.find(workspace => workspace.id === address.workspace_id)?.shell;
  const snapshot = await shell?.read_session_output?.(address.shell_id);
  if (!snapshot?.owner) return null;
  const source = await create_shell_source_reader(address, read_summary)(snapshot.owner);
  if (!source) return null;
  // 只呈现文字日志，不将终端控制序列作为界面指令或 HTML 执行。
  return { ...snapshot, output: stripVTControlCharacters(snapshot.output) };
}

/** 每次从宿主取得运行实例，浏览器只读取当前未归档的原始会话。 */
export class SessionShells {
  constructor(private readonly workspaces: () => readonly WorkspaceRuntime[], private readonly sessions: SessionResources) {}

  private async summary(owner: ShellOwner) {
    const { metadata } = await this.sessions.record({ agent: owner.agent_id, session_id: owner.session_id, type: owner.type, archived: false });
    return metadata;
  }

  private validate(owner: ShellOwner) {
    require_agent_id(owner?.agent_id);
    if (!['chat', 'work'].includes(owner.type) || typeof owner.session_id !== 'string' || !owner.session_id.trim()) throw new Error('invalid_shell_address');
  }

  async session_shells(owner: ShellOwner) {
    this.validate(owner);
    return project_session_shells(this.workspaces(), owner, current => this.summary(current));
  }

  async session_shell_output(address: SessionShellAddress) {
    this.validate(address);
    const workspaces = this.workspaces();
    const snapshot = await read_session_shell_output(workspaces, address, current => this.summary(current));
    const workspace = workspaces.find(item => item.id === address.workspace_id);
    return workspace && this.workspaces().includes(workspace) ? snapshot : null;
  }
}
