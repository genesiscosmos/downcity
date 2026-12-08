/** 四种标准语言 Channel 的显式连接参数；不负责模型发现、配置或秘密存储。 */
import type { AIChannelOptions, AIChannelStreamInput } from "./AI.js";

/** 标准协议共用的宿主连接选项。 */
export interface StandardAIChannelOptions extends AIChannelOptions {
  /** 完整 API root，保留网关前缀；Gemini 在 root 后追加 api_version，其余协议直接追加资源路径。 */
  base_url?: string;
  /** 字符串密钥或每次操作每候选仅调用一次的解析函数；通过 input.env 读取声明环境快照。
   * 运行更新时宿主应按代次构造新 Channel/回调；SDK 无法冻结回调捕获的外部可变存储。 */
  api_key: string | ((input: AIChannelStreamInput) => string | Promise<string>);
  /** 静态附加请求头；认证、Host、连接和内容 framing 头由 transport 独占。 */
  headers?: Readonly<Record<string, string>>;
  /** 仅允许原样 127.0.0.1 / [::1] 的明文 HTTP；默认关闭，内置实现须有 Node 直连保障。 */
  allow_loopback_http?: boolean;
  /** 可信宿主提供的网络实现；宿主承担实际目的地、代理、重定向及取消约束。 */
  fetch?: typeof globalThis.fetch;
}

/** Anthropic Messages 独有的认证和 API 版本选项。 */
export interface AnthropicChannelOptions extends StandardAIChannelOptions {
  /** 默认 api_key 使用 x-api-key；bearer 显式使用 Authorization，不自动切换。 */
  auth_mode?: "api_key" | "bearer";
  /** anthropic-version 请求头的固定值，默认 2023-06-01。 */
  api_version?: string;
}

/** Gemini 原生 streamGenerateContent 的认证与版本路径。 */
export interface GeminiChannelOptions extends StandardAIChannelOptions {
  /** 默认 api_key 使用 x-goog-api-key；bearer 显式使用 Authorization，不自动切换。 */
  auth_mode?: "api_key" | "bearer";
  /** root 后追加的版本路径，默认 v1beta；支持能力由实际端点决定。 */
  api_version?: "v1beta" | "v1";
}
