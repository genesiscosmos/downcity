/** A logical response owns one ordered event stream across its inline and expanded views. */
import { reconcile_tree } from './reconcile';
import type { Command, ControlValue, Frame, IUIAction, IUIButtonAction, RenderFailure, WorkerReply } from './types';

export class IUISession {
  private worker?: Worker;
  private queue: Command[] = [];
  private timeout?: ReturnType<typeof setTimeout>;
  private callbacks = new Set<() => void>();
  private source = '';
  private streaming = true;
  private ready = false;
  private snapshot = { published_source: null as string | null, frame: null as Frame | null, failed: false, failure: null as RenderFailure | null, busy: false, submitting: false, rejected: false as false | 'submit' | 'button' };
  read = () => this.snapshot;
  subscribe = (callback: () => void) => {
    this.callbacks.add(callback);
    return () => { this.callbacks.delete(callback); };
  };
  private notify(patch: Partial<typeof this.snapshot>) {
    this.snapshot = { ...this.snapshot, ...patch };
    this.callbacks.forEach(callback => callback());
  }
  private stop() {
    clearTimeout(this.timeout);
    this.worker?.terminate();
    this.worker = undefined;
    this.ready = false;
    this.queue = [];
  }
  private fail = (failure: RenderFailure | null = null) => {
    this.stop();
    this.notify({ failed: true, failure, published_source: null, frame: null, busy: false });
  };
  dispose() {
    this.stop();
    this.callbacks.clear();
  }
  update(source: string, streaming: boolean, initial?: Record<string, unknown>) {
    if ((this.worker || this.snapshot.failed) && source === this.source && streaming === this.streaming) return;
    if (streaming && !source && !this.worker) return;
    // A crashed preview retries once with the final source, never once per token.
    if (this.snapshot.failed && streaming && this.streaming && source.startsWith(this.source)) return;
    if (!this.streaming && streaming && this.source.startsWith(source)) return;
    // Never transfer values between rewritten documents. Promotion of an exact prefix is safe.
    if (this.snapshot.failed || !source.startsWith(this.source) || !this.streaming) {
      this.stop();
      this.notify({ frame: null, published_source: null, failed: false, failure: null, busy: false, rejected: false });
    }
    this.source = source;
    this.streaming = streaming;
    const fresh = !this.worker;
    if (fresh) {
      try {
        const worker = new Worker(new URL('./iui-worker.js', import.meta.url), { type: 'module' });
        this.worker = worker;
        worker.onerror = () => { if (this.worker === worker) this.fail(); };
        worker.onmessage = ({ data }: MessageEvent<WorkerReply>) => {
          if (this.worker !== worker) return;
          clearTimeout(this.timeout);
          const command = this.queue.shift();
          if (!command || !data) return this.fail();
          this.ready = true;
          const formal = 'source' in command && !command.streaming;
          const busy = this.queue.length > 0;
          if (typeof data === 'string') {
            if (data === 'duplicate_key' || data === 'invalid_frame') {
              if (formal) return this.fail(data);
            } else if (formal) return this.fail();
            if (!busy) this.notify({ busy: false });
          } else {
            if (this.snapshot.frame) data.tree = reconcile_tree(this.snapshot.frame.tree, data.tree);
            // 只承认实际完成的发布命令；排队中的正式源码不能授权较早的预览。
            this.notify({ frame: data, busy, published_source: formal ? command.source : this.snapshot.published_source });
          }
          if (busy && this.worker === worker) this.send_next();
        };
      } catch { return this.fail(); }
    }
    this.enqueue({ source, streaming, initial: fresh ? initial : undefined });
  }
  private send_next() {
    // Interrupt even a stalled parser, loader or guest that never returns to the event loop.
    this.timeout = setTimeout(this.fail, this.ready ? 1500 : 8000);
    this.worker?.postMessage(this.queue[0]);
  }
  private enqueue(command: Command) {
    const last = this.queue.at(-1);
    if (this.queue.length > 1 && last && 'source' in last && 'source' in command) {
      this.queue[this.queue.length - 1] = command;
      return;
    }
    if (this.queue.length > 128) return this.fail();
    this.queue.push(command);
    if (this.queue.length === 1) {
      this.notify({ busy: true });
      this.send_next();
    }
  }
  change(id: string, value?: ControlValue) {
    if (this.worker && this.snapshot.frame && !this.snapshot.submitting) this.enqueue({ id, value });
  }
  async submit<T extends IUIAction | IUIButtonAction>(action: T, handler: (action: T) => unknown) {
    if (this.streaming || this.snapshot.published_source !== this.source || this.snapshot.busy || this.snapshot.submitting || !this.snapshot.frame || this.snapshot.frame.incomplete) return;
    this.notify({ submitting: true, rejected: false });
    try { await handler(action); }
    catch { this.notify({ rejected: 'power' in action ? 'button' : 'submit' }); }
    finally { this.notify({ submitting: false }); }
  }
}

// A short remount window bridges the preview/final part swap without retaining closed Workers.
const shared = new Map<string, { /** Active response. */ session: IUISession; /** Mounted surfaces. */ count: number; /** Deferred cleanup. */ timer?: ReturnType<typeof setTimeout> }>();
export function acquire_session(key: string) {
  const item = shared.get(key) ?? { session: new IUISession(), count: 0, timer: undefined };
  clearTimeout(item.timer);
  item.count++;
  shared.set(key, item);
  return { session: item.session, release() {
    if (--item.count === 0) item.timer = setTimeout(() => {
      shared.delete(key);
      item.session.dispose();
    }, 500);
  } };
}
