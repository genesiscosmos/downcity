/** RPC 与 Interaction Block 共享的输入校验。浏览器也会加载此模块，依赖仅限 Zod。 */
import { z } from 'zod';

/** 普通更新动作只接收明确的快照引用，不能按主题或当前全部记录模糊操作。 */
export const update_reference_schema = z.object({ notification_id: z.string().min(1), created_at: z.number().finite() }).strict();
/** SDK 发布者固定为当前 City，调用者不能伪造来源或目标。 */
export const notice_schema = z.strictObject({ topic_key: z.string().trim().min(1), title: z.string().trim().min(1),
  body: z.string().optional(), event_id: z.string().min(1).optional(), outcome: z.enum(['success', 'failure', 'info']).optional() });
