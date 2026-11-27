/**
 * Shell start action。
 *
 * 关键点（中文）
 * - 负责创建 shell session、发起 host 审批、启动子进程并返回初始输出。
 * - 长轮询与读取逻辑仍由 query actions 提供。
 */

import fs from "fs-extra";
import { write_shell_snapshot } from "../ShellSnapshotStorage.js";
import type { PrivateShellHostContext } from "../ShellPrivateValues.js";
import { create_shell_output_redactor, SHELL_REDACTION_ERROR } from "../ShellPrivateValues.js";
import { redact_public_value } from "@/power/core/PowerPrivateValues.js";
import { spawn_shell_process } from "@/shell/sandbox/Sandbox.js";
import type {
  ShellRuntimeState,
  ShellSessionRuntimeState,
  ShellSessionWaiter,
} from "@/shell/session/ShellRuntimeTypes.js";
import { generate_id } from "@/utils/Id.js";
import type {
  ShellActionResponse,
  ShellApprovalStatus,
  ShellStartRequest,
  ShellSessionSnapshot,
} from "@downcity/type/shell";
import { get_shell_dir, get_shell_output_path, get_shell_snapshot_path } from "../Paths.js";
import {
  build_action_response,
  build_shell_env,
  clamp_wait_ms_with_options,
  create_output_chunk,
  ensure_capacity,
  is_in_memory_session,
  persist_snapshot,
  resolve_session,
  resolve_shell_cwd,
} from "../ShellActionRuntimeSupport.js";
import { attach_shell_process_event_handlers } from "../ShellProcessEvents.js";
import {
  request_host_approval,
  validate_host_request,
} from "../../approval/HostApprovalRuntime.js";
import {
  build_denied_approval_response,
  resolve_default_shell_path,
  resolve_execution_target,
} from "./ShellActionShared.js";
import { wait_shell_session } from "./ShellQueryActions.js";

/**
 * 启动一个 shell session；执行方式由调用入口指定，供活动会话投影区分一次性命令。
 */
export async function start_shell_session(
  state: ShellRuntimeState,
  context: PrivateShellHostContext,
  request: ShellStartRequest,
  execution_mode: ShellSessionSnapshot["execution_mode"] = "session",
): Promise<ShellActionResponse> {
  // Input references have already been resolved exactly once by the caller.
  // Construct redaction state before filesystem writes, approval or spawn.
  const output_redactor = create_shell_output_redactor(context.private_values);
  const cmd = String(request.cmd || "").trim();
  if (!cmd) throw new Error("shell.start requires a non-empty cmd");
  ensure_capacity(state);

  const shell_id = `sh_${generate_id()}`;
  const cwd = resolve_shell_cwd(context, request.cwd);
  const target = resolve_execution_target(request.target);
  const default_shell_path = target === "host" ? resolve_default_shell_path() : "/bin/sh";
  const shell_path = String(request.shell || default_shell_path).trim() || default_shell_path;
  const login = request.login !== false;
  const reason = String(request.reason || "").trim();
  // 关键点（中文）
  // - owner_context_id/turn_id 由 tool action 显式传入。
  const owner_context_id =
    String(
      request.owner_context_id || "",
    ).trim() || undefined;
  const turn_id =
    String(
      request.turn_id || "",
    ).trim() || undefined;
  const shell_dir = get_shell_dir(context.data_path, shell_id);
  const snapshot_file_path = get_shell_snapshot_path(context.data_path, shell_id);
  const output_file_path = get_shell_output_path(context.data_path, shell_id);

  const public_metadata = {
    cmd: redact_public_value(cmd, context.private_values),
    cwd: redact_public_value(cwd, context.private_values),
    shell_path: redact_public_value(shell_path, context.private_values),
    reason: redact_public_value(reason, context.private_values),
  };
  await fs.ensureDir(shell_dir);
  await fs.writeFile(output_file_path, "", "utf-8");

  let approval_id: string | undefined;
  let approval_status: ShellApprovalStatus | undefined;
  if (target === "host") {
    const validation_error = validate_host_request({ cmd, reason });
    if (validation_error) throw new Error(validation_error);
    const approval = await request_host_approval({
      context,
      shell_id,
      tool_name: request.approval_tool_name || "shell_session",
      cmd,
      cwd,
      reason,
      ...(owner_context_id ? { owner_context_id } : {}),
      ...(turn_id ? { turn_id } : {}),
      ...(request.tool_call_id ? { tool_call_id: request.tool_call_id } : {}),
    });
    approval_id = approval.approval_id;
    approval_status = approval.status;
    if (approval.status !== "approved") {
      return build_denied_approval_response({
        shell_id, execution_mode,
        ...(owner_context_id ? { owner_context_id } : {}),
        cmd: public_metadata.cmd,
        cwd: public_metadata.cwd,
        shell_path: public_metadata.shell_path,
        approval_id: approval.approval_id,
        reason: public_metadata.reason,
        approval_status: approval.status,
      });
    }
  }

  // 同一个脱敏快照用于启动观察与持久化可信回投目标。
  const starting_snapshot: ShellSessionSnapshot = {
    shell_id, execution_mode, ...(owner_context_id ? { owner_context_id } : {}),
    ...(request.completion_target ? { completion_target: request.completion_target } : {}),
    cmd: public_metadata.cmd, cwd: public_metadata.cwd, shell_path: public_metadata.shell_path,
    target, execution_backend: target, status: "starting", started_at: Date.now(), updated_at: Date.now(),
    version: 1, output_chars: 0, dropped_chars: 0, external_refs: [],
    auto_notify_on_exit: request.auto_notify_on_exit !== false, notification_sent: false,
  };
  // 启动前保存可信目标。监管中断时报告未知状态，不重跑命令。
  if (request.completion_target) await write_shell_snapshot(snapshot_file_path, starting_snapshot);
  state.starting_sessions.set(shell_id, starting_snapshot);
  const spawn_result = await spawn_shell_process({
    context,
    execution_id: shell_id,
    execution_dir: shell_dir,
    cmd,
    cwd,
    shell_path: shell_path,
    login,
    env: build_shell_env(context, owner_context_id, target),
    target,
    terminal: request.terminal !== false,
    cols: request.cols,
    rows: request.rows,
  }).catch(async (error: unknown) => {
    if (request.completion_target) {
      await write_shell_snapshot(snapshot_file_path, {
        shell_id, execution_mode, ...(owner_context_id ? { owner_context_id } : {}),
        completion_target: request.completion_target,
        cmd: public_metadata.cmd, cwd: public_metadata.cwd, shell_path: public_metadata.shell_path,
        target, execution_backend: target, status: "failed",
        started_at: Date.now(), updated_at: Date.now(), version: 2,
        output_chars: 0, dropped_chars: 0, external_refs: [],
        interruption_reason: "Process startup failed; actual process state is unknown. The command was not restarted.",
        auto_notify_on_exit: request.auto_notify_on_exit !== false, notification_sent: false,
      });
      state.on_terminal?.(shell_id);
    }
    throw error;
  }).finally(() => state.starting_sessions.delete(shell_id));
  const child = spawn_result.child;
  let public_cwd: string;
  try {
    public_cwd = redact_public_value(spawn_result.cwd, context.private_values);
  } catch {
    try { child.kill("SIGKILL"); } catch { /* No output listener or publication sink is attached. */ }
    throw new Error(SHELL_REDACTION_ERROR);
  }

  const started_at = Date.now();
  let resolve_completion: () => void = () => {};
  const completion_promise = new Promise<void>((resolve) => {
    resolve_completion = resolve;
  });
  const session: ShellSessionRuntimeState = {
    snapshot: {
      shell_id, execution_mode,
      ...(owner_context_id ? { owner_context_id } : {}),
      ...(request.completion_target ? { completion_target: request.completion_target } : {}),
      cmd: public_metadata.cmd,
      cwd: public_cwd,
      shell_path: public_metadata.shell_path,
      target,
      execution_backend: spawn_result.backend,
      ...(spawn_result.sandbox_id ? { sandbox_id: spawn_result.sandbox_id } : {}),
      ...(approval_status ? { approval_status } : {}),
      ...(approval_id ? { approval_id } : {}),
      ...(reason ? { approval_reason: public_metadata.reason } : {}),
      stdin_writable: true,
      terminal: request.terminal !== false,
      ...(typeof request.cols === "number" ? { cols: request.cols } : {}),
      ...(typeof request.rows === "number" ? { rows: request.rows } : {}),
      status: "running",
      ...(typeof child.pid === "number" ? { pid: child.pid } : {}),
      started_at,
      updated_at: started_at,
      output_chars: 0,
      dropped_chars: 0,
      version: 1,
      auto_notify_on_exit: request.auto_notify_on_exit === true,
      notification_sent: false,
      external_refs: [],
    },
    child,
    ...(context.private_values ? { private_values: context.private_values } : {}),
    output_redactor,
    output_finished: false,
    output_redaction_failed: false,
    output_text: "",
    output_file_path,
    snapshot_file_path,
    write_chain: Promise.resolve(),
    cleanup_timer: null,
    waiters: new Set<ShellSessionWaiter>(),
    completion_promise,
    resolve_completion,
  };
  state.sessions.set(shell_id, session);

  // 关键点（中文）：监听器必须先挂上，避免瞬时命令在 snapshot 持久化期间退出而丢失 close 事件。
  attach_shell_process_event_handlers({ state, session });
  await persist_snapshot(session);

  const inline_wait_ms = clamp_wait_ms_with_options(
    state.options,
    request.inline_wait_ms,
    state.options.default_inline_wait_ms,
  );
  await wait_shell_session(state, context, {
    shell_id,
    after_version: 1,
    from_cursor: 0,
    timeout_ms: inline_wait_ms,
    max_output_tokens: request.max_output_tokens,
  }).catch(() => undefined);

  const latest = await resolve_session(state, context, { shell_id, include_completed: true });
  if (!latest) {
    throw new Error(`shell session disappeared unexpectedly: ${shell_id}`);
  }
  if (
    is_in_memory_session(latest) &&
    latest.snapshot.status === "running" &&
    latest.snapshot.auto_notify_on_exit === false &&
    request.auto_notify_on_exit !== false &&
    Boolean(owner_context_id)
  ) {
    latest.snapshot.auto_notify_on_exit = true;
    await persist_snapshot(latest);
    state.on_terminal?.(shell_id);
  }
  const chunk = create_output_chunk({
    shell_id,
    output_text: latest.output_text,
    from_cursor: 0,
    context,
    max_output_tokens: request.max_output_tokens,
  });
  return build_action_response({
    shell: latest.snapshot,
    chunk,
    note:
      latest.snapshot.status === "running"
        ? "shell started and is still running"
        : "shell finished during inline wait",
  });
}
