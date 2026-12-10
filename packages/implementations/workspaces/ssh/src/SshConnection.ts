/**
 * 工作区独占的系统 OpenSSH 主连接；按需认证，各请求通过独立复用通道执行。
 * 主连接前台受应用监督，通道失败不回退独立认证、不重放命令，不安装远端服务。
 * 默认严格验证 known_hosts；登记时通过 askpass 只展示主机身份，精确确认后由 SSH 写入 known_hosts。
 * 密码、键盘交互及代理转发禁用，认证只使用系统配置和已有密钥/认证代理。
 */
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import os from "node:os";
import path from "node:path";
import type { SshHostChallenge, SshRequestOptions, SshChannelOptions, SshMaster, SshChannelWaiter } from "./types/Ssh.js";
import { SshOperation, wait_ssh } from "./SshOperation.js";
/** POSIX shell 单参数编码；源码与参数始终分开处理。 */
export function quote_posix(value: string): string {
    if (value.includes("\0"))
        throw new Error("NUL is not allowed in SSH arguments");
    return `'${value.replaceAll("'", `'"'"'`)}'`;
}
/** 校验连接目标，阻止 OpenSSH 选项注入。 */
export function normalize_ssh_host(value: string): string {
    const host = String(value || "").trim();
    if (!host || host.startsWith("-") || !/^[a-zA-Z0-9_@.:[\]%-]+$/u.test(host))
        throw new Error("SSH host must be a Host alias or user@host without whitespace");
    return host;
}
/** 未知主机必须由可信 UI 明确确认；普通执行不得自动接受。 */
export class SshHostKeyError extends Error {
    constructor(readonly challenge: SshHostChallenge) { super(challenge.prompt); this.name = "SshHostKeyError"; }
}
/** 传输失败保留输出和是否可能已提交的语义，供 SDK 调用者检查。 */
export class SshTransportError extends Error {
    constructor(message: string, readonly stdout = "", readonly stderr = "", readonly result_unknown = false) {
        super(message); this.name = "SshTransportError";
    }
}
/** 持有唯一主连接、容量队列和独立通道，并闭合全部资源生命周期。 */
export class SshConnection {
    readonly host: string;
    private readonly processes = new Set<ChildProcessWithoutNullStreams>();
    private readonly masters = new Set<SshMaster>();
    private readonly cleanups = new Set<Promise<void>>();
    private readonly waiters: SshChannelWaiter[] = [];
    private readonly lifetime = new AbortController();
    private master?: SshMaster;
    private connecting?: Promise<SshMaster>;
    private connecting_controller?: AbortController;
    private connecting_users = 0;
    private active_channels = 0;
    private persistent_channels = 0;
    private disposed = false;
    private disposal?: Promise<void>;
    /** config_path 仅由只读浏览快照提供，不接受 Renderer 的本机路径。 */
    constructor(host: string, private readonly config_path?: string) { this.host = normalize_ssh_host(host); }
    /** 连接参数以命令行覆盖用户配置；不允许用户配置把主连接变成后台或远端命令。 */
    private arguments(checking = "yes", session_type = "default"): string[] {
        return [
            ...(this.config_path ? ["-F", this.config_path, "-o", "KnownHostsCommand=none"] : []),
            "-o", `StrictHostKeyChecking=${checking}`, "-o", `BatchMode=${checking === "ask" ? "no" : "yes"}`,
            "-o", "UpdateHostKeys=no", "-o", "VerifyHostKeyDNS=no",
            "-o", "PasswordAuthentication=no", "-o", "KbdInteractiveAuthentication=no", "-o", "NumberOfPasswordPrompts=0",
            "-o", "ForwardAgent=no", "-o", "ClearAllForwardings=yes", "-o", "PermitLocalCommand=no",
            "-o", "RemoteCommand=none", "-o", `SessionType=${session_type}`, "-o", "ForkAfterAuthentication=no",
            "-o", "ConnectTimeout=15", "-o", "ServerAliveInterval=15", "-o", "ServerAliveCountMax=2",
        ];
    }
    /** 总计八个通道，长期会话最多四个；每类按到达顺序分配，短请求始终有保留容量。 */
    private async acquire(persistent: boolean, signal: AbortSignal): Promise<() => void> {
        signal.throwIfAborted();
        return await new Promise<() => void>((resolve, reject) => {
            const abort = () => {
                const index = this.waiters.indexOf(waiter);
                if (index >= 0) this.waiters.splice(index, 1);
                waiter.cleanup();
                reject(signal.reason);
                this.drain();
            };
            const waiter: SshChannelWaiter = { persistent, resolve, reject, cleanup: () => signal.removeEventListener("abort", abort) };
            this.waiters.push(waiter);
            signal.addEventListener("abort", abort, { once: true });
            this.drain();
        });
    }
    private drain(): void {
        while (!this.disposed && this.active_channels < 8) {
            const index = this.waiters.findIndex(item => !item.persistent || this.persistent_channels < 4);
            if (index < 0) return;
            const waiter = this.waiters.splice(index, 1)[0]!;
            waiter.cleanup();
            this.active_channels++;
            if (waiter.persistent) this.persistent_channels++;
            let released = false;
            waiter.resolve(() => {
                if (released) return;
                released = true;
                this.active_channels--;
                if (waiter.persistent) this.persistent_channels--;
                this.drain();
            });
        }
    }
    /** 同时首次调用共享一个建连 Promise；取消一个等待者不会中断其他等待者。 */
    private async ensure_master(options: SshRequestOptions, signal: AbortSignal): Promise<SshMaster> {
        signal.throwIfAborted();
        if (this.master && !this.master.dead) return this.master;
        if (!this.connecting) {
            const controller = new AbortController();
            this.connecting_controller = controller;
            const pending = this.connect(options, AbortSignal.any([controller.signal, this.lifetime.signal]));
            this.connecting = pending;
            void pending.finally(() => {
                if (this.connecting === pending) {
                    this.connecting = undefined;
                    this.connecting_controller = undefined;
                }
            }).catch(() => {});
        }
        this.connecting_users++;
        try { return await wait_ssh(this.connecting, signal); }
        finally {
            this.connecting_users--;
            if (!this.connecting_users && !this.master) this.connecting_controller?.abort(new Error("SSH connection has no remaining callers"));
        }
    }
    /** socket 只在认证成功后出现，再用控制检查确认就绪，不发送远端命令。 */
    private async connect(options: SshRequestOptions, signal: AbortSignal): Promise<SshMaster> {
        const scope = new SshOperation(30000, signal);
        let directory: string | undefined;
        let master: SshMaster | undefined;
        let connected = false;
        let prompt_path: string | undefined;
        try {
            scope.signal.throwIfAborted();
            directory = await mkdtemp(path.join(process.platform === "win32" ? os.tmpdir() : "/tmp", "dc-ssh-"));
            const socket_path = path.join(directory, "s");
            if (Buffer.byteLength(socket_path) > 100) throw new Error("SSH control socket path exceeds the platform limit");
            const extra_env: Record<string, string> = {};
            if (options.discover_host) {
                prompt_path = path.join(directory, "prompt");
                const helper_path = path.join(directory, "askpass");
                await writeFile(helper_path, '#!/bin/sh\nprintf "%s" "$1" > "$DOWNCITY_SSH_PROMPT_PATH"\nif [ -n "$DOWNCITY_SSH_CONFIRMED_PROMPT" ] && [ "$1" = "$DOWNCITY_SSH_CONFIRMED_PROMPT" ]; then printf "yes\\n"; else printf "no\\n"; fi\n', { mode: 0o700 });
                Object.assign(extra_env, { SSH_ASKPASS: helper_path, SSH_ASKPASS_REQUIRE: "force", DISPLAY: "downcity:0", DOWNCITY_SSH_PROMPT_PATH: prompt_path, DOWNCITY_SSH_CONFIRMED_PROMPT: options.confirmed_prompt || "" });
            }
            scope.signal.throwIfAborted();
            const child = spawn("ssh", [...this.arguments(options.discover_host ? "ask" : "yes", "none"), "-o", "ControlMaster=yes", "-o", "ControlPersist=no", "-S", socket_path, "-T", "--", this.host], { env: { ...process.env, LC_ALL: "C", ...extra_env }, stdio: "pipe" });
            const closed = new Promise<void>(resolve => child.once("close", () => resolve()));
            master = { directory, socket_path, process: child, closed, channels: new Set(), stderr: "", dead: false };
            const current = master;
            this.masters.add(current);
            child.stdout.resume();
            child.stderr.on("data", (chunk: Buffer) => { current.stderr = (current.stderr + chunk.toString()).slice(-16384); });
            child.on("error", error => { current.stderr = error.message; });
            child.stdin.on("error", () => {});
            child.once("close", () => {
                current.dead = true;
                if (this.master === current) this.master = undefined;
                for (const channel of current.channels) channel.kill("SIGKILL");
                if (!connected) return; // 建连失败时由 catch 先读取主机挑战，再清目录。
                const cleanup = rm(current.directory, { recursive: true, force: true }).then(() => { this.masters.delete(current); }).finally(() => { this.cleanups.delete(cleanup); });
                this.cleanups.add(cleanup);
                // 清理失败仍保留 master，dispose 会再次清理目录；后台不制造未处理拒绝。
                void cleanup.catch(() => {});
            });
            while (!current.dead) {
                scope.signal.throwIfAborted();
                if (await stat(socket_path).then(item => item.isSocket(), () => false)) {
                    await this.check(current, scope.signal);
                    scope.signal.throwIfAborted();
                    if (current.dead) break;
                    connected = true;
                    this.master = current;
                    return current;
                }
                await delay(25, undefined, { signal: scope.signal });
            }
            const prompt = prompt_path ? await readFile(prompt_path, "utf8").catch(() => "") : "";
            if (prompt && prompt !== options.confirmed_prompt && /SHA256:/u.test(prompt) && /authenticity|fingerprint/iu.test(prompt)) throw new SshHostKeyError({ host: this.host, prompt });
            const failure_kind = /permission denied|authentication failed|no supported authentication/iu.test(current.stderr) ? "authentication" : "connection";
            throw new SshTransportError(`SSH ${failure_kind} failed: ${current.stderr.trim() || "master closed before readiness"}`, "", current.stderr);
        } catch (error) {
            if (master) {
                master.process.kill("SIGKILL");
                await master.closed;
                this.masters.delete(master);
            }
            if (directory) await rm(directory, { recursive: true, force: true });
            if (scope.signal.aborted) throw new SshTransportError(`SSH connection cancelled or timed out: ${String(scope.signal.reason)}`, "", master?.stderr);
            throw error;
        } finally { scope.dispose(); }
    }
    private async check(master: SshMaster, signal: AbortSignal): Promise<void> {
        await new Promise<void>((resolve, reject) => {
            const child = spawn("ssh", [...this.arguments(), "-S", master.socket_path, "-O", "check", "--", this.host], { stdio: "pipe", env: { ...process.env, LC_ALL: "C" } });
            let stderr = "";
            let failure: Error | undefined;
            const abort = () => child.kill("SIGKILL");
            signal.addEventListener("abort", abort, { once: true });
            child.stdout.resume();
            child.stderr.on("data", (chunk: Buffer) => { stderr = (stderr + chunk.toString()).slice(-16384); });
            child.on("error", error => { failure = error; });
            child.once("close", code => {
                signal.removeEventListener("abort", abort);
                if (signal.aborted) reject(signal.reason);
                else if (failure || code !== 0) reject(new SshTransportError(`SSH control check failed: ${failure?.message || stderr}`, "", stderr));
                else resolve();
            });
            child.stdin.end();
            if (signal.aborted) abort();
        });
    }
    /** 返回独立复用通道；关闭此进程只关闭该通道。信号只约束启动阶段。 */
    async start(command: string, options: SshChannelOptions = {}): Promise<ChildProcessWithoutNullStreams> {
        const scope = new SshOperation(options.timeout_ms ?? 30000, AbortSignal.any([this.lifetime.signal, ...(options.signal ? [options.signal] : [])]));
        let release: (() => void) | undefined;
        try {
            release = await this.acquire(options.persistent === true, scope.signal);
            const master = await this.ensure_master(options, scope.signal);
            scope.signal.throwIfAborted();
            if (master.dead) throw new SshTransportError("SSH master disconnected before channel submission");
            // OpenSSH 在 mux socket 消失时会尝试普通连接。强制失败代理阻断该回退，绝不重新认证或提交命令。
            const child = spawn("ssh", [...this.arguments(), "-o", "ControlMaster=no", "-o", "ProxyCommand=false", "-o", "ProxyJump=none", "-o", "ProxyUseFdpass=no", "-S", master.socket_path, "-T", "--", this.host, command], { env: { ...process.env, LC_ALL: "C" }, stdio: "pipe" });
            this.processes.add(child);
            master.channels.add(child);
            const release_channel = release;
            child.once("close", () => { this.processes.delete(child); master.channels.delete(child); release_channel(); });
            release = undefined;
            return child;
        } finally { release?.(); scope.dispose(); }
    }
    /** 执行一次请求；副作用请求失败永不重放，保留“结果未知”语义。 */
    async request(command: string, options: SshRequestOptions = {}): Promise<string> {
        const scope = new SshOperation(options.timeout_ms ?? 30000, options.signal);
        try {
            const child = await this.start(command, { ...options, signal: scope.signal });
            return await new Promise<string>((resolve, reject) => {
                const chunks: Buffer[] = [];
                let stderr = "";
                let bytes = 0;
                let failure: Error | undefined;
                let submitted = child.pid !== undefined;
                child.once("spawn", () => { submitted = true; });
                const stop = (error: Error) => { failure ??= error; child.kill("SIGKILL"); };
                const abort = () => stop(new Error(String(scope.signal.reason)));
                scope.signal.addEventListener("abort", abort, { once: true });
                child.stdout.on("data", (chunk: Buffer) => {
                    bytes += chunk.length;
                    if (bytes > (options.max_bytes ?? 90 * 1024 * 1024))
                        stop(new Error("SSH response exceeds output limit"));
                    else
                        chunks.push(chunk);
                });
                child.stderr.on("data", (chunk: Buffer) => { stderr = (stderr + chunk.toString()).slice(-16384); });
                child.stdin.on("error", () => { });
                child.on("error", (error) => { failure ??= error; });
                child.once("close", (code) => {
                    scope.signal.removeEventListener("abort", abort);
                    if (!failure && code === 0) {
                        resolve(Buffer.concat(chunks).toString("utf8"));
                        return;
                    }
                    const message = failure?.message || this.channel_error(stderr, code);
                    const unknown = options.mutation === true && submitted;
                    reject(new SshTransportError(unknown ? `${message}. Request may have been submitted; remote result may be unknown. Inspect before retrying; it was not replayed.` : message, Buffer.concat(chunks).toString("utf8"), stderr, unknown));
                });
                if (scope.signal.aborted) abort();
                else child.stdin.end(options.input);
            });
        }
        finally { scope.dispose(); }
    }
    /** MaxSessions 拒绝属于通道失败，不据此重连或重放。 */
    channel_error(stderr: string, code: number | null): string {
        if (/session request failed|administratively prohibited|open failed/iu.test(stderr)) return `SSH channel rejected (server MaxSessions or channel policy): ${stderr.trim()}`;
        return `SSH channel failed: ${stderr.trim() || `exit ${code}`}`;
    }
    /** 先停独立通道，再停前台主连接，最后清理全部私有 socket；幂等并等待正在建连的资源收口。 */
    dispose(): Promise<void> {
        if (this.disposal) return this.disposal;
        this.disposed = true;
        this.lifetime.abort(new Error("SSH Workspace has been disposed"));
        for (const waiter of this.waiters.splice(0)) { waiter.cleanup(); waiter.reject(new Error("SSH Workspace has been disposed")); }
        this.disposal = (async () => {
            await Promise.all([...this.processes].map(async child => {
                await new Promise<void>(resolve => { child.once("close", () => resolve()); child.kill("SIGKILL"); });
            }));
            await this.connecting?.catch(() => {});
            await Promise.all([...this.masters].map(async master => {
                master.process.kill("SIGKILL");
                await master.closed;
                await rm(master.directory, { recursive: true, force: true });
            }));
            await Promise.all([...this.cleanups]);
            this.master = undefined;
        })();
        return this.disposal;
    }
}
