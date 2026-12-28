/** 本地 City 与 Block 共享的只读目录。仅投影公开字段，调用身份和生命周期由绑定方校验。 */
import type { RemoteCityAgentInfo } from '../types/remote/RemoteCity.js';
import { require_agent_id } from '../local/resources/ResourceError.js';

/** 所有公共查询只返回可传输的字段，避免泄漏 Agent 实例和指令。 */
export function describe_agent({ id, name, role, description }: RemoteCityAgentInfo): RemoteCityAgentInfo {
  return { id, name, ...(role ? { role: [...role] } : {}), description };
}

/** 不暴露宿主路径、工作区实例或文件端口。 */
export function workspace_info({ id, name }: {
  /** 当前 City 内的稳定标识。 */ readonly id: string;
  /** 用户可见名称，未设置时省略。 */ readonly name?: string;
}) { return { id, name }; }

/** 对外统一使用异步查询；每次查询都解析当前目录，避免缓存已删除的 Agent。 */
export function local_directory(agents: {
  /** 实时读取单个 Agent，缺失时返回空值。 */ get(id: string): RemoteCityAgentInfo | null | undefined;
  /** 当前可见 Agent。 */ list(): readonly RemoteCityAgentInfo[];
}, workspaces: {
  /** 当前可见工作区。 */ list(): readonly Parameters<typeof workspace_info>[0][];
}) {
  return Object.freeze({
    agents: Object.freeze({
      async get(id: string) {
        require_agent_id(id);
        const agent = agents.get(id);
        return agent ? describe_agent(agent) : null;
      },
      async list() { return agents.list().map(describe_agent); },
    }),
    workspaces: Object.freeze({ async list() { return workspaces.list().map(workspace_info); } }),
  });
}
