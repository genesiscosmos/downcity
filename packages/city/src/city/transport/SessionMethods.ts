/** 本机普通会话方法清单。宿主登记与代理共同使用，授权与输入校验在实际执行时进行。 */
import { named_methods } from './MethodBinding.js';
import type { CityAgent, CitySession } from '../types/CitySession.js';
import type { ArgumentNames } from './MethodBinding.js';

/** 目录方法接受一个筛选对象或无需参数，Agent 身份由调用连接绑定。 */
export const session_queries = ['catalog', 'workspace_activity', 'record', 'tool_detail'] as const satisfies readonly (keyof CityAgent['sessions'])[];

/** 具名参数只来自公开方法，地址与版本由会话引用追加。 */
const commands = {
  compact: [], set_settings: ['settings'], rename: ['title'], remove: [], enqueue: ['message', 'request_id', 'draft'],
} satisfies { [K in keyof CitySession]?: ArgumentNames<CitySession[K]> };
export const session_edits = named_methods<CitySession>()(commands);
