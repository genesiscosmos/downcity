/**
 * 每个 Session 独有的主动维护冷却。失败和无收益后等待至少 5% 的输入增长；
 * 模型、窗口或派生代次变化时重新评估。手动和硬恢复始终有各自的尝试机会。
 */
export class ContextCooldown {
  private key = "";
  private threshold = 0;
  private skipped = 0;

  observe(generation: string, model_id: string, window: number | undefined, tokens: number): number {
    const key = JSON.stringify([generation, model_id, window]);
    if (this.key === key && tokens < this.threshold) return ++this.skipped;
    this.key = key;
    this.threshold = tokens + Math.ceil(tokens * 0.05);
    this.skipped = 0;
    return 0;
  }
}
