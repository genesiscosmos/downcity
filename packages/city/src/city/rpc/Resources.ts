/** 公开视图是远程调用边界，生成器只读取这些视图的公开异步方法。 */
import { agent_main_workspace_owner } from "../../workspace/WorkspaceIdentity.js";
import type { StorageRecords } from '@downcity/type/workspace';
import { session_methods } from './SessionMethods.js';
import { rpc, rpc_operation } from './Kernel.js';
import { city_token_permissions } from '../../local/types/CityToken.js';
import { z } from 'zod';

export const scope_name = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/);
const key = z.string().min(1).max(512).regex(/^[^\0]+$/);
const after_key = key.optional();
const page_size = z.number().int().min(1).max(100);
const rows = z.array(z.object({ key, value: z.json() })).max(100);

/** 生成器仅对显式声明的 JSON 参数启用递归校验。 */
export type RpcJson = null | boolean | string | number | RpcJson[] | { /** 可序列化字段。 */ [key: string]: RpcJson };
/** 宿主按 SDK 作用域提供单条读写，禁止客户端跨作用域提交批次。 */
export type RecordStore = Pick<StorageRecords, 'get' | 'list' | 'atomic'>;

/** 每次调用在授权后构造，集合由宿主按首参数校验。 */
export class Records {
  constructor(private readonly store: RecordStore) {}

  /** 原子写入，不返回已有数据。 */
  @rpc(z.boolean())
  async set(table: string, id: string, value: RpcJson) {
    await this.store.atomic([{ table, mutation: { type: 'set', key: key.parse(id), value: z.json().parse(value) } }]);
    return true;
  }

  /** 缺失的记录与值为 null 的记录不同。 */
  @rpc(z.json().optional())
  async get(table: string, id: string) {
    return this.store.get(table, key.parse(id));
  }

  /** 按键稳定分页，页大小由资源层约束。 */
  @rpc(rows)
  async list(table: string, after?: string, limit = 50) {
    return rows.parse(await this.store.list(table, after_key.parse(after), page_size.parse(limit)));
  }
}

/** 目录只接收宿主本次授权后的数据，原生对象必须经过字段投影。 */
export interface DirectorySource {
  /** 宿主是否接入持久会话命令；不代表任一会话的访问权限。 */
  session_commands?: boolean;
  /** 已绑定调用者的项目文件读取，禁止传入宿主路径。 */
  read_file?(id: string, path: string): Promise<string>;
  /** 以真实 Agent 和项目身份调用允许的只读动作。 */
  read_action?(agent: string, project: string, block: string, action: string, payload: RpcJson): Promise<unknown>;
  /** 本次连接的公开权限摘要，不含 Token、账号或本机管理身份。 */
  access?(): DirectoryAccess;
  /** 已授权读取的群组身份；不含指令、成员或会话。 */
  groups?(): Promise<readonly unknown[]>;
  /** 已授权读取的服务摘要；不含账号、配置和可执行入口。 */
  services?(): Promise<readonly unknown[]>;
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
  workspaces?(): Promise<readonly unknown[] | null>;
}
const agent_summary = z.object({ id: z.string(), name: z.string(), role: z.array(z.string()).optional(), description: z.string() });
/** 公开目录只公布具有独立 City 权限的操作；私有管理名不能进入此映射。 */
const directory_sources = {
  'agents.create': { source: 'create_agent', local: 'agent.create' },
  'blocks.list': { source: 'blocks', local: 'city.blocks' },
  'workspaces.list': { source: 'workspaces', local: rpc_operation },
  'groups.list': { source: 'groups', local: rpc_operation },
  'town.services.catalog': { source: 'services', local: rpc_operation },
} as const satisfies Record<typeof city_token_permissions[number], {
  /** 网络宿主实际安装的公开数据源。 */
  source: keyof DirectorySource;
  /** 本机 SDK 使用的管理通道操作；仅用于本机匹配，绝不返回给远程。 */
  local: string;
}>;

/** 嵌入式 City 自带全部目录实现，独立 City 按握手声明筛选。 */
export function local_directory_methods(methods?: readonly string[]) {
  return city_token_permissions.filter(name => !methods || methods.includes(directory_sources[name].local));
}

const grants = z.object({ permissions: z.array(z.enum(city_token_permissions)), workspaces: z.array(key), records: z.array(scope_name),
  records_write: z.array(scope_name).optional(), files: z.array(key).optional(),
  actions: z.array(z.strictObject({ block: key, action: key })).optional(),
});
/** 能力是调用时的提示，服务端始终以当前策略再次核权。 */
export type DirectoryAccess = z.infer<typeof grants>;
const access = grants.extend({ session_methods: z.array(key).optional(), available_methods: z.array(z.enum(city_token_permissions)).optional() });
/** 只计算目录入口，项目、文件、记录和 Action 仍需检查对应资源范围。缺少通告不推断支持。 */
export function capability_snapshot(management: boolean, { available_methods, session_methods = [], ...grants }: z.infer<typeof access>) {
  const enabled_methods = city_token_permissions.filter(method =>
    available_methods?.includes(method) && grants.permissions.includes(method));
  return { management, available_methods, enabled_methods, session_methods, grants, ...grants };
}

const group_summary = z.object({ id: key, name: z.string() });
const service_summary = z.object({ downtown_id: key, id: key, name: z.string(), description: z.string().nullable() });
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
  @rpc(access)
  async capabilities(): Promise<z.infer<typeof access>> {
    if (!this.source.access) throw Error('Capabilities unavailable');
    const granted = grants.parse(this.source.access());
    const available_methods = city_token_permissions.filter(name => typeof this.source[directory_sources[name].source] === 'function');
    return { ...granted, available_methods, session_methods: this.source.session_commands ? [...session_methods] : [] };
  }
  @rpc(z.array(group_summary))
  async list_groups() {
    if (!this.source.groups) throw Error('Group directory unavailable');
    return z.array(group_summary).parse(await this.source.groups());
  }
  @rpc(z.array(service_summary))
  async list_services() {
    if (!this.source.services) throw Error('Service directory unavailable');
    return z.array(service_summary).parse(await this.source.services());
  }
  @rpc(agent_summary)
  async create_agent(id: string, name: string, description: string) {
    if (!this.source.create_agent) throw Error('Agent creation unavailable');
    return describe_agent(await this.source.create_agent(agent_identity.parse({ id, name, description })));
  }
  @rpc(z.array(block_summary).nullable())
  async list_blocks() {
    const items = await this.source.blocks?.();
    return items?.map(item => block_summary.parse(item)) ?? null;
  }
  @rpc(z.array(agent_summary))
  async list_agents() { return (await this.source.agents()).map(describe_agent); }
  @rpc(agent_summary.nullable())
  async get_agent(id: string) {
    const item = await this.source.agent(key.parse(id));
    return item == null ? null : describe_agent(item);
  }
  @rpc(z.array(project_summary).nullable())
  async list_workspaces() {
    const items = await this.source.workspaces?.();
    return items?.map(item => {
      const { id, name } = project_summary.parse(item);
      return { id, ...(name === undefined ? {} : { name }) };
    }) ?? null;
  }
}

/** 客户端和宿主按同一字段集合读取目录；新增方法必须声明其返回边界。 */

export const project_id = z.string().min(1).max(256).regex(/^[^/\\\0]+$/).refine(id => agent_main_workspace_owner(id) === undefined);
const work_identity = z.object({
  id: key, type: z.literal('work'), kind: key, workspace_id: project_id, message_count: z.number().int().nonnegative(),
});

/** Host transactions return only the committed identity. No executor or location crosses the boundary. */
export const project_file_limit = 180 * 1024;
export class Project {
  constructor(private readonly id: string, private readonly source: Pick<DirectorySource, 'create_work' | 'read_file' | 'read_action'>) {}

  /** 返回受限大小的二进制文件，base64 不依赖传输环境。 */
  @rpc(z.string().max(project_file_limit * 4 / 3))
  async read_file(relative_path: string) {
    if (!this.source.read_file) throw Error('File unavailable');
    const name = key.parse(relative_path);
    if (name !== name.trim() || !/^[^/\\:\0]+$/u.test(name) || name === '.' || name === '..') throw Error('Invalid file name');
    return this.source.read_file(this.id, name);
  }

  @rpc(z.json())
  async read_action(agent: string, block: string, action: string, payload: RpcJson) {
    if (!this.source.read_action) throw Error('Action unavailable');
    return z.json().parse(await this.source.read_action(key.parse(agent), this.id, key.parse(block), key.parse(action), payload));
  }

  @rpc(work_identity)
  async create_work(agent_id: string, kind: string) {
    if (!this.source.create_work) throw Error('Project unavailable');
    const session = work_identity.parse(await this.source.create_work(key.parse(agent_id), this.id, key.parse(kind)));
    if (session.workspace_id !== this.id || session.kind !== kind) throw Error('Session address conflict');
    return session;
  }
}

export const session_address = z.strictObject({
  agent: key, session_id: key, type: z.enum(['chat', 'work']), expected_kind: key, expected_workspace_id: key,
});
export type SessionAddress = z.infer<typeof session_address>;
const receipt = z.object({
  accepted: z.boolean(), completed: z.boolean(), turn_id: key.nullable(), request_id: key,
  execution_state: z.enum(['completed', 'not_found', 'running', 'interrupted']),
  session_address: z.object({ agent_id: key, type: z.enum(['chat', 'work']), session_id: key }),
});
/** 公开回执按协议投影，消息正文仅从已授权的会话历史读取。 */
export function public_receipt(value: unknown) {
  return { ...receipt.parse(value), result: null };
}
const branch = z.object({
  id: key, type: z.enum(['chat', 'work']), kind: key, workspace_id: key, message_count: z.number().int().nonnegative(),
});
/** 二进制预算为 256 KiB 帧预留 base64 膨胀、地址和正文空间。 */
export const session_file_limit = 180 * 1024;
const file_result = z.strictObject({
  name: z.string().min(1).max(255).regex(/^[^/\\:\x00-\x1f\x7f]+$/).refine(name => !['', '.', '..'].includes(name.trim())),
  content_base64: z.string().min(4).max(session_file_limit * 4 / 3).base64(),
});
const stop_result = z.object({ stopped: z.boolean(), turn_id: key.nullish(), reason: z.enum(['idle', 'stopped']), cancelled_queued_prompts: z.number().int().nonnegative() });
const retry_result = z.object({ accepted: z.boolean(), reason: z.string().optional(), result: z.object({ turn_id: key, success: z.boolean() }).optional() });
const submission = z.object({ request_id: key, turn_id: key });

/** 作用于已授权的活动会话。只接受公开签名，禁止透传管理命令、连接身份与模型配置。 */
export class SessionCommands {
  constructor(private readonly invoke: (method: keyof SessionCommands, input: Record<string, unknown>) => Promise<unknown>) {}

  /** 仅返回受理身份，不订阅执行流。 */
  @rpc(submission)
  async send(message: string, request_id: string) {
    return submission.parse(await this.invoke('send', { message, request_id: key.parse(request_id), no_wait: true }));
  }
  /** 附件只传文件名和原始字节，绝不接受客户端路径。 */
  @rpc(submission)
  async send_files(text: string, files: {
    /** 仅用于展示和推导媒体类型的文件名。 */ name: string;
    /** 标准 Base64 编码，不带 Data URL 前缀。 */ content_base64: string;
  }[], request_id: string) {
    const attachments = z.array(file_result).min(1).max(8).parse(files);
    const bytes = attachments.reduce((size, { content_base64 }) => {
      const padding = content_base64.endsWith('==') ? 2 : content_base64.endsWith('=') ? 1 : 0;
      return size + content_base64.length * 3 / 4 - padding;
    }, 0);
    if (bytes > session_file_limit) throw Error('Attachments too large');
    return submission.parse(await this.invoke('send_files', { text, files: attachments, request_id: key.parse(request_id) }));
  }
  /** 只读取此会话中已登记的附件 Part。 */
  @rpc(file_result)
  async read_file(message_id: string, part_id: string) {
    return file_result.parse(await this.invoke('read_file', { message_id: key.parse(message_id), part_id: key.parse(part_id) }));
  }
  /** 绑定预期 Turn，避免误停后续执行。 */
  @rpc(stop_result)
  async stop(turn_id: string) {
    const result = stop_result.parse(await this.invoke('stop', { turn_id: key.parse(turn_id) }));
    const { turn_id: stopped_turn, ...status } = result;
    return stopped_turn ? { ...status, turn_id: stopped_turn } : status;
  }
  /** 只重试指定失败步骤，回答由历史返回。 */
  @rpc(retry_result)
  async retry(message_id: string, error_part_id: string) {
    return retry_result.parse(await this.invoke('retry', { message_id: key.parse(message_id), error_part_id: key.parse(error_part_id) }));
  }
  /** 公开回执不带执行结果正文；正文只能通过有权访问的历史读取。 */
  @rpc(receipt)
  async receipt(request_id: string) {
    return receipt.parse(await this.invoke('receipt', { request_id: key.parse(request_id) }));
  }
  /** 仅允许从指定消息分支，不开放替换源历史。 */
  @rpc(branch)
  async fork(message_id: string, title?: string) {
    return branch.parse(await this.invoke('fork', { message_id: key.parse(message_id), title }));
  }
}

export interface Resources {
  /** 当前 City 的公开目录。 */
  directory: Directory;
  /** 由宿主重新确认归属的活动会话。 */
  session: SessionCommands;
  /** Work creation in an explicitly selected project. */
  project: Project;
  /** 应用命名空间内分别授权的记录读写。 */
  records: Records;
}

/** 从 SDK 可见的方法集合推导授权动作。 */
export type RecordMethod = keyof Records;
/** 客户端只持有公开成员。 */
export type RecordReader = Pick<Records, RecordMethod>;
