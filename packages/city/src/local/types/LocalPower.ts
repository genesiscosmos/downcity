/** 本地文件型 Power 定义、统一实例注册与唯一配置协议。 */

import type {
  CityPowerRegistration,
  PowerDefinition,
  PowerJsonObject,
} from "@/power/index.js";

/** 内置与第三方 Power 共享的 City 注册协议。 */
export type LocalPowerRegistration = CityPowerRegistration;

/** 单个第三方 Power 定义读取或注册加载失败，保留稳定 ID 与原始异常。 */
export interface LocalPowerLoadFailure {
  /** 加载失败的已安装 Power 稳定 ID，供宿主定位与展示故障。 */
  power_id: string;
  /** 定义读取、完整性校验或模块加载抛出的原始值，未经字符串化或替换。 */
  error: unknown;
}

/** 一次逐项隔离加载的结果，定义读取失败在前，随后为注册加载失败。 */
export interface LocalPowerLoadResult {
  /** 内置注册在前，随后为成功加载且提供 main 的已安装 Power 注册。 */
  registrations: CityPowerRegistration[];
  /** 每个加载失败的已安装 Power 及其原始异常；失败不影响其他注册。 */
  failures: LocalPowerLoadFailure[];
}

/** config.toml 的标准持久化结构。 */
export interface LocalPowerConfig {
  /** 配置协议版本。 */
  schema_version: 2;
  /** 当前 Power 拥有的唯一配置。 */
  config: PowerJsonObject;
}
