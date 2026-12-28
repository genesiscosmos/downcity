/**
 * 本机 City 核心启动的单一 attempt 边界。
 *
 * 窗口可等待 settled() 后展示失败，运行时入口必须经过 ready()/run()。
 * 启动与资源写入使用同一协调器；已接受操作的重入沿用原上下文，避免等待自身。
 * 上下文只在操作存续期间有效，不会把退出通行权传给后续后台任务。
 */
import type { ResourceService } from "../resources/ResourceService.js";
import { AsyncLocalStorage } from "node:async_hooks";

/** 回滚不完整时保留启动原因及清理原因，并禁止再创建一轮资源。 */
export class StartupRollbackError extends AggregateError {
  constructor(startup_error: unknown, cleanup_errors: readonly unknown[]) {
    super([startup_error, ...cleanup_errors], "City startup failed and rollback was incomplete", { cause: startup_error });
  }
}

/** 每个 attempt 独占的逆序释放栈；已存在资源不应登记到这里。 */
export class StartupResources {
  /** 与实际取得资源顺序一致，回滚时逐个逆序释放。 */
  private readonly releases: Array<() => Promise<unknown> | unknown> = [];

  /** 必须在可能失败的登记前记录候选资源，避免部分登记泄漏。 */
  defer(release: () => Promise<unknown> | unknown): void { this.releases.push(release); }

  /** 所有清理均会尝试；任一清理失败都会阻止后续 attempt。 */
  async rollback(startup_error: unknown): Promise<never> {
    const errors: unknown[] = [];
    for (const release of this.releases.reverse()) {
      try { await release(); } catch (error) { errors.push(error); }
    }
    if (errors.length) throw new StartupRollbackError(startup_error, errors);
    throw startup_error;
  }
}

/** 只保存当前核心 attempt；Block 与实体的状态仍由 City 持有。 */
export class StartupGate {
  /** 同步发布的新 attempt，所有后续运行时调用均等待它。 */
  private current: Promise<void> = Promise.resolve();
  /** 首次构造与失败重试之外不再装配成功实体。 */
  private state: "idle" | "starting" | "ready" | "failed" = "idle";
  /** 保留原始抛出值，业务等待不会被替换成展示用字符串。 */
  private error: unknown;
  /** 关闭后新调用立即失败，已经接受的重入继续结算。 */
  private closing = false;
  /** 已接受的外部资源调用；关闭必须等其业务写入结算。 */
  private readonly operations = new Set<Promise<unknown>>();
  /** 当前操作的重入权限，在操作结束时同步失效。 */
  private readonly ownership = new AsyncLocalStorage<{ /** 仅操作尚在结算时有效。 */ active: boolean }>();

  constructor(
    /** 由宿主把核心装配放入资源协调器。 */
    private readonly initialize: () => Promise<void>,
  ) {}

  /** 首次启动和失败重试共用一次在途 attempt；成功与回滚失败均不重装。 */
  retry(): Promise<void> {
    this.assert_open();
    if (this.state === "starting" || this.state === "ready") return this.current;
    if (this.error instanceof StartupRollbackError) return Promise.reject(this.error);
    this.state = "starting";
    this.error = undefined;
    this.current = Promise.resolve().then(() => this.with_ownership(this.initialize)).then(
      () => { this.state = "ready"; },
      (error: unknown) => { this.error = error; this.state = "failed"; throw error; },
    );
    // 首次自动启动没有业务调用者；仍保留原 Promise 的拒绝供 ready/retry 传播。
    void this.current.catch(() => undefined);
    return this.current;
  }

  /** 仅用于窗口与失败查询；等当前 attempt 结算后允许展示静态目录。 */
  async settled(): Promise<void> { await this.current.catch(() => undefined); }

  /** 运行时就绪或原始启动失败；重入不等待自身启动/资源操作。 */
  async ready(): Promise<void> {
    if (this.ownership.getStore()?.active) return;
    this.assert_open();
    const attempt = this.current;
    await attempt;
    this.assert_open();
    if (attempt !== this.current) await this.ready();
  }

  /** 资源入口在等待核心以后取得操作上下文，允许配置回调重入。 */
  async run<T>(operation: () => Promise<T> | T): Promise<T> {
    if (this.ownership.getStore()?.active) return await operation();
    this.assert_open();
    const pending = (async () => {
      await this.ready();
      this.assert_open();
      return await this.with_ownership(operation);
    })();
    this.operations.add(pending);
    try { return await pending; } finally { this.operations.delete(pending); }
  }

  /** 门禁关闭后等待本次已接受的业务，不在被管理的操作内部等待自己。 */
  async drain(): Promise<void> {
    if (this.ownership.getStore()?.active) throw new Error("Cannot drain startup operations from inside an operation");
    await Promise.allSettled([...this.operations]);
  }

  /** 静态目录无需等待运行时，但退出后同样拒绝新访问。 */
  assert_open(): void {
    if (this.closing && !this.ownership.getStore()?.active) throw new Error("Desktop City is closing");
  }

  /** 管理监听建立到宿主发布之间不能等待当前尝试，否则回滚等待 dispatch 会自锁。 */
  assert_ready_now(): void {
    this.assert_open();
    if (this.state !== "ready") throw this.error ?? new Error("Desktop City is starting");
  }

  /** 同步关闭门禁；结算与实际释放由生命周期所有者负责。 */
  begin_shutdown(): void { this.closing = true; }

  /** 当前原始核心错误，用于宿主合并展示投影。 */
  failure(): unknown { return this.error; }

  /** 区分抛出 undefined 等原始失败与没有失败。 */
  failed(): boolean { return this.state === "failed"; }

  private async with_ownership<T>(operation: () => Promise<T> | T): Promise<T> {
    const scope = { active: true };
    return await this.ownership.run(scope, async () => {
      try { return await operation(); } finally { scope.active = false; }
    });
  }
}


/** 资源入口均为业务 Promise；dispose 是组合根同步释放入口，不经过业务门禁。 */
export function guard_local_resources(resources: ResourceService, gate: StartupGate): ResourceService {
  const methods = new WeakMap<object, object>();
  const wrap = <Value extends object>(target: Value): Value => {
    const existing = methods.get(target);
    if (existing) return existing as Value;
    const functions = new Map<PropertyKey, unknown>();
    const proxy = new Proxy(target, {
      get(object, key) {
        const value = Reflect.get(object, key, object);
        if (typeof value !== "function") return value;
        if (functions.has(key)) return functions.get(key);
        const callable = key === "dispose"
          ? value.bind(object)
          : (...args: unknown[]) => gate.run(() => Reflect.apply(value, object, args));
        functions.set(key, callable);
        return callable;
      },
    });
    methods.set(target, proxy);
    return proxy;
  };
  // 唯一资源实例继续持有实际领域对象，代理只约束公开调用边界。
  return new Proxy(resources, {
    get(object, key) {
      if (key === "agents" || key === "workspaces" || key === "sessions" || key === "config") return wrap(object[key]);
      return Reflect.get(wrap(object), key);
    },
  });
}
