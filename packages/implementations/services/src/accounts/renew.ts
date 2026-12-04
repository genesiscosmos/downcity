/** Accounts 策略全量校验；不访问认证资源、密钥或网络。 */
import type { AccountsServiceRenew } from "./types/Renew.js";
import { assert_renew_fields } from "../shared/renew.js";
import { oauth_login_parameters } from "./oauth-login-proof.js";

export function validate_accounts_policy(next: AccountsServiceRenew): AccountsServiceRenew {
  assert_renew_fields(next, ["token_ttl", "trusted_web_callbacks"]);
  if (next.token_ttl !== undefined) {
    const match = typeof next.token_ttl === "string" ? /^(\d+)(s|m|h|d)$/.exec(next.token_ttl) : null;
    const seconds = match ? Number(match[1]) * ({ s: 1, m: 60, h: 3600, d: 86400 }[match[2]] ?? 0) : 0;
    if (!Number.isSafeInteger(seconds) || seconds <= 0 || seconds > 30 * 86400) throw new TypeError("Invalid token_ttl; expected positive duration up to 30d");
  }
  if (next.trusted_web_callbacks !== undefined && (!Array.isArray(next.trusted_web_callbacks)
    || next.trusted_web_callbacks.some((value) => typeof value !== "string"))) throw new TypeError("trusted_web_callbacks must be a string array");
  const callbacks = [...(next.trusted_web_callbacks ?? [])];
  for (const redirect_uri of callbacks) oauth_login_parameters({ client_type: "web", redirect_uri, state: "s".repeat(32), code_challenge: "c".repeat(43), code_challenge_method: "S256" }, callbacks);
  return Object.freeze({ token_ttl: next.token_ttl, trusted_web_callbacks: Object.freeze(callbacks) });
}
