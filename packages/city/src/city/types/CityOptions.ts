/** SDK 构造参数与可观察的运行状态。 */
import type { CityOptions as CityEnvironmentOptions } from './City.js';

/** 在调用方进程中装配一座独立的 City。 */
export interface CityCreateOptions extends CityEnvironmentOptions {
  /** 当前应用内的显示名称，同名不共享执行状态。 */
  name?: string;
  /** 宿主持有的唯一服务实例或远端客户端。关闭 City 不销毁它。 */
  downtown: import('@downcity/downtown').Downtown;
  /** 自建实例不接受连接地址。 */
  endpoint?: never;
  /** 访问令牌仅属于 HTTP 客户端。 */
  token?: never;
}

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
