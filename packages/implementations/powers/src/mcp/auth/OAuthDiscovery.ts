/**
 * MCP OAuth 元数据发现边界：复用 SDK 的 URL 推导和 schema，只有明确的 404 可回退。
 * 网络、取消、HTTP 和解析失败立即终止；错误仅携带本地阶段、白名单代码及状态码。
 * 不保存 URL、响应正文或底层 cause，也不执行注册、浏览器跳转或 token 请求。
 */
import { discoverAuthorizationServerMetadata, discoverOAuthProtectedResourceMetadata, type OAuthDiscoveryState } from "@modelcontextprotocol/sdk/client/auth.js";
import { McpOperationError, mcp_operation_error } from "../runtime/McpOperationError.js";

/** 发现已验证的 issuer；调用方提供原有的 HTTPS/重定向安全 fetch。 */
export async function discover_mcp_oauth(endpoint: string, metadata_url: URL | undefined, fetch_fn: typeof fetch, signal: AbortSignal): Promise<OAuthDiscoveryState> {
  const discover_stage = async <T>(stage: "resource_metadata" | "authorization_server_metadata", discover: (guarded_fetch: typeof fetch) => Promise<T>): Promise<T> => {
    let http_status: number | undefined;
    const guarded_fetch: typeof fetch = async (input, init) => {
      http_status = undefined;
      signal.throwIfAborted();
      try {
        const response = await fetch_fn(input, init);
        http_status = response.status;
        // SDK 会把部分 4xx 当成缺失；仅允许 404 触发 path/root 或 OAuth/OIDC 回退。
        if (!response.ok && response.status !== 404) {
          await response.body?.cancel();
          throw mcp_operation_error(undefined, "oauth", signal, response.status);
        }
        return response;
      } catch (error) {
        // 将 TypeError 转为安全错误，防止 SDK 把 Node 网络故障误判成 CORS 并重试。
        throw mcp_operation_error(error, "oauth", signal, http_status);
      }
    };
    try {
      return await discover(guarded_fetch);
    } catch (error) {
      const failure = mcp_operation_error(error, "oauth", signal, http_status !== undefined && http_status >= 400 ? http_status : undefined);
      throw new McpOperationError({ ...failure.detail, reason_code: `${stage}_${failure.detail.reason_code ?? failure.detail.kind}` });
    }
  };

  let resource_metadata: OAuthDiscoveryState["resourceMetadata"];
  try {
    resource_metadata = await discover_stage("resource_metadata", fetch_fn => discoverOAuthProtectedResourceMetadata(endpoint, { resourceMetadataUrl: metadata_url }, fetch_fn));
  } catch (error) {
    // 仅 SDK 明确报告最终 404 时允许 legacy origin；任何其他失败都不能换 issuer。
    if (!(error instanceof McpOperationError) || error.detail.http_status !== 404 || error.detail.kind === "cancelled" || error.detail.kind === "timeout") throw error;
  }
  signal.throwIfAborted();
  const authorization_server_url = resource_metadata?.authorization_servers?.[0] ?? String(new URL("/", endpoint));
  const authorization_server_metadata = await discover_stage("authorization_server_metadata", fetch_fn => discoverAuthorizationServerMetadata(authorization_server_url, { fetchFn: fetch_fn }));
  signal.throwIfAborted();
  if (!authorization_server_metadata) throw new McpOperationError({ kind: "authorization", phase: "oauth", reason_code: "authorization_server_metadata_missing" });
  if (authorization_server_metadata.issuer !== authorization_server_url) throw new McpOperationError({ kind: "authorization", phase: "oauth", reason_code: "issuer_metadata_mismatch" });
  return { authorizationServerUrl: authorization_server_url, authorizationServerMetadata: authorization_server_metadata, resourceMetadata: resource_metadata };
}
