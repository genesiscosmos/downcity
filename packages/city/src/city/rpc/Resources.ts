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
  /** 当前可见的 Agent 集合。 */
  agents(): Promise<readonly unknown[]>;
  /** 不存在或不可见时统一返回 null。 */
  agent(id: string): Promise<unknown>;
  /** 未启用项目目录时返回 null，区别于空集合。 */
  workspaces(): Promise<readonly unknown[] | null>;
}
const agent_summary = z.object({ id: z.string(), name: z.string(), role: z.array(z.string()).optional(), description: z.string() });
const project_summary = z.object({ id: z.string(), name: z.string().optional() });

/** 仅投影公共字段；显式去掉可选的 undefined，保证进程内与网络 JSON 相同。 */
function describe_agent(value: unknown) {
  const { id, name, role, description } = agent_summary.parse(value);
  return { id, name, ...(role ? { role } : {}), description };
}

/** 同一 City 的目录共用稳定地址，不能通过它取得原生对象或本机管理权限。 */
export class Directory {
  constructor(private readonly source: DirectorySource) {}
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
  list_agents: z.array(agent_summary),
  get_agent: agent_summary.nullable(),
  list_workspaces: z.array(project_summary).nullable(),
} satisfies { [K in keyof Directory]: z.ZodType<Awaited<ReturnType<Directory[K]>>> };

/** SDK 公开资源类型。新增普通方法只需修改对应视图。 */
export interface Resources {
  /** 当前 City 的公开目录。 */
  directory: Directory;
  /** 由应用命名空间定位的只读记录。 */
  records: Records;
}

/** 从 SDK 可见的方法集合推导授权动作。 */
export type RecordMethod = keyof Records;
/** 客户端只持有公开成员。 */
export type RecordReader = Pick<Records, RecordMethod>;
