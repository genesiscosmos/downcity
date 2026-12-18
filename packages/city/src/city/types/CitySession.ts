/** City 连接上的业务引用。只保留跨进程可用的字段和操作。 */
import type { AgentListSessionsInput, AgentSessionActor, RemoteAgentSession } from '@downcity/agent';
import type { SessionType } from '@downcity/type';
import type { RemoteCityAgentInfo } from '../../types/remote/RemoteCity.js';

/** 新建 Agent 所需的公开身份。 */
export interface CityAgentInput {
  /** 稳定标识。 */
  id: string;
  /** 显示名称。 */
  name: string;
  /** 对外能力说明。 */
  description?: string;
}

/** 会话目录项。 */
export interface CitySessionInfo {
  /** 在所属 Agent 与分类中的标识。 */
  id: string;
  /** 会话分类。 */
  type: SessionType;
  /** 业务用途。 */
  kind: string;
  /** 用户可见标题。 */
  title: string | null;
  /** 已保存的消息数。 */
  message_count: number;
}

/** 会话引用随所属 City 连接关闭。 */
export interface CitySession extends Pick<AgentSessionActor, 'id' | 'type' | 'kind' | 'messages' | 'stop'> {
  /** 等待订阅就绪，返回取消订阅函数。 */
  watch: RemoteAgentSession['watch'];
  /** 只等待输入受理，结束状态由订阅或历史确认。 */
  send(message: string, request_id?: string): Promise<{
    /** 发送请求标识。 */ request_id: string;
    /** 接收该消息的执行轮次。 */ turn_id: string;
  }>;
}

/** 绑定访问凭据和生命周期的 Agent。 */
export interface CityAgent extends RemoteCityAgentInfo {
  /** 省略分类时使用 chat。 */
  sessions: {
    /** 新建会话，项目工作会话可指定已注册的项目。 */
    create(input?: {
      /** 会话分类。 */ type?: SessionType;
      /** 自定义用途。 */ kind?: string;
      /** 工作项目标识。 */ workspace_id?: string;
    }): Promise<CitySession>;
    /** 使用完整地址获取已有会话。 */
    get(id: string, type?: SessionType): Promise<CitySession>;
    /** 按分类查询一页会话。 */
    list(input?: Pick<AgentListSessionsInput, 'kind' | 'query' | 'limit' | 'cursor'> & {
      /** 会话分类。 */ type?: SessionType;
    }): Promise<{
      /** 当前页摘要。 */ items: CitySessionInfo[];
      /** 符合条件的总数。 */ total: number;
      /** 下一页游标，末页为空。 */ next_cursor: string | null;
    }>;
  };
}
