/**
 * Waffo Pancake SDK 工具函数。
 *
 * 关键说明（中文）
 * - 创建 Checkout 使用官方 `@waffo/pancake-ts` SDK
 * - webhook 使用 SDK 独立验签函数，只依赖公钥并保留默认时间戳校验
 */

import { TaxCategory, verifyWebhook, WaffoPancake } from "@waffo/pancake-ts";
import { normalizeOptionalText, normalizeRequired } from "../../helpers.js";
import type {
  WaffoCheckoutSessionResult,
  WaffoCreateCheckoutSessionInput,
  WaffoPaymentEnvironment,
  WaffoWebhookEvent,
} from "./types.js";

/**
 * 创建 Waffo SDK client。
 */
export function createWaffoClient(input: {
  /** Waffo Merchant ID。 */
  merchant_id: string;
  /** Waffo private key。 */
  private_key: string;
  /** 可选 API 基础地址。 */
  api_base_url?: string;
}): WaffoPancake {
  return new WaffoPancake({
    merchantId: normalizeRequired(input.merchant_id, "Waffo merchant id"),
    privateKey: normalizeRequired(input.private_key, "Waffo private key"),
    baseUrl: normalizeOptionalText(input.api_base_url) || undefined,
  });
}

/**
 * 创建 Waffo Checkout Session。
 */
export async function createWaffoCheckoutSession(
  client: WaffoPancake,
  input: WaffoCreateCheckoutSessionInput,
): Promise<WaffoCheckoutSessionResult> {
  const response = await client.checkout.createSession({
    productId: input.product_id,
    currency: input.currency.toUpperCase(),
    priceSnapshot: {
      amount: format_minor_amount(input.payment.amount_minor, input.currency),
      taxCategory: TaxCategory.DigitalGoods,
    },
    successUrl: input.success_url,
    orderMerchantExternalId: input.payment_id,
    metadata: {
      payment_id: input.payment_id,
      user_id: input.payment.user_id,
      credits: String(input.payment.credits),
      amount_minor: String(input.payment.amount_minor),
    },
  });

  return {
    session_id: normalizeRequired(response.sessionId, "Waffo checkout session id"),
    checkout_url: normalizeRequired(response.checkoutUrl, "Waffo checkout url"),
  };
}

/** 把最小货币单位金额转换为 Waffo 需要的展示金额字符串。 */
function format_minor_amount(amount_minor: number, currency: string): string {
  const fraction_digits = new Intl.NumberFormat("en", {
    style: "currency",
    currency: currency.toUpperCase(),
  }).resolvedOptions().maximumFractionDigits ?? 2;
  const divisor = 10 ** fraction_digits;
  return (amount_minor / divisor).toFixed(fraction_digits);
}

/**
 * 解析并校验 Waffo webhook。
 */
export function parseWaffoWebhookEvent(input: {
  /** 必须显式配置的 Waffo webhook 验签公钥。 */
  webhook_public_key: string;
  /** 原始请求 body。 */
  raw: string;
  /** 签名请求头。 */
  signature: string | null;
  /** 事件环境。 */
  environment: WaffoPaymentEnvironment;
}): WaffoWebhookEvent {
  // 显式公钥避免 SDK 回退到环境变量或内置公钥；不覆盖默认 replay 时间窗口。
  const event = verifyWebhook(input.raw, input.signature, {
    publicKey: normalizeRequired(input.webhook_public_key, "Waffo webhook public key"),
    environment: input.environment,
  });
  return event && typeof event === "object" ? event as unknown as WaffoWebhookEvent : {};
}

/**
 * 读取 metadata 对象。
 */
export function readMetadata(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

/**
 * 规范化 Waffo 运行环境。
 */
export function normalizeWaffoEnvironment(value: unknown): WaffoPaymentEnvironment {
  const normalized = normalizeOptionalText(value).toLowerCase();
  if (normalized === "prod" || normalized === "production" || normalized === "live") return "prod";
  return "test";
}
