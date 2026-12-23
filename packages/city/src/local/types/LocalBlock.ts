/** 本地文件型 Block 定义、统一实例注册与唯一配置协议。 */

import type {
  CityBlockRegistration,
  BlockDefinition,
  BlockJsonObject,
} from "@/block/index.js";

/** 内置与第三方 Block 共享的 City 注册协议。 */
export type LocalBlockRegistration = CityBlockRegistration;

/** 单个第三方 Block 定义读取或注册加载失败，保留稳定 ID 与原始异常。 */
export interface LocalBlockLoadFailure {
  /** 加载失败的已安装 Block 稳定 ID，供宿主定位与展示故障。 */
  block_id: string;
  /** 定义读取、完整性校验或模块加载抛出的原始值，未经字符串化或替换。 */
  error: unknown;
}

/** 一次逐项隔离加载的结果，定义读取失败在前，随后为注册加载失败。 */
export interface LocalBlockLoadResult {
  /** 内置注册在前，随后为成功加载且提供 main 的已安装 Block 注册。 */
  registrations: CityBlockRegistration[];
  /** 每个加载失败的已安装 Block 及其原始异常；失败不影响其他注册。 */
  failures: LocalBlockLoadFailure[];
}

/** config.toml 的标准持久化结构。 */
export interface LocalBlockConfig {
  /** 配置协议版本。 */
  schema_version: 2;
  /** 当前 Block 拥有的唯一配置。 */
  config: BlockJsonObject;
}
