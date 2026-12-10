/**
 * SSH 操作的总期限和可取消等待。期限从入口开始，覆盖准备、排队、握手和执行。
 * 等待者取消只结束自己的等待；共享资源由资源所有者决定何时释放。
 */
export class SshOperation {
    readonly signal: AbortSignal;
    private readonly controller = new AbortController();
    private readonly timer: ReturnType<typeof setTimeout>;
    private readonly abort = () => this.controller.abort(this.parent?.reason ?? new Error("SSH operation cancelled"));
    constructor(timeout_ms: number, private readonly parent?: AbortSignal) {
        this.signal = this.controller.signal;
        this.timer = setTimeout(() => this.controller.abort(new Error("SSH operation timed out")), timeout_ms);
        parent?.addEventListener("abort", this.abort, { once: true });
        if (parent?.aborted) this.abort();
    }
    dispose(): void {
        clearTimeout(this.timer);
        this.parent?.removeEventListener("abort", this.abort);
    }
}
/** 等待已有工作，不把单个等待者的取消传播给共享 Promise。 */
export async function wait_ssh<T>(pending: Promise<T>, signal?: AbortSignal): Promise<T> {
    signal?.throwIfAborted();
    if (!signal) return await pending;
    return await new Promise<T>((resolve, reject) => {
        const abort = () => { signal.removeEventListener("abort", abort); reject(signal.reason); };
        signal.addEventListener("abort", abort, { once: true });
        pending.then(value => { signal.removeEventListener("abort", abort); resolve(value); }, error => { signal.removeEventListener("abort", abort); reject(error); });
        if (signal.aborted) abort();
    });
}
