/**
 * SDK 请求级 Block 执行器：保存函数、按 call_id 去重、取消与提交结果。
 * 每次 Prompt 独立创建，Turn 终态后释放，不暴露绑定接口。
 */
import { describe_prompt_blocks, execute_prompt_block, snapshot_prompt_blocks } from "@downcity/agent/browser";
import type { PromptBlock, PromptBlockEvent, PromptBlockResult } from "@downcity/type";
import type { PromptBlockChannel } from "@/types/remote/PromptBlockTransport.js";

/** 单次 Prompt 的调用方执行注册。 */
export class PromptBlockExecution {
  readonly blocks: readonly PromptBlock[];
  readonly descriptors;
  private channel: PromptBlockChannel | undefined;
  private closed = false;
  private readonly controllers = new Map<string, AbortController>();
  private readonly results = new Map<string, Promise<PromptBlockResult>>();
  private readonly buffered: PromptBlockEvent[] = [];
  private readonly signal_cleanups: (() => void)[] = [];

  constructor(blocks: readonly PromptBlock[]) {
    this.blocks = snapshot_prompt_blocks(blocks);
    this.descriptors = describe_prompt_blocks(this.blocks);
    for (const block of this.blocks) block.abort_signal?.throwIfAborted();
    for (const block of this.blocks) {
      const abort = () => { void this.close().catch(() => {}); };
      block.abort_signal?.addEventListener("abort", abort, { once: true });
      this.signal_cleanups.push(() => block.abort_signal?.removeEventListener("abort", abort));
    }
  }

  /** 通道 ready 后装配；缓冲建立期间到达的事件。 */
  attach(channel: PromptBlockChannel): void {
    this.channel = channel;
    if (this.closed) { void channel.close().catch(() => {}); throw new Error("Caller Block unavailable"); }
    for (const event of this.buffered.splice(0)) this.on_event(event);
  }

  /** 事件处理不得阻塞事件流，结果提交与下一事件接收并行。 */
  on_event(event: PromptBlockEvent): void {
    if (this.closed) return;
    if (!this.channel) { this.buffered.push(event); return; }
    if (event.type === "cancel") {
      this.controllers.get(event.call_id)?.abort(new Error("Block execution cancelled"));
      return;
    }
    const call = event.call;
    let operation = this.results.get(call.call_id);
    if (!operation) {
      const controller = new AbortController();
      this.controllers.set(call.call_id, controller);
      operation = (async (): Promise<PromptBlockResult> => {
        try {
          const block = this.blocks.find((item) => item.name === call.block_name);
          if (!block) throw new Error(`Unknown caller Block: ${call.block_name}`);
          const output = await execute_prompt_block(block, call.action_name, call.input, {
            agent_id: call.agent_id, session_id: call.session_id, turn_id: call.turn_id,
            tool_call_id: call.tool_call_id, call_id: call.call_id, abort_signal: controller.signal,
          });
          return { call_id: call.call_id, output };
        } catch (error) {
          return { call_id: call.call_id, error: (error instanceof Error ? error.message : String(error)).slice(0, 16000) };
        } finally { this.controllers.delete(call.call_id); }
      })();
      this.results.set(call.call_id, operation);
    }
    void operation.then(async (result) => {
      if (!this.closed) await this.channel!.result(result);
    }).catch(() => { void this.close(); });
  }

  /** 取消所有在途 Action，释放缓存与网络订阅。 */
  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    for (const cleanup of this.signal_cleanups.splice(0)) cleanup();
    for (const controller of this.controllers.values()) controller.abort(new Error("Prompt Block execution closed"));
    this.controllers.clear();
    this.results.clear();
    this.buffered.length = 0;
    await this.channel?.close();
  }
}
