/**
 * 收件箱首页和详情标签分别读取当前页和指定事项，在途失效合并重读。
 * 选择、草稿和响应进度只由各自的详情标签持有。
 */
import type { BlockActionGateway, BlockRendererUi } from "@downcity/city/block/react";
import type { InboxEntry, InboxState } from "../types/Inbox.js";
import type { NotificationListResult, NotificationUpdateResult } from "../types/NotificationRenderer.js";

/** 当前页的导航和全范围批量操作依据由 City 一并交付。 */
interface InboxPage extends NotificationListResult {
  /** 继续当前筛选的游标，末页为空。 */
  next: string | null;
  /** 普通通知事务版本，批量操作时核对。 */
  storage_revision: number;
  /** 所有已读普通更新数量，不局限于本页。 */
  read_count: number;
}

/** 只缓存公开快照和界面状态，不拥有业务状态与执行生命周期。 */
export class InboxStore {
  /** 宿主已有全局订阅时，由宿主驱动快照读取，标签仅提供操作网关。 */
  constructor(private readonly read_snapshot?: () => Promise<NotificationListResult>, private readonly entry_key?: string) {}

  private cursors: string[] = [];
  private filter = "all";
  private get page() {
    const cursor = this.cursors.at(-1);
    return { filter: this.filter, ...(cursor ? { cursor } : {}), ...(this.entry_key ? { entry_key: this.entry_key } : {}) };
  }
  get current_filter() { return this.filter; }
  get can_go_back() { return this.cursors.length > 0; }
  get current_page() { return this.state.data as InboxPage | undefined; }

  /** 切换查询后旧请求即失效；保留按键游标，不依赖易变的行号。 */
  navigate(direction: "next" | "previous" | "filter", filter = this.filter) {
    if (direction === "next" && this.current_page?.next) this.cursors.push(this.current_page.next);
    else if (direction === "previous" && this.cursors.length) this.cursors.pop();
    else if (direction === "filter") { this.filter = filter; this.cursors = []; }
    else return;
    this.generation++;
    this.patch({ data: undefined, loading: true, error: "" });
    void this.refresh();
  }

  private state: InboxState = { loading: true, error: "" };
  private readonly listeners = new Set<() => void>();
  private readonly gateways = new Map<symbol, BlockActionGateway>();
  private refresh_pending = false;
  private in_flight?: Promise<void>;
  private generation = 0;
  // 跨实例的修订号不可比较，使用本地请求顺序拦截旧实例迟到的响应。
  private sequence = 0;
  private accepted_sequence = 0;
  private ui_revision?: number;

  readonly get_snapshot = (): InboxState => this.state;
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  /** 每个插槽借用同一数据源，离开最后一个插槽才释放刷新。 */
  attach(gateway: BlockActionGateway): () => void {
    const key = Symbol();
    this.gateways.set(key, gateway);
    return () => {
      this.gateways.delete(key);
      if (!this.read_snapshot && !this.gateways.size) {
        this.refresh_pending = false;
        this.generation += 1;
        this.ui_revision = undefined;
      }
    };
  }

  /** 同一次宿主刷新会通知每个已挂载的标签，只由第一个消费者触发重读。 */
  invalidate(revision: number): void {
    if (this.read_snapshot || revision === this.ui_revision) return;
    this.ui_revision = revision;
    void this.refresh();
  }

  /** 请求不重叠；后台失败保留当前内容，首次失败也结束占位。 */
  refresh = async (): Promise<void> => {
    if (this.in_flight) { this.refresh_pending = true; return await this.in_flight; }
    const gateway = this.gateways.values().next().value;
    if (!gateway && !this.read_snapshot) return;
    const generation = this.generation;
    const sequence = ++this.sequence;
    const operation = (async () => {
      try {
        const received = this.read_snapshot ? await this.read_snapshot() : await gateway!.invoke<InboxPage>("interaction.page", this.page);
        if (generation !== this.generation || this.refresh_pending) return;
        this.receive(received, sequence);
      } catch (error) {
        if (generation === this.generation && sequence >= this.accepted_sequence && !this.refresh_pending) this.patch({ loading: false, error: error instanceof Error ? error.message : String(error) });
      }
    })();
    this.in_flight = operation;
    try { await operation; } finally {
      if (this.in_flight === operation) this.in_flight = undefined;
      if (this.refresh_pending && (this.read_snapshot || this.gateways.size)) { this.refresh_pending = false; void this.refresh(); }
    }
  };

  /** 单条更新按打开时的版本核对；响应只返回当前页，不能覆盖已切换的筛选。 */
  private async mutate(action: string, input: Record<string, string | number | { notification_id: string; created_at: number }>) {
    const gateway = this.gateways.values().next().value;
    if (!gateway) return;
    const generation = this.generation;
    const sequence = ++this.sequence;
    const result = await gateway.invoke<NotificationUpdateResult>(action, { ...input, page: this.page });
    if (generation === this.generation) this.receive(result.snapshot, sequence);
  }

  async mark_read(notification_id: string, created_at: number): Promise<void> {
    await this.mutate("interaction.update", { operation: "read", update: { notification_id, created_at } });
  }

  /** 批量范围在服务端按当前事务版本固定，未加载的页也在范围内。 */
  async update_notifications(operation: "read" | "clear" | "clear_read", entry?: InboxEntry): Promise<void> {
    if (this.state.update_action || !this.current_page || (!entry?.update && operation === "clear")) return;
    const { storage_revision } = this.current_page;
    this.patch({ update_action: entry?.key ?? operation, update_error: "" });
    try {
      if (entry?.update) {
        const { notification_id, created_at } = entry.update;
        await this.mutate("interaction.update", { operation, update: { notification_id, created_at } });
      } else await this.mutate("interaction.bulk", { operation, storage_revision });
    } catch (error) {
      this.patch({ update_error: error instanceof Error ? error.message : String(error) });
    } finally { this.patch({ update_action: undefined }); }
  }

  /** 整体接收 Block 快照，列表、组成和数字始终来自同一版本。 */
  private receive(data: NotificationListResult, sequence: number): void {
    const previous = this.state.data;
    if (previous) {
      const same_instance = ("instance_id" in previous ? previous.instance_id : undefined)
        === ("instance_id" in data ? data.instance_id : undefined);
      if (same_instance ? data.revision < previous.revision : sequence < this.accepted_sequence) return;
    }
    this.accepted_sequence = Math.max(sequence, this.accepted_sequence);
    if (this.can_go_back && !data.items.length) { this.navigate("previous"); return; }
    this.patch({ data, loading: false, error: "" });
  }

  private patch(change: Partial<InboxState>): void {
    this.state = { ...this.state, ...change };
    for (const listener of this.listeners) listener();
  }
}

/** 每个详情实例独享；只记录响应阶段，输入内容始终留在宿主表单。 */
export class InboxResponse {
  private phase: "idle" | "dirty" | "submitting" | "handled" = "idle";
  private confirmation?: Promise<boolean>;
  private readonly listeners = new Set<() => void>();

  readonly get_snapshot = () => this.phase;
  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  /** 表单事件只标记已有输入，不捕获事件或字段值。 */
  readonly dirty = (): void => {
    if (this.phase === "idle") this.set_phase("dirty");
  };

  /** 同步阻止重复提交，审批按钮发起的提交失败后也保留关闭保护。 */
  async submit(send: () => Promise<void>): Promise<void> {
    if (this.phase === "submitting") throw new Error("正在提交，请稍候。");
    if (this.phase === "handled") throw new Error("这个请求已处理。");
    this.set_phase("submitting");
    try {
      await send();
      this.set_phase("handled");
    } catch (error) {
      this.set_phase("dirty");
      throw error;
    }
  }

  /** 仅在关闭当前标签时确认。由实际卸载清除草稿，避免整批关闭被取消时失去保护。 */
  can_close(ui: Pick<BlockRendererUi, "confirm">): boolean | Promise<boolean> {
    if (this.phase === "submitting") return false;
    if (this.phase !== "dirty") return true;
    return this.confirmation ??= ui.confirm({ title: "放弃未提交的回答？", description: "关闭后将清除当前填写的内容。", action: "放弃并关闭" })
      .then((confirmed) => confirmed && this.phase !== "submitting")
      .finally(() => { this.confirmation = undefined; });
  }

  private set_phase(phase: InboxResponse["phase"]): void {
    this.phase = phase;
    for (const listener of this.listeners) listener();
  }
}
