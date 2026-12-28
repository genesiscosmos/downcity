/**
 * City 核心就绪后的后台装配。
 *
 * Block 的实例、状态与装卸始终归 City 所有；这里仅调度宿主启动工作，
 * 持有唯一结算 Promise，并在退出时阻止新的登记与会话恢复。
 */
import { setImmediate } from "node:timers/promises";
import { block_origin, type CityBlockRegistration, type BlockSnapshot } from "../../block/index.js";
import type { CityHost } from "../../index.js";
import { initialize_local_blocks } from "./BlockInitialization.js";
import { create_startup_timer, startup_error_details } from "./StartupWork.js";

/** 后台阶段使用的宿主能力，不持有第二份 Block 注册表。 */
type LocalBlockStartupInput = {
  /** 发行入口提供的注册项；重试不会重建已就绪的 Block。 */
  readonly registrations: readonly CityBlockRegistration[];
  /** 实例状态与装卸均由当前 City 的 Block 集合持有。 */
  readonly blocks: CityHost['blocks'];
  /** Block 状态变化后通知现有 Renderer 数据刷新通道。 */
  readonly changed: (block_id: string) => void;
  /** 全部初始 Block 结算后才允许恢复持久化工作。 */
  readonly resume: () => Promise<void>;
};

/** 退出与后台装配共用的唯一结算边界。 */
export class LocalBlockStartup {
  /** 停止后不再登记 Block 或恢复工作。 */
  private stopped = false;
  /** 在途启动或重试共享同一结算边界。 */
  private pending?: Promise<void>;
  /** 首次装配结束前，未登记的 Block 仍属于加载中。 */
  private settled = false;
  /** 重试沿用宿主端口，不拥有额外的 Block 实例。 */
  private input?: LocalBlockStartupInput;
  /** 加载或初始化失败的只读投影，成功重试后清除。 */
  private failures: BlockSnapshot[] = [];
  /** 未定位到单个 Block 的加载/工作恢复异常。 */
  private stage_error = "";
  /** 已成功恢复的工作无需因扩展重试而重复执行。 */
  private work_resumed = false;

  /** 供 catalog 在首次登记前投影加载状态。 */
  is_loading(): boolean { return !this.stopped && !this.settled; }

  /** 加载失败属于宿主投影，实例及生命周期状态仍归 City。 */
  snapshots(): BlockSnapshot[] { return this.failures.map((failure) => ({ ...failure })); }

  /** 使用已有启动失败查询入口报告后台故障，避免仅写日志。 */
  failure(): string {
    return [...this.failures.map((failure) => `${failure.name}: ${failure.last_error}`), this.stage_error].filter(Boolean).join("\n");
  }

  /** 首次后台启动观察异常，保留可查询且可重试的失败状态。 */
  start(input: LocalBlockStartupInput): Promise<void> {
    this.input = input;
    const operation = this.execute();
    void operation.catch(() => undefined);
    return operation;
  }

  /** 多个重试共享在途任务；已结算的成功项不重复初始化或恢复。 */
  retry(): Promise<void> {
    if (!this.input) return Promise.resolve();
    return this.execute();
  }

  /** 统一登记当前任务；异常不丢失，所有调用者共享同一结果。 */
  private execute(): Promise<void> {
    if (this.stopped) return Promise.reject(new Error("City is shutting down"));
    if (this.pending) return this.pending;
    const input = this.input!;
    this.settled = false;
    const operation = this.run(input).finally(() => {
      this.settled = true;
      if (this.pending === operation) this.pending = undefined;
      if (!this.stopped) input.changed("context");
    });
    this.pending = operation;
    void operation.catch((error: unknown) => {
      if (!this.stopped) console.error("Downcity City background startup failed\n" + startup_error_details(error));
    });
    return operation;
  }

  /** 禁止后续装配并立即送达取消；存储仍等待真实工作和清理结算。 */
  begin_shutdown(): void {
    this.stopped = true;
    this.input?.blocks.cancel_initialization();
  }

  /** 取消只表达终止意图，不能放弃未配合取消的初始化 Promise。 */
  async stop(): Promise<void> {
    this.begin_shutdown();
    await this.pending?.catch(() => undefined);
  }

  /** 按真实依赖顺序加载 Block，然后恢复工作；单个扩展失败由 City 保留状态。 */
  private async run(input: LocalBlockStartupInput): Promise<void> {
    await setImmediate();
    if (this.stopped) return;
    const stage_settled = create_startup_timer();
    this.stage_error = "";
    const { blocks, registrations } = input;
    const current_time = Date.now();
    this.failures = [];
    const ready_ids = new Set(blocks.snapshots().filter(item => item.status === "ready").map(item => item.name));
    try { await initialize_local_blocks({
      registrations,
      add: async (registration) => {
        if (this.stopped || ready_ids.has(registration.block.name)) return;
        const block_id = registration.block.name;
        const block_started_at = performance.now();
        if (blocks.snapshots().some((snapshot) => snapshot.name === block_id && snapshot.status === "cleanup_failed")) {
          await blocks.remove(block_id);
          if (this.stopped) return;
        }
        const pending = blocks.add(registration);
        input.changed(block_id);
        try { await pending; }
        finally {
          input.changed(block_id);
          console.info(`[startup] block:${block_id} settled in ${Math.round(performance.now() - block_started_at)}ms`);
        }
      },
      report_failure: (block_id, error) => {
        if (this.stopped) return;
        const registration = registrations.find(item => item.block.name === block_id);
        const origin = registration ? block_origin(registration.block) : { source: "host", execution: "host" } as const;
        this.failures.push({ ...origin, actions: [], events: [], name: block_id, title: block_id, description: "", status: "error",
          registered_at: current_time, updated_at: Date.now(), last_error: error_message(error) });
        console.error(`Downcity City Block initialize failed: ${block_id}\n${startup_error_details(error)}`);
      },
    }); } catch (error) { this.stage_error = error_message(error); throw error; }
    stage_settled("block initialization");
    if (this.stopped) return;
    if (!this.work_resumed) {
      try { await input.resume(); this.work_resumed = !this.stopped; }
      catch (error) { this.stage_error = error_message(error); }
    }
    stage_settled("work recovery");
    const failure = this.failure();
    if (failure) throw new Error(failure);
  }
}

/** 未知异常保留原始可展示原因。 */
function error_message(error: unknown): string { return startup_error_details(error); }
