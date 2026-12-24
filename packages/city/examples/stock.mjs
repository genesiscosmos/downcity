/** 股票报价工程。示例域名仅供离线预览，价格单位为美分，跌幅使用正基点。 */
export const project = {
  name: "stock",
  files: { "index.ts": `export const title = "Stock"
export const description = "Delayed USD quotes and updates"
export const actions = {
  quote: {
    access: "read", description: "Get the latest USD quote",
    input: { symbol: "string" },
    output: { symbol: "string", cents: "nonnegative_integer", time: "string" },
    http: { url: "https://market.example.com/quote" },
    async execute({ input, context }) {
      const row = await context.http.get()
      if (row.symbol !== input.symbol || row.currency !== "USD") throw Error("unexpected quote")
      return { success: true, data: { symbol: row.symbol, cents: row.cents, time: row.time } }
    }
  }
}
export const events = {
  quote_changed: {
    description: "A new USD quote",
    websocket: { url: "wss://market.example.com/quotes" },
    input: { symbol: "string" },
    output: { symbol: "string", cents: "nonnegative_integer", drop_bps: "integer", time: "string",
      has_previous: "boolean", previous_bps: "integer" },
    subscribe({ input }) {
      return { type: "subscribe", symbol: input.symbol }
    },
    receive({ input, message, state }) {
      const { symbol, currency, day, seq, cents, drop_bps, time } = message
      if (symbol !== input.symbol || currency !== "USD") return
      if (typeof day !== "string" || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(day) ||
          !Number.isSafeInteger(seq) || seq < 0) throw Error("invalid quote position")
      if (state && (day < state.day || (day === state.day && seq <= state.seq))) return
      const has_previous = state !== null && day === state.day && seq === state.seq + 1
      const previous_bps = has_previous ? state.drop_bps : 0
      return {
        state: { day, seq, drop_bps },
        event: { id: message.id, fields: { symbol, cents, drop_bps, time, has_previous, previous_bps } }
      }
    }
  }
}` },
};
export const inputs = { quote: { symbol: "AAPL" } };
const quote = { id: "aapl-2", day: "2026-01-02", seq: 2, symbol: "AAPL", currency: "USD", cents: 19000, drop_bps: 500, time: "2026-01-02T15:30:00Z" };
export const samples = {
  "http.quote": quote,
  "websocket.quote_changed": { input: inputs.quote, messages: [
    { ...quote, id: "aapl-1", seq: 1, cents: 19040, drop_bps: 480, time: "2026-01-02T15:29:00Z" }, quote
  ] },
};

/** 固定工程版本；仅在连续行情的跌幅从 5% 以下达到或超过 5% 时触发。 */
export const subscription = version => `export default subscribe({
  name: "apple_alert", description: "Review AAPL declines crossing 5%",
  on: stock.events.quote_changed({ version: "${version}", symbol: "AAPL" }),
  async execute({ event, agent }) {
    if (!event.has_previous || event.previous_bps >= 500 || event.drop_bps < 500) return
    await agent.run({ instruction: "Review this quote and its timestamp. Do not trade.", data: event })
  }
})`;
