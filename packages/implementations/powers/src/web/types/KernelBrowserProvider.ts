/** Kernel 云浏览器的构造参数与内部资源所有权；凭据和 CDP 地址只保存在运行时。 */
import type { PlaywrightBrowserProvider } from "@/web/providers/PlaywrightBrowserProvider.js";

/** Kernel 浏览器 Provider 的公开构造参数。 */
export interface KernelBrowserProviderOptions {
  /** Kernel API Key；只用于官方 REST API 的 Bearer 鉴权，不进入观察或错误结果。 */
  readonly api_key: string;
  /** 是否使用无头镜像；默认 true，关闭后支持完整浏览器与 Live View。 */
  readonly headless?: boolean;
  /** 是否启用 Kernel 托管验证码处理；默认 false，可能产生服务商用量。 */
  readonly captcha_solver?: boolean;
  /** 网页访问出口；direct 为直连，default 配合验证码处理使用托管 ISP 代理。 */
  readonly proxy_mode?: "direct" | "default";
  /** 创建 Web 会话未指定 URL 时使用的默认地址，缺省为 about:blank。 */
  readonly default_url?: string;
  /** 创建浏览器、连接 CDP 和页面操作共用的完整期限，单位毫秒。 */
  readonly timeout_ms?: number;
  /** 页面观察默认返回的最大字符数，与其他内建浏览器保持一致。 */
  readonly max_observation_chars?: number;
}

/** 一次 Web 会话独占的 Kernel 浏览器，创建失败时也保留到释放成功。 */
export interface KernelBrowserResource {
  /** 创建前生成的唯一名称；取得响应后替换为服务端 ID，均可用于 DELETE。 */
  browser_id: string;
  /** 已连接的页面执行器；尚未取得有效 CDP 地址时不存在。 */
  delegate?: PlaywrightBrowserProvider;
  /** 页面成功创建后发布的 Web 会话 ID，创建期间不对外可见。 */
  session_id?: string;
  /** 已开始关闭的资源停止接受页面操作，即使删除失败也只允许再次关闭。 */
  closing?: boolean;
  /** 云端删除成功后不再重复删除；本地 CDP 清理失败时仍可单独重试。 */
  remote_deleted?: boolean;
  /** 同一资源的并发关闭共用一个清理任务，失败后允许重试。 */
  cleanup?: Promise<void>;
}
