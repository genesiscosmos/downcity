/** 示例行情接口。将固定地址替换为符合此响应契约的数据源后重新预览。 */
import { Block, action } from "@downcity/city/block";

type Quote = {
  /** 股票代码。 */
  symbol: string;
  /** 美分计价的最新成交价。 */
  cents: number;
  /** 行情时间，由数据源提供。 */
  time: string;
};

export default class Stock extends Block {
  /** 查询指定股票的美元行情。 */
  @action({ http: "https://market.example.com/quote" })
  async quote(symbol: string): Promise<Quote> {
    if (!/^[A-Z]{1,6}$/.test(symbol)) throw new Error("invalid_symbol");
    const data = await this.request.get();
    if (!data || typeof data !== "object" || !("symbol" in data) || data.symbol !== symbol
      || !("currency" in data) || data.currency !== "USD"
      || !("cents" in data) || typeof data.cents !== "number" || !Number.isSafeInteger(data.cents) || data.cents < 0
      || !("time" in data) || typeof data.time !== "string" || !Number.isFinite(Date.parse(data.time))) {
      throw new Error("invalid_quote");
    }
    return { symbol, cents: data.cents, time: data.time };
  }
}
