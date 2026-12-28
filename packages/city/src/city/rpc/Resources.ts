/** 公开视图是远程调用边界，生成器只读取这些视图的公开异步方法。 */
import type { StorageRecords } from '@downcity/type/workspace';
import { z } from 'zod';

export const scope_name = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/);
const key = z.string().min(1).max(512).regex(/^[^\0]+$/);
const after_key = key.optional();
const page_size = z.number().int().min(1).max(100);
const rows = z.array(z.object({ key, value: z.json() })).max(100);

/** 宿主提供的只读存储。 */
export type RecordStore = Pick<StorageRecords, 'get' | 'list'>;

/** 每次调用在授权后构造，集合由宿主按首参数校验。 */
export class Records {
  constructor(private readonly store: RecordStore) {}

  /** 缺失的记录与值为 null 的记录不同。 */
  async get(table: string, id: string) {
    return this.store.get(table, key.parse(id));
  }

  /** 按键稳定分页，页大小由资源层约束。 */
  async list(table: string, after?: string, limit = 50) {
    return rows.parse(await this.store.list(table, after_key.parse(after), page_size.parse(limit)));
  }
}

/** 目录只接收宿主本次授权后的数据，原生对象必须经过字段投影。 */
export interface DirectorySource {
  /** Only available after both the Agent and project have been authorized. */
  create_work?(agent_id: string, workspace_id: string, kind: string): Promise<unknown>;
  /** 当前可见的 Agent 集合。 */
  agents(): Promise<readonly unknown[]>;
  /** 在明确允许创建的宿主中注册基本身份；没有此能力时禁止创建。 */
  create_agent?(input: AgentIdentity): Promise<unknown>;
  /** 已按本次请求过滤的 Block 集合。 */
  blocks?(): Promise<readonly unknown[] | null>;
  /** 不存在或不可见时统一返回 null。 */
  agent(id: string): Promise<unknown>;
  /** 未启用项目目录时返回 null，区别于空集合。 */
  workspaces(): Promise<readonly unknown[] | null>;
}
const agent_summary = z.object({ id: z.string(), name: z.string(), role: z.array(z.string()).optional(), description: z.string() });
const agent_identity = z.strictObject({
  id: z.string().max(128).regex(/^[a-z0-9]+(?:_[a-z0-9]+)*$/),
  name: z.string().trim().min(1).max(256), description: z.string().max(4096),
});
/** 创建权限仅涵盖身份，不允许直接配置模型、工具或审批策略。 */
export type AgentIdentity = z.infer<typeof agent_identity>;

// 明确投影可展示的目录数据，排除安装路径、内部异常及清理失败详情。
const block_summary = z.object({
  name: z.string(), title: z.string(), description: z.string(),
  source: z.enum(['builtin', 'local', 'git', 'project', 'host']), execution: z.enum(['host', 'worker']),
  status: z.enum(['initializing', 'ready', 'error', 'disposing', 'cleanup_failed']),
  actions: z.array(z.string()), events: z.array(z.string()), registered_at: z.number(), updated_at: z.number(),
});
const project_summary = z.object({ id: z.string(), name: z.string().optional() });

/** 仅投影公共字段；显式去掉可选的 undefined，保证进程内与网络 JSON 相同。 */
function describe_agent(value: unknown) {
  const { id, name, role, description } = agent_summary.parse(value);
  return { id, name, ...(role ? { role } : {}), description };
}

/** 同一 City 的目录共用稳定地址，不能通过它取得原生对象或本机管理权限。 */
export class Directory {
  constructor(private readonly source: DirectorySource) {}
  async create_agent(id: string, name: string, description: string) {
    if (!this.source.create_agent) throw Error('Agent creation unavailable');
    return describe_agent(await this.source.create_agent(agent_identity.parse({ id, name, description })));
  }
  async list_blocks() {
    const items = await this.source.blocks?.();
    return items?.map(item => block_summary.parse(item)) ?? null;
  }
  async list_agents() { return (await this.source.agents()).map(describe_agent); }
  async get_agent(id: string) {
    const item = await this.source.agent(key.parse(id));
    return item == null ? null : describe_agent(item);
  }
  async list_workspaces() {
    const items = await this.source.workspaces();
    return items?.map(item => {
      const { id, name } = project_summary.parse(item);
      return { id, ...(name === undefined ? {} : { name }) };
    }) ?? null;
  }
}

/** 客户端和宿主按同一字段集合读取目录；新增方法必须声明其返回边界。 */
export const directory_results = {
  create_agent: agent_summary,
  list_blocks: z.array(block_summary).nullable(),
  list_agents: z.array(agent_summary),
  get_agent: agent_summary.nullable(),
  list_workspaces: z.array(project_summary).nullable(),
} satisfies { [K in keyof Directory]: z.ZodType<Awaited<ReturnType<Directory[K]>>> };

/** A project reference carries an ID, never a path or a private Agent workspace. */
export const project_id = z.string().min(1).max(256).regex(/^(?!agent-main:)[^/\\\0]+$/);
const work_identity = z.object({
  id: key, type: z.literal('work'), kind: key, workspace_id: project_id,
});

/** Host transactions return only the committed identity. No executor or location crosses the boundary. */
export class Project {
  constructor(private readonly id: string, private readonly source: DirectorySource) {}

  async create_work(agent_id: string, kind: string) {
    if (!this.source.create_work) throw Error('Project unavailable');
    const session = work_identity.parse(await this.source.create_work(key.parse(agent_id), this.id, key.parse(kind)));
    if (session.workspace_id !== this.id || session.kind !== kind) throw Error('Session address conflict');
    return session;
  }
}
export const project_results = { create_work: work_identity };

/** SDK 公开资源类型。新增普通方法只需修改对应视图。 */
export interface Resources {
  /** 当前 City 的公开目录。 */
  directory: Directory;
  /** Work creation in an explicitly selected project. */
  project: Project;
  /** 由应用命名空间定位的只读记录。 */
  records: Records;
}

/** 从 SDK 可见的方法集合推导授权动作。 */
export type RecordMethod = keyof Records;
/** 客户端只持有公开成员。 */
export type RecordReader = Pick<Records, RecordMethod>;
