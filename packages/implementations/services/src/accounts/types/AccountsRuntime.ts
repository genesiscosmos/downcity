/**
 * Accounts 登录运行时内部类型。
 *
 * 类型用于装配 AccountsService、登录运行时与路由，不构成 package 对外 API。
 */

import type { ServiceDatabaseContext, ServiceInstallContext } from "@downcity/downtown";
import type { AccountsServiceRenew } from "./Renew.js";
import type { AccountsProvider, AccountsServiceOptions } from "../types.js";

/** Accounts 登录运行时构造参数。 */
export interface AccountsRuntimeOptions {
  /** AccountsService 的用户配置。 */
  service_options: AccountsServiceOptions;
  /** 捕获同一操作的策略；原生入口不传操作对象时读取当前代。 */
  read_policy?: (operation?: object) => AccountsServiceRenew;
  /** 已归一化的登录 Provider。 */
  providers: AccountsProvider[];
  /** 当前 Service 可访问的受限数据库。 */
  database: ServiceDatabaseContext;
  /** 延迟读取安装上下文，供安装后的 Token 签发使用；数据库准备阶段不读取。 */
  read_install_context: () => ServiceInstallContext;
  /** 读取 Downtown 运行时环境变量。 */
  read_env: (key: string) => string | undefined;
  /** 读取 Downtown 对外基础 URL。 */
  read_base_url: () => string | undefined;
}

/** Accounts 路由统一返回值。 */
export interface AccountsRouteResult {
  /** 返回给调用方的 JSON 数据。 */
  body: unknown;
  /** 可选 HTTP 状态码；缺失时使用 200。 */
  status?: number;
}
