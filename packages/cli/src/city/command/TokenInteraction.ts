/** City Token 交互输入；数据库操作前收集完整配置，取消不会产生写入。 */
import prompts from "@/city/tui/Prompts.js";
import { ResourceClient } from "../resources/ResourceClient.js";
import type { AgentListData } from "../resources/ResourceResults.js";
import { city_token_permissions, type CityTokenGrants, type CityTokenPermission, type CityTokenConfig, type CityTokenSummary } from "@downcity/city/local";
import type { CityTokenCommandOptions } from "@/city/types/auth/CityTokenCommand.js";

/** 新增或修改任一独立授权都应保留未指定的其他范围。 */
function has_grants(options: CityTokenCommandOptions) {
  return [options.workspaces, options.records, options.files, options.recordsWrite, options.actions].some(value => value !== undefined);
}

/** 只在没有任何修改参数时进入完整编辑流程。 */
export function interactive_token_edit(options: CityTokenCommandOptions): boolean {
  return options.permissions === undefined && !has_grants(options)
    && !options.name && options.agents === undefined && !options.allAgents && options.expiresAt === undefined && !options.neverExpires;
}

/** 空项或混用 none 时拒绝整次修改，避免误清空或意外授权。 */
function grant_list(key: Exclude<keyof CityTokenGrants, "actions">, input: string | undefined, previous?: CityTokenGrants): string[] {
  if (input === undefined) return previous?.[key] ?? [];
  if (input.trim() === "none") return [];
  const values = input.split(",").map(value => value.trim());
  if (values.some(value => !value || value === "none" || value === "*")) throw new Error(`Expected --${key} comma-separated IDs or none`);
  return [...new Set(values)];
}

function describe_grants(grants?: CityTokenGrants): string {
  if (!grants) return "项目与 Records 授权不变";
  return `项目 Work Session：${grants.workspaces.join(", ") || "无"}；Records 读取：${grants.records.join(", ") || "无"}；项目文件：${grants.files?.join(', ') || '无'}；Records 写入：${grants.records_write?.join(', ') || '无'}；Action：${grants.actions?.map(item => `${item.block}:${item.action}`).join(', ') || '无'}`;
}

/** 只有真实终端允许等待用户输入，脚本参数缺失时直接报错。 */
export function require_interactive(): void {
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error("Missing arguments: use an interactive terminal or provide complete options");
}

/** 读取单项回答，Escape 等取消作为明确终止处理。 */
export async function token_question(question: Parameters<typeof prompts>[0]): Promise<unknown> {
  require_interactive();
  const answer = await prompts(question);
  if (!Object.hasOwn(answer, "value")) throw new Error("Token operation cancelled");
  return answer.value;
}

/** 指定记录 ID 或在摘要列表选择，不加载明文。 */
export async function select_token(token_id?: string): Promise<CityTokenSummary> {
  if (token_id) return (await new ResourceClient().call("config.token.get", { token_id })).data as CityTokenSummary;
  const tokens = (await new ResourceClient().call("config.token.list")).data as CityTokenSummary[];
  if (!tokens.length) throw new Error("No City Tokens; run city token create");
  const selected = await token_question({ type: "select", name: "value", message: "选择 City Token", choices: tokens.map((item) => ({ title: item.name, description: `${item.token_id} · ${item.all_agents ? "全部 Agents（含未来）" : item.agent_ids.join(", ")} · ${item.permissions.join(", ") || "无附加权限"} · ${describe_grants(item.grants)} · ${item.expires_at ?? "永不过期"}`, value: item.token_id })) });
  return tokens.find((item) => item.token_id === selected)!;
}

/** 参数预填、交互补齐；update 只在明确提供字段时修改对应设置。 */
export async function collect_token_config(options: CityTokenCommandOptions, previous?: CityTokenSummary, client = new ResourceClient()): Promise<CityTokenConfig> {
  if (options.allAgents && options.agents !== undefined) throw new Error("--all-agents and --agents are mutually exclusive");
  if (options.neverExpires && options.expiresAt !== undefined) throw new Error("--never-expires and --expires-at are mutually exclusive");
  const interactive_edit = previous && interactive_token_edit(options);
  const grants: CityTokenGrants | undefined = previous && !has_grants(options) ? undefined : {
    workspaces: grant_list("workspaces", options.workspaces, previous?.grants),
    files: grant_list('files', options.files, previous?.grants),
    records_write: grant_list('records_write', options.recordsWrite, previous?.grants),
    actions: options.actions === undefined ? previous?.grants.actions ?? [] : options.actions.trim() === 'none' ? [] : options.actions.split(',').map(pair => {
      const [block, action, extra] = pair.trim().split(':');
      if (!block || !action || extra !== undefined) throw Error('Expected block:action');
      return { block, action };
    }),
    records: grant_list("records", options.records, previous?.grants),
  };
  const name = options.name ?? (!interactive_edit ? previous?.name : undefined) ?? String(await token_question({ type: "text", name: "value", message: "Token 名称", initial: previous?.name, validate: (value) => String(value).trim() ? true : "名称不能为空" }));
  let all_agents = options.allAgents;
  let agent_ids = options.agents?.split(",").map((id) => id.trim()).filter(Boolean);
  if (all_agents === undefined && agent_ids === undefined && previous && !interactive_edit) {
    all_agents = previous.all_agents; agent_ids = previous.agent_ids;
  }
  if (all_agents === undefined && agent_ids === undefined) {
    all_agents = await token_question({ type: "select", name: "value", message: "授权范围", choices: [{ title: "指定 Agents", value: false }, { title: "全部 Agents（包含未来创建的 Agent）", value: true }] }) === true;
    if (!all_agents) {
      const agents = ((await client.call("agent.list")).data as AgentListData).items;
      const known = new Set(agents.map((agent) => agent.agent_id));
      agent_ids = await token_question({ type: "multiselect", name: "value", message: "选择允许访问的 Agents", choices: [
        ...agents.map((agent) => ({ title: agent.name || agent.agent_id, description: `${agent.agent_id} · ${agent.description ?? ""}`, value: agent.agent_id })),
        ...(previous?.agent_ids.filter((id) => !known.has(id)).map((id) => ({ title: `${id}（已不存在）`, value: id })) ?? []),
      ], initial: previous?.agent_ids ?? [] }) as string[];
    }
  }
  if (!all_agents && !agent_ids?.length) throw new Error("必须至少选择一个 Agent");
  const registered = new Set(((await client.call("agent.list")).data as AgentListData).items.map((agent) => agent.agent_id));
  for (const id of agent_ids ?? []) if (!registered.has(id) && !previous?.agent_ids.includes(id)) throw new Error(`Agent not found: ${id}`);
  let permissions: CityTokenPermission[] | undefined;
  if (options.permissions !== undefined) {
    const values = options.permissions === "none" ? [] : options.permissions.split(",").map(value => value.trim());
    const valid = new Set<string>(city_token_permissions);
    if (values.some(value => !valid.has(value))) throw new Error(`Expected --permissions ${city_token_permissions.join(",")} or none`);
    permissions = city_token_permissions.filter(value => values.includes(value));
  } else if (interactive_edit || (!previous && !(options.name && (options.allAgents || options.agents !== undefined) && (options.neverExpires || options.expiresAt !== undefined)))) {
    permissions = await token_question({ type: "multiselect", name: "value", message: "City 权限（可不选）",
      choices: city_token_permissions.map(value => ({ title: value, value })), initial: previous?.permissions ?? [],
    }) as CityTokenPermission[];
  }
  let expires_at: string | null | undefined = options.neverExpires ? null : options.expiresAt;
  if (expires_at === undefined && previous && !interactive_edit) expires_at = previous.expires_at;
  if (expires_at === undefined) {
    const days = await token_question({ type: "select", name: "value", message: "有效期", choices: [{ title: "30 天", value: 30 }, { title: "90 天", value: 90 }, { title: "永不过期", value: 0 }, { title: "自定义 ISO8601 日期", value: -1 }] });
    expires_at = days === -1 ? String(await token_question({ type: "text", name: "value", message: "过期时间（含时区）" })) : days === 0 ? null : new Date(Date.now() + Number(days) * 86400000).toISOString();
  }
  if (expires_at !== null && (!Number.isFinite(Date.parse(expires_at)) || Date.parse(expires_at) <= Date.now())) throw new Error("Expiry must be a future ISO8601 date");
  return { name, all_agents: all_agents === true, agent_ids: all_agents ? [] : agent_ids!, expires_at, permissions, ...(grants && { grants }) };
}

/** 在写入前展示授权范围并由交互用户确认。 */
export async function confirm_token_config(config: CityTokenConfig): Promise<void> {
  const accepted = await token_question({ type: "confirm", name: "value", message: `确认：${config.name}；${config.all_agents ? "全部现有和未来 Agents" : config.agent_ids.join(", ")}；City 权限 ${config.permissions?.join(", ") || (config.permissions ? "无" : "不变")}；${describe_grants(config.grants)}；到期 ${config.expires_at ?? "永不"}`, initial: false });
  if (!accepted) throw new Error("Token operation cancelled");
}
