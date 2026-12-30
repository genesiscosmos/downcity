/**
 * Workspace Shell。
 *
 * 关键点（中文）
 * - Shell 属于 Workspace，并持有与 Chat Session 独立的 Shell Sessions。
 * - Shell 构造时接收 Sandbox Provider，并拥有由它创建的 Workspace Sandbox。
 * - 默认命令进入当前 Workspace 独享的持久 Sandbox，host 目标必须经过审批。
 */

import { get_agent_main_workspace_id } from "../workspace/WorkspaceIdentity.js";
import path from "node:path";
import { read_shell_agent_references } from "./session/ShellAgentReferences.js";
import { ShellCompletionDelivery } from "./session/ShellCompletionDelivery.js";
import { read_session_output } from "./session/ShellSessionOutput.js";
import type { ShellCompletionHandler } from "@downcity/type/shell";
import type {
  ShellActionResponse,
  ShellBinding,
  ShellOptions,
  ShellToolAction,
  ShellToolSet,
  SandboxProcessLauncher,
  SandboxProvider,
  WorkspaceSandbox,
  WorkspaceSandboxSnapshot,
  WorkspaceShellSandboxCommandInput,
} from "@downcity/type/shell";
import type { ShellRuntimeState } from "@/shell/session/ShellRuntimeTypes.js";
import type { PrivateShellExecutionContext, PrivateShellHostContext } from "@/shell/session/ShellPrivateValues.js";
import { redact_public_value } from "@/block/core/BlockPrivateValues.js";
import {
  close_all_shell_sessions,
  close_shell_session,
  create_shell_runtime_state,
  exec_shell_command,
  get_shell_session_status,
  list_shell_sessions,
  read_shell_session,
  start_shell_session,
  wait_shell_session,
  write_shell_session,
} from "@/shell/session/ShellActionRuntime.js";
import { create_shell_tools } from "@/shell/tool/ShellTools.js";
import { run_sandbox_command } from "@/shell/sandbox/Sandbox.js";
import { create_sandbox_process_launcher } from "@/shell/sandbox/SandboxLauncher.js";

/** Workspace 命令与长期进程服务。 */
export class Shell {
  /** 当前 Shell 的实例级运行状态。 */
  private readonly state: ShellRuntimeState;
  /** 构造期宿主配置。 */
  private readonly options: ShellOptions;
  /** 为当前 Shell 创建具体 Workspace Sandbox 的 Provider。 */
  private readonly sandbox_provider: SandboxProvider;
  /** 宿主进程启动器；原生隔离 Provider 依赖它创建本地进程。 */
  private readonly launcher: SandboxProcessLauncher;
  /** Workspace env 的最新快照。 */
  private env: Record<string, string | undefined>;
  /** 当前 Shell 的一次性 Workspace 绑定。 */
  private binding?: ShellBinding;
  /** 当前 Workspace 交给 Shell 使用的持久 Sandbox。 */
  private sandbox?: WorkspaceSandbox;
  /** Shell 首次释放产生的稳定 Promise，保证资源只收口一次。 */
  private dispose_promise?: Promise<void>;
  /** 当前代 Sandbox 的共享自检结果；失败保持缓存，显式 reset 后才能重试。 */
  private sandbox_ready?: Promise<void>;
  /** reset 的共享任务；执行期间拒绝新命令。 */
  private reset_promise?: Promise<void>;
  /** 已进入门禁或启动器的任务；reset/dispose 等待其收口后清理进程。 */
  private readonly pending_starts = new Set<Promise<unknown>>();
  /** SDK 短命令执行数，Workspace 移除同样必须拒绝这些进程。 */
  private active_commands = 0;
  /** reset 失败后保持拒绝，只有成功 reset 才能恢复。 */
  private reset_error?: unknown;
  /** 释放标记，在异步清理开始之前阻止新命令。 */
  private disposed = false;
  /** Shell快照驱动的结果投递，跟随本实例释放。 */
  private completions?: ShellCompletionDelivery;
  /** 模型可调用的 Shell tools。 */
  readonly tools: ShellToolSet;

  constructor(options: ShellOptions) {
    if (!options?.sandbox_provider) {
      throw new Error("Shell requires sandbox_provider");
    }
    this.options = { ...options };
    this.sandbox_provider = options.sandbox_provider;
    this.launcher = create_sandbox_process_launcher();
    this.env = { ...(options.env || {}) };
    this.state = create_shell_runtime_state();
    this.tools = create_shell_tools({
      run_action: async (params) =>
        await this.run_action(params.action, params.payload, params.execution),
    });
  }

  /** 删除复核期间短暂冻结启动，正在进行的启动/exec 仍由原调用负责。 */
  private readonly resource_guards = new Map<string, number>();
  private readonly admitted_starts = new Map<string, number>();

  /** 不停止进程，也不等待长命令；已受理启动构成真实占用。 */
  guard_agent_resources(agent_id: string): () => void {
    if (this.admitted_starts.has(agent_id) || this.admitted_starts.has("*") || this.active_commands || this.pending_starts.size) throw new Error("resource_busy: Shell start is in progress");
    this.resource_guards.set(agent_id, (this.resource_guards.get(agent_id) ?? 0) + 1);
    let released = false;
    return () => {
      if (!released) {
        released = true;
        const count = (this.resource_guards.get(agent_id) ?? 1) - 1;
        if (count) this.resource_guards.set(agent_id, count); else this.resource_guards.delete(agent_id);
      }
    };
  }

  /** 内存进程与磁盘回投取自本 Shell 自己的事实源，不触发 recover。 */
  async inspect_agent_resources(agent_id: string): Promise<import("@downcity/type/shell").ShellAgentReference[]> {
    const binding = this.require_binding();
    const current = [...this.state.starting_sessions.values(), ...[...this.state.sessions.values()].map(session => session.snapshot)];
    const live = new Set(current.filter(session => ["starting", "running"].includes(session.status)).map(session => session.shell_id));
    const references = await read_shell_agent_references(binding.data_path, agent_id, binding.workspace_id === get_agent_main_workspace_id(agent_id), live);
    if (this.admitted_starts.has(agent_id) || this.admitted_starts.has("*")) references.push({ kind: "shell_admission", state: "starting" });
    for (const snapshot of current) {
      if (["starting", "running"].includes(snapshot.status) && (snapshot.completion_target?.agent_id === agent_id || binding.workspace_id === get_agent_main_workspace_id(agent_id))
        && !references.some(reference => reference.shell_id === snapshot.shell_id && reference.kind === "shell_process")) references.push({ kind: "shell_process", shell_id: snapshot.shell_id, state: snapshot.status });
    }
    if (this.active_commands || this.pending_starts.size) references.push({ kind: "shell_admission", state: "running" });
    return references;
  }

  /** 将 Shell 一次性绑定到 Workspace，并创建由自身持有的持久 Sandbox。 */
  bind(input: ShellBinding): void {
    this.require_active();
    const workspace_id = String(input?.workspace_id || "").trim();
    const root_path = String(input?.root_path || "").trim();
    const data_path = String(input?.data_path || "").trim();
    if (!workspace_id || !root_path || !data_path) {
      throw new Error(
        "Shell.bind requires workspace_id, root_path and data_path",
      );
    }
    const next_binding: ShellBinding = {
      workspace_id,
      root_path: path.resolve(root_path),
      data_path: path.resolve(data_path),
    };
    if (this.binding) {
      if (
        this.binding.workspace_id !== next_binding.workspace_id
        || this.binding.root_path !== next_binding.root_path
        || this.binding.data_path !== next_binding.data_path
      ) {
        throw new Error("Shell is already bound to Workspace: " + this.binding.workspace_id);
      }
      return;
    }
    const sandbox = this.sandbox_provider.create_workspace({
      workspace_id: next_binding.workspace_id,
      workspace_path: next_binding.root_path,
      runtime_path: next_binding.data_path,
      ...(input.granted_mounts ? { granted_mounts: input.granted_mounts } : {}),
      ...(input.network ? { network: input.network } : {}),
      launcher: this.launcher,
    });
    // 所有 Sandbox 启动（含工具调用与 SDK 短命令）共用一个门禁，host 路径不经过它。
    this.sandbox = {
      id: sandbox.id,
      backend: sandbox.backend,
      workspace_path: sandbox.workspace_path,
      spawn: async (request) => {
        const start = (async () => {
          await this.ensure_sandbox_ready();
          return await sandbox.spawn(request);
        })();
        this.pending_starts.add(start);
        try {
          return await start;
        } finally {
          this.pending_starts.delete(start);
        }
      },
      describe: () => sandbox.describe(),
      stop: () => sandbox.stop(),
      ...(sandbox.reset ? { reset: () => sandbox.reset!() } : {}),
      ...(sandbox.explain_denial ? { explain_denial: (output: string) => sandbox.explain_denial!(output) } : {}),
    };
    this.binding = next_binding;
    this.completions = new ShellCompletionDelivery(next_binding.data_path, this.state, this.options.logger);
    this.state.on_terminal = (shell_id) => this.completions?.notify(shell_id);
  }

  /** 由宿主接入Session回投，不让Shell依赖Agent或模型。 */
  set_completion_handler(handler: ShellCompletionHandler): void {
    if (!this.completions) throw new Error("Bind Shell before its completion handler");
    this.completions.bind(handler);
  }

  /** 关闭全部 Shell Sessions，再停止 Sandbox 计算资源并保留持久文件系统。 */
  async dispose(): Promise<void> {
    this.disposed = true;
    this.dispose_promise ??= (async () => {
      const errors: unknown[] = [];
      await this.completions?.dispose();
      await this.reset_promise?.catch(() => undefined);
      await this.sandbox_ready?.catch(() => undefined);
      await Promise.allSettled([...this.pending_starts]);
      try {
        await this.close_sessions();
      } catch (error) {
        errors.push(error);
      }
      try {
        await (this.sandbox?.stop() ?? Promise.resolve());
      } catch (error) {
        errors.push(error);
      }
      if (errors.length > 0) throw new AggregateError(errors, "Shell dispose failed");
    })();
    await this.dispose_promise;
  }

  /** 关闭现有 Shell Sessions，并显式删除、重建当前持久 Sandbox。 */
  async reset_sandbox(): Promise<void> {
    this.require_active();
    if (this.reset_promise) return await this.reset_promise;
    const sandbox = this.require_sandbox();
    if (!sandbox.reset) {
      throw new Error(`Sandbox Provider ${this.sandbox_provider.backend} does not support reset`);
    }
    this.reset_promise = (async () => {
      await this.sandbox_ready?.catch(() => undefined);
      await Promise.allSettled([...this.pending_starts]);
      await this.close_sessions();
      await sandbox.reset!();
      this.sandbox_ready = undefined;
      this.reset_error = undefined;
    })();
    try {
      await this.reset_promise;
    } catch (error) {
      this.reset_error = error;
      throw error;
    } finally {
      this.reset_promise = undefined;
    }
  }

  /** 更新后续命令使用的 Workspace 环境变量。 */
  set_env(env: Readonly<Record<string, string>>): void {
    this.env = { ...env };
  }

  /**
   * 返回当前 Workspace Sandbox 的只读自省快照。
   *
   * 关键点（中文）
   * - 只读取已经成立的绑定与 Sandbox 实例，不创建也不启动 Sandbox。
   * - 生效事实由 Provider 回答，Shell 不再自行拼装挂载列表。
   */
  describe_sandbox(): WorkspaceSandboxSnapshot | null {
    if (!this.sandbox || !this.binding) return null;
    return this.sandbox.describe();
  }

  /** 不初始化资源的活跃进程观察，供 Workspace 生命周期预检。 */
  has_active_sessions(): boolean {
    return this.active_commands > 0 || this.pending_starts.size > 0 || [...this.state.sessions.values()].some((session) => session.snapshot.status === "running");
  }

  /** 只读取后台会话的脱敏活动事实；一次性命令仍由生命周期预检单独覆盖。 */
  get_active_sessions(): import("@downcity/type/shell").WorkspaceActiveShell[] {
    return [...this.state.starting_sessions.values(), ...[...this.state.sessions.values()].map(item => item.snapshot)]
      .filter(item => item.execution_mode === "session" && (item.status === "starting" || item.status === "running"))
      .map(item => ({ shell_id: item.shell_id, cmd: item.cmd,
        status: item.status as "starting" | "running", started_at: item.started_at,
        ...(item.completion_target ? { owner: { agent_id: item.completion_target.agent_id,
          type: item.completion_target.type, session_id: item.completion_target.session_id } } : {}),
      }));
  }

  /** 只读既有会话及脱敏日志；不进入工具执行上下文，不创建或恢复任何执行资源。 */
  async read_session_output(shell_id: string): Promise<import("@downcity/type/shell").WorkspaceShellOutput | null> {
    return await read_session_output(this.state, this.binding?.data_path, shell_id);
  }

  /** 在当前 Workspace 的持久 Sandbox 中执行一次短命令。 */
  async run_sandbox_command(input: WorkspaceShellSandboxCommandInput) {
    this.require_active();
    if (this.resource_guards.size) throw new Error("resource_busy: Shell admission is guarded");
    const context = this.create_host_context();
    const execution_dir = path.join(
      this.require_binding().data_path,
      "commands",
      input.execution_id,
    );
    this.active_commands += 1;
    try { return await run_sandbox_command({
      context,
      execution_id: input.execution_id,
      execution_dir,
      cmd: input.cmd,
      cwd: input.cwd,
      shell_path: input.shell_path,
      login: input.login,
      env: { ...this.env, ...input.env },
      terminal: input.terminal,
      cols: input.cols,
      rows: input.rows,
    }); } finally { this.active_commands -= 1; }
  }

  /** 将模型 Tool action 路由到当前 Shell 实例。 */
  private async run_action(
    action: ShellToolAction,
    payload: Record<string, unknown>,
    execution: PrivateShellExecutionContext,
  ): Promise<ShellActionResponse> {
    this.require_active();
    if (action !== "start" && action !== "exec") return await this.run_accepted_action(action, payload, execution);
    const agent_id = execution.session?.agent_id ?? "*";
    if (this.resource_guards.has(agent_id) || (agent_id === "*" && this.resource_guards.size)) throw new Error("resource_busy: Shell admission is guarded");
    this.admitted_starts.set(agent_id, (this.admitted_starts.get(agent_id) ?? 0) + 1);
    try { return await this.run_accepted_action(action, payload, execution); }
    finally {
      const count = (this.admitted_starts.get(agent_id) ?? 1) - 1;
      if (count) this.admitted_starts.set(agent_id, count); else this.admitted_starts.delete(agent_id);
    }
  }

  /** 启动准入已固定后执行原 Shell 动作；异步恢复与启动均处于拥有者占用内。 */
  private async run_accepted_action(action: ShellToolAction, payload: Record<string, unknown>, execution: PrivateShellExecutionContext): Promise<ShellActionResponse> {
    this.require_active();
    if (this.reset_promise && (action === "start" || action === "exec")) {
      throw new Error("Shell Sandbox is resetting");
    }
    await this.completions?.recover();
    const session_id = execution.session?.session_id;
    const turn_id = execution.session?.turn_id;
    const agent_id = execution.session?.agent_id;
    const type = execution.session?.type;
    const context = this.create_host_context(execution);
    const request = {
      ...payload,
      ...(session_id ? { owner_context_id: session_id } : {}),
      ...(turn_id ? { turn_id } : {}),
      ...(execution.tool_call_id ? { tool_call_id: execution.tool_call_id } : {}),
      ...(agent_id && session_id && type && turn_id ? {
        completion_target: { agent_id, session_id, type, turn_id },
      } : { completion_target: undefined }),
    };
    switch (action) {
      case "start":
        return await start_shell_session(this.state, context, request as never);
      case "exec":
        return await exec_shell_command(this.state, context, request as never);
      case "status":
        return await get_shell_session_status(this.state, context, request as never);
      case "read":
        return await read_shell_session(this.state, context, request as never);
      case "write":
        return await write_shell_session(this.state, context, request as never);
      case "wait":
        return await wait_shell_session(this.state, context, request as never);
      case "close":
        return await close_shell_session(this.state, context, request as never);
      case "list":
        return await list_shell_sessions(this.state, context, request as never);
      default:
        throw new Error("Unknown shell action: " + String(action));
    }
  }

  /** 根据单次 Tool 调用创建 Shell 最小宿主上下文。 */
  private create_host_context(execution: PrivateShellExecutionContext = {}): PrivateShellHostContext {
    const binding = this.require_binding();
    const sandbox = this.require_sandbox();
    const session_id = execution.session?.session_id || "";
    const turn_id = execution.session?.turn_id || "";
    return {
      sandbox,
      launcher: this.launcher,
      root_path: binding.root_path,
      data_path: binding.data_path,
      env: execution.workspace_env || this.env,
      config: {},
      ...(execution.private_values ? { private_values: execution.private_values } : {}),
      logger: this.options.logger ? {
        warn: (message, meta) => this.options.logger!.warn(
          redact_public_value(message, execution.private_values),
          redact_public_value(meta, execution.private_values),
        ),
      } : undefined,
      approval_gateway: execution.approval_gateway,
      shell_integration: {
        get_run_context: () => ({
          ...(session_id ? { session_id } : {}),
          ...(turn_id ? { turn_id } : {}),
        }),
      },
    };
  }

  /** 检查失败保持拒绝；并发调用等待同一个检查，结束后再次核对生命周期。 */
  private async ensure_sandbox_ready(): Promise<void> {
    this.require_active();
    if (this.reset_promise) throw new Error("Shell Sandbox is resetting");
    if (this.reset_error) throw new Error("Shell Sandbox reset failed; retry reset before execution", { cause: this.reset_error });
    this.sandbox_ready ??= Promise.resolve().then(async () => {
      const status = await this.sandbox_provider.check();
      if (!status.ok) {
        throw new Error(`Shell Sandbox is not ready (${status.backend}): ` + status.issues
          .map((issue) => `${issue.code}: ${issue.message} ${issue.fixes.join(" ")}`)
          .join("; "));
      }
    });
    await this.sandbox_ready;
    this.require_active();
    if (this.reset_promise) throw new Error("Shell Sandbox is resetting");
  }

  /** 已进入释放的 Shell 不再接受新工作。 */
  private require_active(): void {
    if (this.disposed) throw new Error("Shell is disposed");
  }

  /** 返回已完成的一次性 Workspace 绑定。 */
  private require_binding(): ShellBinding {
    if (!this.binding) {
      throw new Error("Shell must be bound to a Workspace before execution");
    }
    return this.binding;
  }

  /** 返回 Shell 自己持有的具体 Workspace Sandbox。 */
  private require_sandbox(): WorkspaceSandbox {
    if (!this.sandbox) {
      throw new Error("Shell must be bound to a Workspace before Sandbox access");
    }
    return this.sandbox;
  }

  /** 关闭并清理全部 Shell Sessions；单个关闭失败不阻止内存状态收口。 */
  private async close_sessions(): Promise<void> {
    const results = await Promise.allSettled([close_all_shell_sessions(this.state, true)]);
    for (const session of this.state.sessions.values()) {
      if (session.cleanup_timer) clearTimeout(session.cleanup_timer);
    }
    this.state.sessions.clear();
    this.state.context = null;
    const errors = results.flatMap((result) =>
      result.status === "rejected" ? [result.reason] : []
    );
    if (errors.length > 0) throw new AggregateError(errors, "Shell sessions close failed");
  }
}
