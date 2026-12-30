/** City 内核只借用业务执行能力。连接管理、登录和实例销毁均不属于 City。 */
import type { TownModels } from '../../town/TownModels.js';
import type { DowntownServices } from '../runtime/DowntownServices.js';

export interface DowntownRuntime {
  /** 模型目录、执行与宿主直连模型登记。 */ readonly models: TownModels;
  /** 按 City 身份调用服务；不暴露凭据或管理 API。 */ readonly services: DowntownServices;
  /** 仅结束本 City 的借用。 */ close(): Promise<void>;
}
