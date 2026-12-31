/** SDK 各领域共享的惰性连接入口。直到调用才解析宿主，避免缓存已关闭的通道。 */
import type { LocalHostClient } from '../local/resources/LocalHostClient.js';
import type { directory_client } from './rpc/Registry.js';

import type { CityCore } from './runtime/CityCore.js';
import type { Call } from './rpc/Kernel.js';

/** 领域只列出允许的实现。没有对应实现时拒绝，不尝试另一种身份。 */
export interface ResourceBinding<T> {
  /** 进程内已启动的领域实例。 */ direct?: (host: CityCore) => T | Promise<T>;
  /** 仅已认证管理通道可用的增强投影。 */ managed?: (client: LocalHostClient) => T | Promise<T>;
  /** 已显式公开的 RPC；不接收管理连接。 */ published?: (call: Call) => T | Promise<T>;
}

export interface ResourceAccess {
  /** 调用时解析连接，按绑定和当前身份选择一次。 */
  resolve<T>(binding: ResourceBinding<T>): Promise<T>;
  /** 只读及显式授权的公开目录。 */
  directory(): ReturnType<typeof directory_client>;
  /** 需要本机权限时获取已握手的通道，否则拒绝。 */
  management(): LocalHostClient;
  /** 普通管理查询，沿用通道默认时限。 */
  query(method: string, input?: Record<string, unknown>): Promise<unknown>;
  /** 仅绑定项目地址；使用每次调用的身份。 */
  project(id: string): ReturnType<typeof import('./rpc/Registry.js').project.proxy>;
  /** 长时管理事务共用的调用策略。 */
  request(method: string, input: Record<string, unknown>): Promise<unknown>;
}

/** 构造时绑定一次；业务视图无法切换身份，也不持有宿主或远端实例。 */
export interface CityTarget extends Pick<ResourceAccess, 'resolve' | 'project'> {
  /** 每次实际访问资源前校验所属生命周期。 */
  check(): void;
  /** 按当前调用者授权的目录视图。 */
  readonly directory: ReturnType<typeof directory_client>;
  /** 仅本机握手成功后提供的管理能力。 */
  readonly local?: LocalHostClient;
  /** 只有宿主可直接访问已绑定的 Downtown。 */
  downtown?(): CityCore['downtown'];
  /** 仅网络目标从远端获取授权，不能以目录权限推断管理身份。 */
  remote_capabilities?(): ReturnType<ReturnType<typeof directory_client>['capabilities']>;
  /** 返回按应用作用域绑定的记录视图，每次读写独立核权。 */
  records(scope: string): import('./rpc/Resources.js').RecordReader;
  /** 只创建惰性会话引用，不依赖目录预加载。 */
  sessions(id: string): import('./types/CitySession.js').CityAgent['sessions'];
}
