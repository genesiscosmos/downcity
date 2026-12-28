/** 实例可用的 Session 引用。目标地址由 get/create 绑定，提交时不接受身份和地址覆盖。 */
import type { SessionType, SessionPromptActor } from '@downcity/type';
import type { BlockHostSessionTurn, BlockSessionPromptContent } from '../index.js';

export interface InstanceSession {
  /** 当前 Agent 下的会话 ID。 */ readonly id: string;
  /** 会话分类，与 ID 一起参与寻址。 */ readonly type: SessionType;
  /** 会话用途，由 City 回读。 */ readonly kind: string;
  /** 仅受信渠道可分页核对本渠道会话的原始入站来源。 */
  messages?(input?: {
    /** 只读取该序号之前的历史。 */ before_sequence?: number;
    /** 单页消息数，最多 100 条。 */ limit?: number;
    /** 单页字节上限，最多 1 MiB。 */ max_bytes?: number;
  }): Promise<import('../types/BlockExecutionProfile.js').BlockHostSessionMessagePage>;
  /** 以 Block 身份提交文本，只等待受理。 */
  send(message: string, request_id?: string): Promise<{
    /** 本次输入的幂等键。 */ request_id: string;
    /** 接收输入的实际轮次。 */ turn_id: string;
  }>;
  /** 返回执行轮次。只有受信的渠道入口可以提交外部用户身份。 */
  prompt(input: {
    /** 业务输入，渠道可附带受信上下文及文件。 */ query: string | BlockSessionPromptContent[];
    /** 重试时复用同一业务请求 ID。 */ request_id?: string;
    /** 外部渠道的实际发送者。普通调用由宿主生成 runtime 身份。 */ actor?: Extract<SessionPromptActor, {kind:'user'}>;
  }): Promise<BlockHostSessionTurn>;
}

export interface InstanceSessions {
  /** 打开当前实例有权访问的既有会话。默认查 chat。 */
  get(id: string, type?: SessionType): Promise<InstanceSession>;
  /** 创建并绑定当前实例拥有的会话。 */
  create(input?: {
    /** 默认 chat。 */ type?: SessionType;
    /** 默认与分类相同。 */ kind?: string;
    /** 工作会话使用的项目身份。 */ workspace_id?: string;
  }): Promise<InstanceSession>;
}

/** 每次异步恢复后重验实例和调用作用域。 */
export type BindSessions = (agent_id: string, check: (write: boolean) => void) => InstanceSessions;
