/**
 * GitHub 公开 REST 读取。每次巡查独享请求预算和截止时间；分页只取关系与页号，
 * 不把服务端 Link、重定向或 PR 内容当作下一次请求地址。错误不携带原始响应。
 */
import { z } from "zod";

/** 只允许访问一个仓库；拒绝路径段、转义字符、URL 和额外参数。 */
export const list_input = z.strictObject({
  repo: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}\/(?!\.{1,2}$)[a-zA-Z0-9_.-]{1,100}$/u),
  include_ci: z.boolean().optional(),
});

/** 可向程序披露的失败原因，HTTP 错误只记录状态码。 */
export class GitHubGap extends Error {
  constructor(reason: string, readonly http_status?: number) { super(reason); }
}

/** 按解压后的字节限制每页大小，拒绝空体和非 JSON 数据。 */
async function read_body(response: Response): Promise<unknown> {
  if (!response.body) throw new GitHubGap("invalid_response");
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 12 * 1024 * 1024) throw new GitHubGap("page_too_large");
      parts.push(value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  try { return JSON.parse(Buffer.concat(parts).toString("utf8")); }
  catch { throw new GitHubGap("invalid_response"); }
}

/** GitHub 可用数字仓库 ID 生成 Link，只校验官方来源和连续页码，实际地址始终重建。 */
function has_next(link: string | null, page: number): boolean {
  if (!link) return false;
  let next = false;
  let last = 0;
  for (const part of link.split(",")) {
    const match = /^\s*<([^>]+)>;\s*rel="(next|prev|last|first)"\s*$/u.exec(part);
    if (!match || !URL.canParse(match[1])) throw new GitHubGap("invalid_pagination");
    const url = new URL(match[1]);
    const number = Number(url.searchParams.get("page"));
    if (url.origin !== "https://api.github.com" || !Number.isSafeInteger(number) || number < 1) {
      throw new GitHubGap("invalid_pagination");
    }
    if (match[2] === "next") {
      if (next || number !== page + 1) throw new GitHubGap("invalid_pagination");
      next = true;
    }
    if (match[2] === "last") last = number;
  }
  if (last && (last > page) !== next) throw new GitHubGap("invalid_pagination");
  return next;
}

/** 整次读取限制在生成程序的 15 秒期限内，保留时间用于筛选和结果交接。 */
export class GitHubRest {
  private readonly timeout = AbortSignal.timeout(10_000);
  private readonly signal: AbortSignal;
  private requests = 0;

  constructor(private readonly repo: string, caller: AbortSignal) {
    this.signal = AbortSignal.any([caller, this.timeout]);
  }

  async get<T>(path: string, schema: z.ZodType<T>, page?: number) {
    if (++this.requests > 48) throw new GitHubGap("request_limit");
    const url = new URL(`https://api.github.com/repos/${this.repo}/${path}`);
    if (page) {
      url.searchParams.set("per_page", "100");
      url.searchParams.set("page", String(page));
    }
    try {
      this.signal.throwIfAborted();
      const response = await fetch(url, {
        method: "GET", signal: this.signal, credentials: "omit", redirect: "manual",
        headers: { Accept: "application/vnd.github+json", "User-Agent": "Downcity-GitHubPower", "X-GitHub-Api-Version": "2022-11-28" },
      });
      if (response.status !== 200) {
        await response.body?.cancel().catch(() => undefined);
        const limited = response.status === 429 || (response.status === 403 &&
          (response.headers.get("x-ratelimit-remaining") === "0" || response.headers.has("retry-after")));
        throw new GitHubGap(limited ? "rate_limited" : "http_error", response.status);
      }
      const parsed = schema.safeParse(await read_body(response));
      if (!parsed.success) throw new GitHubGap("invalid_response");
      return { data: parsed.data, next: page ? has_next(response.headers.get("link"), page) : false };
    } catch (error) {
      if (this.timeout.aborted) throw new GitHubGap("timeout");
      if (error instanceof GitHubGap) throw error;
      throw new GitHubGap("network_error");
    }
  }
}
