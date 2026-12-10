/**
 * SSH 命令与交互会话。执行权限等同远程登录用户，不能声称拥有本地 Sandbox 隔离。
 * 会话只归当前 Workspace 所有，输出有界，取消/超时/释放会关闭 SSH 并由远端监督器清理进程组。
 */
import crypto from "node:crypto";
import { StringDecoder } from "node:string_decoder";
import { z } from "zod";
import { define_agent_tool, type AgentTool, type ToolCallContext } from "@downcity/type";
import type { WorkspaceShell, WorkspaceShellOutput, WorkspaceShellSandboxCommandInput, WorkspaceShellSandboxCommandResult } from "@downcity/type/shell";
import type { SshProcessSession, SshCommandOptions } from "./types/Ssh.js";
import { SshTransportError, type SshConnection } from "./SshConnection.js";
import { ssh_runtime_command } from "./SshInitialization.js";
import { SshFileSystem } from "./SshFileSystem.js";
import { remote_shell_program } from "./RemoteShellProgram.js";
import { SshOperation, wait_ssh } from "./SshOperation.js";
const command_schema = z.object({ cmd: z.string().min(1).max(64000), workdir: z.string().optional(), shell: z.string().optional(), login: z.boolean().optional(), timeout_ms: z.number().min(1).max(60000).optional(), max_output_tokens: z.number().min(1).max(32000).optional(), target: z.enum(["sandbox", "host"]).optional() }).passthrough();
const session_schema = z.object({ action: z.enum(["start", "send", "read", "list", "stop"]), shell_id: z.string().optional(), cmd: z.string().min(1).max(64000).optional(), input: z.string().max(1024 * 1024).optional(), workdir: z.string().optional(), shell: z.string().optional(), login: z.boolean().optional(), cols: z.number().int().min(1).max(1000).optional(), rows: z.number().int().min(1).max(1000).optional(), max_output_tokens: z.number().min(1).max(32000).optional(), inline_wait_ms: z.number().min(0).max(10000).optional(), wait_ms: z.number().min(0).max(10000).optional(), target: z.enum(["sandbox", "host"]).optional() }).passthrough();
/** 远程 Shell，不把宿主 env 或本地凭据传给远端进程。 */
export class SshShell implements WorkspaceShell {
    readonly tools: Record<string, AgentTool>;
    private env: Readonly<Record<string, string>> = {};
    private readonly sessions = new Map<string, SshProcessSession>();
    private readonly lifetime = new AbortController();
    constructor(private readonly connection: SshConnection, private readonly files: SshFileSystem, private readonly prepare: (signal?: AbortSignal) => Promise<void> = async () => {}) {
        this.tools = {
            shell_exec: define_agent_tool({ description: "Execute on the SSH host as the connected user, without local Sandbox isolation. Local host execution is unavailable.", input_schema: command_schema, result_budget: "content", execute: async (input, context) => {
                    context.abort_signal?.throwIfAborted();
                    const parsed = command_schema.parse(input);
                    const scope = new SshOperation(parsed.timeout_ms ?? 30000, context.abort_signal);
                    let session: SshProcessSession | undefined;
                    try {
                        session = await this.start(parsed, "exec", context, scope.signal);
                        await this.finish_command(session, scope.signal);
                        return this.snapshot(session, parsed.max_output_tokens);
                    } finally {
                        scope.dispose();
                        if (session) this.sessions.delete(session.id);
                    }
                } }),
            shell_session: define_agent_tool<z.infer<typeof session_schema>>({ description: "Manage SSH remote interactive processes; closing the channel terminates its supervised process group.", input_schema: session_schema, result_budget: (input) => ["start", "send", "read"].includes(input?.action) ? "content" : "default", execute: async (input, context) => {
                    context.abort_signal?.throwIfAborted();
                    const parsed = session_schema.parse(input);
                    if (parsed.action === "list")
                        return { success: true, execution_backend: "ssh", sessions: [...this.sessions.values()].filter((item) => item.owner_context_id === this.owner_id(context)).map((item) => this.snapshot(item, 100, false)) };
                    if (parsed.action === "start") {
                        const scope = new SshOperation(30000, context.abort_signal);
                        let session: SshProcessSession | undefined;
                        try {
                            session = await this.start({ ...parsed, cmd: parsed.cmd || "", terminal: true }, "session", context, scope.signal);
                            await this.wait_output(session, parsed.inline_wait_ms ?? 100, scope.signal);
                            return this.snapshot(session, parsed.max_output_tokens);
                        } catch (error) {
                            if (session) { await this.stop_session(session); this.sessions.delete(session.id); }
                            throw error;
                        } finally { scope.dispose(); }
                    }
                    const session = this.sessions.get(parsed.shell_id || "");
                    if (!session || session.owner_context_id !== this.owner_id(context))
                        throw new Error("SSH shell session not found");
                    if (parsed.action === "send") {
                        if (session.exit_code !== null)
                            throw new Error("SSH shell session has exited; input was not submitted");
                        const raw_input = parsed.input || "";
                        if (raw_input.includes("${secrets.") && !context.interactions) throw new Error("Session private input is unavailable");
                        const resolved = context.interactions?.resolve_secret_references(raw_input) ?? raw_input;
                        if (typeof resolved !== "string" || Buffer.byteLength(resolved) > 1024 * 1024) throw new Error("SSH stdin exceeds its input limit");
                        try {
                            await wait_ssh(new Promise<void>((resolve, reject) => session.process.stdin.write(resolved, error => error ? reject(error) : resolve())), context.abort_signal);
                            await this.wait_output(session, parsed.wait_ms ?? 100, context.abort_signal);
                        } catch (error) {
                            throw new Error(`${error instanceof Error ? error.message : String(error)}; SSH input may have been submitted. Inspect before retrying; it was not replayed.`);
                        }
                    }
                    if (parsed.action === "stop") {
                        await this.stop_session(session);
                        this.sessions.delete(session.id);
                    }
                    return this.snapshot(session, parsed.max_output_tokens);
                } }),
        };
    }
    bind(): void { }
    set_env(env: Readonly<Record<string, string>>): void { this.env = { ...env }; }
    describe_sandbox(): null { return null; }
    async reset_sandbox(): Promise<void> { throw new Error("SSH Workspace has no local Sandbox to reset"); }
    has_active_sessions(): boolean { return [...this.sessions.values()].some((session) => session.exit_code === null); }
    /** 只投影活动后台会话，不包含一次性命令，不读取输出或创建远程连接。 */
    get_active_sessions(): import("@downcity/type/shell").WorkspaceActiveShell[] {
        return [...this.sessions.values()].filter(item => item.execution_mode === "session" && item.exit_code === null)
            .map(item => ({ shell_id: item.id, cmd: item.cmd, status: "running", owner: item.owner, started_at: item.started_at }));
    }
    /**
     * 只读已脱敏累计尾部与当前状态；不调用会消费 Agent 缓冲的 snapshot，不创建连接。
     * 自然退出的会话保留到容量清理；显式 stop、dispose 或容量清理删除后返回 null，不恢复远程资源。
     */
    async read_session_output(shell_id: string): Promise<WorkspaceShellOutput | null> {
        const session = this.sessions.get(shell_id);
        if (!session || session.execution_mode !== "session") return null;
        return {
            shell_id: session.id, cmd: session.cmd,
            ...(session.owner ? { owner: { ...session.owner } } : {}),
            status: session.exit_code === null ? "running" : session.exit_code === 0 ? "completed" : "failed",
            output: session.cumulative_output, truncated: session.cumulative_truncated,
            ...(session.exit_code !== null ? { exit_code: session.exit_code } : {}),
            started_at: session.started_at,
        };
    }
    private owner_id(context: ToolCallContext): string { return `${context.agent_id}:${context.session_type}:${context.session_id}`; }
    private async start(input: SshCommandOptions, execution_mode: SshProcessSession["execution_mode"], context?: ToolCallContext, signal?: AbortSignal): Promise<SshProcessSession> {
        signal = AbortSignal.any([this.lifetime.signal, ...(signal ? [signal] : [])]);
        signal.throwIfAborted();
        const serialized = JSON.stringify(input);
        if (serialized.includes("${secrets.") || (context?.interactions && JSON.stringify(context.interactions.redact_secret_values(input)) !== serialized)) throw new Error("Private values are only supported in SSH session stdin, not command source or connection parameters");
        const stdout_redactor = context?.interactions?.create_secret_stream_redactor();
        const stderr_redactor = context?.interactions?.create_secret_stream_redactor();
        if (input.target === "host")
            throw new Error("SSH Workspace cannot execute on the Desktop host");
        if (!input.cmd.trim())
            throw new Error("cmd is required");
        if (this.sessions.size >= 64) {
            for (const [id, session] of this.sessions)
                if (session.exit_code !== null)
                    this.sessions.delete(id);
            if (this.sessions.size >= 64)
                throw new Error("SSH Workspace has too many active sessions");
        }
        await this.prepare(signal);
        const cwd = this.files.resolve_path(input.workdir || ".");
        if (!(await this.files.rpc<import("./types/Ssh.js").SshFileMetadata>("stat", { path: cwd }, { signal })).is_directory)
            throw new Error("Remote working directory is not a directory");
        signal.throwIfAborted();
        const payload = Buffer.from(JSON.stringify({ ...input, cwd, env: { ...this.env, ...input.env } })).toString("base64");
        const child = await this.connection.start(ssh_runtime_command('exec python3 -c "$1" "$2"', remote_shell_program, payload), { signal, persistent: execution_mode === "session" });
        const session: SshProcessSession = { execution_mode, cmd: input.cmd, started_at: Date.now(),
            owner: context ? { agent_id: context.agent_id, type: context.session_type, session_id: context.session_id } : undefined, id: `ssh_${crypto.randomUUID()}`, process: child, owner_context_id: context ? this.owner_id(context) : undefined, output: "", stdout: "", stderr: "", truncated: false, cumulative_output: "", cumulative_truncated: false, exit_code: null, cleanup: () => { } };
        this.sessions.set(session.id, session);
        const stdout_decoder = new StringDecoder("utf8");
        const stderr_decoder = new StringDecoder("utf8");
        let redaction_failed = false;
        const append = (text: string, stream: "stdout" | "stderr", final = false) => {
            if (redaction_failed) return;
            try {
                const redactor = stream === "stdout" ? stdout_redactor : stderr_redactor;
                const safe = redactor ? (final ? redactor.write(text) + redactor.end() : redactor.write(text)) : text;
                if (session[stream].length + safe.length > 256000) session.truncated = true;
                session[stream] = (session[stream] + safe).slice(-256000);
                session.output += safe;
                session.cumulative_output += safe;
                if (session.cumulative_output.length > 256000) { session.cumulative_output = session.cumulative_output.slice(-256000); session.cumulative_truncated = true; }
                if (session.output.length > 256000) { session.output = session.output.slice(-256000); session.truncated = true; }
            } catch {
                redaction_failed = true;
                session.output = "";
                session.stdout = "";
                session.stderr = "";
                session.cumulative_output = "";
                session.cumulative_truncated = true;
                session.error = "SSH output redaction failed; output was suppressed and process termination requested";
                child.kill("SIGKILL");
            }
        };
        child.stdout.on("data", (chunk: Buffer) => append(stdout_decoder.write(chunk), "stdout"));
        child.stderr.on("data", (chunk: Buffer) => append(stderr_decoder.write(chunk), "stderr"));
        session.cleanup = () => { append(stdout_decoder.end(), "stdout", true); append(stderr_decoder.end(), "stderr", true); };
        child.stdin.on("error", (error) => { session.error = `${error.message}; input may have been submitted. Inspect remote state before retrying.`; });
        child.on("error", (error) => { session.error = error.message; });
        child.once("close", (code) => {
            session.exit_code = code ?? 255;
            session.cleanup();
            if (code === null || code === 255) session.error ??= `${this.connection.channel_error(session.stderr, code)}. Command result may be unknown. It was not replayed.`;
        });
        if (signal.aborted) {
            session.error = "SSH command cancelled after possible submission; inspect remote state before retrying. It was not replayed.";
            await this.stop_session(session);
        }
        return session;
    }
    /** 关闭单通道并等输出排空；不触及共享主连接。 */
    private async stop_session(session: SshProcessSession): Promise<void> {
        if (session.exit_code !== null) return;
        await new Promise<void>(resolve => { session.process.once("close", () => resolve()); session.process.kill("SIGKILL"); });
    }
    /** 命令已提交后的超时/取消保留部分输出及结果未知提示。 */
    private async finish_command(session: SshProcessSession, signal: AbortSignal): Promise<void> {
        const abort = () => {
            session.error ??= `${String(signal.reason)}; command may have been submitted and its result may be unknown. Inspect before retrying. It was not replayed.`;
            session.process.kill("SIGKILL");
        };
        signal.addEventListener("abort", abort, { once: true });
        if (signal.aborted) abort();
        try {
            if (session.exit_code === null) await new Promise<void>(resolve => session.process.once("close", () => resolve()));
        } finally { signal.removeEventListener("abort", abort); }
    }
    /** 只等待下一块输出或退出；计时器与监听在任何完成分支释放。 */
    private async wait_output(session: SshProcessSession, wait_ms: number, signal?: AbortSignal): Promise<void> {
        signal?.throwIfAborted();
        if (session.exit_code !== null || wait_ms <= 0)
            return;
        await new Promise<void>((resolve, reject) => {
            const abort = () => { reject(signal?.reason); finish(); };
            const finish = () => {
                clearTimeout(timer);
                signal?.removeEventListener("abort", abort);
                session.process.stdout.removeListener("data", finish);
                session.process.stderr.removeListener("data", finish);
                session.process.removeListener("close", finish);
                resolve();
            };
            const timer = setTimeout(finish, wait_ms);
            signal?.addEventListener("abort", abort, { once: true });
            session.process.stdout.once("data", finish);
            session.process.stderr.once("data", finish);
            session.process.once("close", finish);
        });
    }
    private snapshot(session: SshProcessSession, max_output_tokens = 4000, consume = true) {
        const limit = Math.max(1, Math.min(max_output_tokens, 32000)) * 4;
        const output = session.output.slice(0, limit);
        if (consume) session.output = session.output.slice(output.length);
        return { ...(session.execution_mode === "exec" ? { stdout: session.stdout.slice(-limit), stderr: session.stderr.slice(-limit) } : {}), success: !session.error && (session.exit_code === null || session.exit_code === 0), shell_id: session.id, status: session.exit_code === null ? "running" : session.exit_code === 0 ? "completed" : "failed", execution_backend: "ssh", isolation: "remote_user", exit_code: session.exit_code, output, truncated: session.truncated || session.output.length > 0, ...(session.error ? { error: session.error } : session.exit_code !== null && session.exit_code !== 0 ? { error: `SSH command exited with code ${session.exit_code}` } : {}) };
    }
    /** 适配既有 Shell SDK 入口；结果明确标记 ssh 后端，始终使用远程用户权限。 */
    async run_sandbox_command(input: WorkspaceShellSandboxCommandInput): Promise<WorkspaceShellSandboxCommandResult> {
        const scope = new SshOperation(60000, this.lifetime.signal);
        let session: SshProcessSession | undefined;
        try {
            session = await this.start({ cmd: input.cmd, workdir: input.cwd, shell: input.shell_path, login: input.login, env: input.env, terminal: input.terminal, cols: input.cols, rows: input.rows }, "exec", undefined, scope.signal);
            await this.finish_command(session, scope.signal);
            if (session.error || session.exit_code !== 0)
                throw new SshTransportError(session.error || session.output || `SSH command exited with code ${session.exit_code}`, session.stdout, session.stderr, Boolean(session.error));
            if (session.truncated)
                throw new Error("SSH command output exceeded the bounded SDK output buffer; use shell sessions for incremental reads");
            const process = session.process;
            const completed = session;
            return { stdout: session.stdout, stderr: session.stderr, exit_code: session.exit_code, spawn: { backend: "ssh", cwd: this.files.resolve_path(input.cwd), child: {
                        get writable() { return process.stdin.writable; },
                        on_data: (callback) => { process.stdout.on("data", callback); process.stderr.on("data", callback); },
                        on_exit: (callback) => { if (completed.exit_code !== null)
                            callback(completed.exit_code);
                        else
                            process.once("close", (code) => callback(code ?? 255)); },
                        on_error: (callback) => { process.on("error", callback); },
                        write: async (chars) => { await new Promise<void>((resolve, reject) => process.stdin.write(chars, (error) => error ? reject(error) : resolve())); },
                        kill: () => { process.kill("SIGKILL"); },
                    } } };
        }
        finally {
            scope.dispose();
            if (session) this.sessions.delete(session.id);
        }
    }
    async dispose(): Promise<void> {
        this.lifetime.abort(new Error("SSH Shell has been disposed"));
        await Promise.all([...this.sessions.values()].map(session => this.stop_session(session)));
        this.sessions.clear();
    }
}
