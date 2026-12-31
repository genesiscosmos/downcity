/** Downtown 本机连接默认值与 URL 规范化。命令参数由 Go 入口解析。 */
export const DEFAULT_HOST = "127.0.0.1";
export const DEFAULT_PORT = 43127;

export function normalizeBaseUrl(baseUrl: string): string {
  const raw = String(baseUrl).trim();
  if (!raw) {
    throw new Error("City server URL is required.");
  }

  const hasProtocol = /^[a-z][a-z\d+.-]*:\/\//iu.test(raw);
  const withProtocol = hasProtocol ? raw : `${defaultProtocol(raw)}://${raw}`;
  const url = new URL(withProtocol);

  if (!url.port && isLocalOrIp(url.hostname)) url.port = String(DEFAULT_PORT);
  if (!url.pathname || url.pathname === "/") url.pathname = "/";
  return url.toString().replace(/\/+$/, "");
}

// ============================================================
// 内部辅助
// ============================================================

function defaultProtocol(value: string): "http" | "https" {
  const host = value.split("/")[0] ?? "";
  return (isLocalOrIp(host.split(":")[0] ?? "") || host.includes(":")) ? "http" : "https";
}

function isLocalOrIp(value: string): boolean {
  const host = value.replace(/^\[/u, "").replace(/\]$/u, "");
  return host === "localhost" || isIpv4Host(host) || host.includes(":");
}

function isIpv4Host(value: string): boolean {
  const parts = value.split(".");
  return parts.length === 4 && parts.every((p) => /^\d+$/u.test(p) && Number(p) <= 255);
}
