/** SDK 构造参数与可观察的运行状态。 */
import type { CityOptions as CityEnvironmentOptions } from './City.js';

/** 在调用方进程中装配一座独立的 City。 */
export interface CityCreateOptions extends CityEnvironmentOptions {
  /** 当前应用内的显示名称，同名不共享执行状态。 */
  name: string;
  /** 自建实例不接受连接地址。 */
  endpoint?: never;
  /** 访问令牌仅属于 HTTP 客户端。 */
  token?: never;
}

/** 连接已有实例，不允许同时注入本地对象。 */
export type CityEndpointOptions = {
  /** 本地数据目录或 HTTP(S) 根地址。 */
  endpoint: string;
  /** HTTP 访问令牌，仅发送给指定服务。 */
  token?: string;
  /** 远端实例的名称由创建者指定。 */
  name?: never;
} & { [K in keyof CityEnvironmentOptions]?: never };

/** 无参使用默认本地目录，显式参数必须指定来源。 */
export type CityOptions = CityCreateOptions | CityEndpointOptions;

/** 目标状态，仅在本机握手后返回实例身份。 */
export interface CityStatus {
  /** 已认证的宿主业务契约；ready 只代表进程就绪。 */ runtime?: ReturnType<typeof import('../rpc/Protocol.js').inspect_runtime>;
  /** 本机实例创建者，决定允许的生命周期操作。 */ owner?: import('../host/CityHostRegistry.js').CityHostState['owner'];
  /** 当前实例启动时间。 */ started_at?: string;
  /** 当前可观察的运行阶段。 */
  state: 'offline' | 'starting' | 'ready' | 'stopping';
  /** 本次宿主运行的实例标识。 */
  instance_id?: string;
  /** 当前本地宿主的进程号。 */
  pid?: number;
}
