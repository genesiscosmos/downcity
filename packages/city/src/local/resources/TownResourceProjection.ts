/** 连接级账户资源白名单投影；拒绝非法数值，凭据及未知字段不进入 renderer。 */
import type { CreditsCardsView } from "@downcity/downtown";
import type { TownAccountResources, TownCreditsSummary, TownCreditCardSummary } from "../types/TownAccountResources.js";

/** 服务数值必须明确有效，不能将空值或失败伪装成零。 */
export function resource_number(value: unknown): number {
  if ((typeof value !== "number" && typeof value !== "string") || String(value).trim() === "" || !Number.isFinite(Number(value))) throw new Error("Invalid account resource number");
  return Number(value);
}

/** CreditsAccount 的 Card 生命周期投影，不展开远端任意字段。 */
export function normalize_town_credits(value: Record<string, unknown>): TownCreditsSummary {
  const cards = value.cards as CreditsCardsView | undefined;
  const result: TownCreditCardSummary[] = [];
  if (cards?.primary) result.push({ kind: "primary", card_id: String(cards.primary.user_id ?? "primary"), name: "Primary", credits: resource_number(cards.primary.credits), status: resource_number(cards.primary.credits) > 0 ? "active" : "depleted" });
  for (const card of cards?.ephemeral ?? []) {
    const credits = resource_number(card.credits);
    const expires_at = typeof card.expires_at === "string" ? card.expires_at : undefined;
    const status = expires_at && Date.parse(expires_at) <= Date.now() ? "expired" : credits <= 0 ? "depleted" : card.status === "expired" || card.status === "depleted" ? card.status : "active";
    result.push({ kind: "ephemeral", card_id: String(card.card_id), name: String(card.name ?? ""), credits, expires_at, status });
  }
  return { available_credits: resource_number(value.available_credits), cards: result };
}

/** 只有明确的服务不存在错误才记作 unsupported；鉴权和网络错误仍为 error。 */
export function resource_failure_status(reason: unknown): "unsupported" | "error" {
  const code = reason && typeof reason === "object" && "code" in reason ? String(reason.code) : "";
  const status = reason && typeof reason === "object" && "status" in reason ? Number(reason.status) : undefined;
  return [404, 405, 501].includes(status ?? 0) || ["SERVICE_NOT_FOUND", "SERVICE_NOT_INSTALLED", "service_not_found"].includes(code) ? "unsupported" : "error";
}

export function normalize_usage_days(value: unknown): TownAccountResources["usage_days"] {
  if (!Array.isArray(value)) throw new Error("Invalid usage days");
  return value.map((entry) => {
    if (!entry || typeof entry !== "object" || typeof entry.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(entry.date)) throw new Error("Invalid usage date");
    return { date: entry.date, credits_used: resource_number(entry.credits?.used), total_tokens: resource_number(entry.ai?.total_tokens),
      execution_count: resource_number(entry.ai?.execution_count), image_count: resource_number(entry.ai?.image_count) };
  });
}
