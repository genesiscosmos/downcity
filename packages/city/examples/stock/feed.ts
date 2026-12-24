/** 单独作为 index.ts 提交。示例地址和消息协议需替换为实际行情源。 */
import { Block, Event, action, event } from "@downcity/city/block";

type Quote = {
  /** 美元价格，以美分计。 */
  cents: number;
  /** 来源提供的单调递增序号。 */
  seq: number;
};

export default class Stock extends Block {
  private latest?: Quote;

  /** 最新 AAPL 成交价。 */
  @event() readonly changed = new Event<Quote>();

  initialize() {
    this.connect("wss://market.example.com/quotes", { symbol: "AAPL" }, async raw => {
      if (!raw || typeof raw !== "object" || !("symbol" in raw) || raw.symbol !== "AAPL" ||
          !("currency" in raw) || raw.currency !== "USD" ||
          !("seq" in raw) || typeof raw.seq !== "number" || !Number.isSafeInteger(raw.seq) ||
          raw.seq <= (this.latest?.seq ?? -1) || !("cents" in raw) || typeof raw.cents !== "number" ||
          !Number.isSafeInteger(raw.cents) || raw.cents < 0) return;
      this.latest = { cents: raw.cents, seq: raw.seq };
      await this.changed.emit(this.latest, { id: "aapl:" + raw.seq });
    });
  }

  /** 读取最近一次有效行情。 */
  @action({ access: "read" }) quote(): Quote {
    if (!this.latest) throw new Error("quote_not_ready");
    return this.latest;
  }
}
