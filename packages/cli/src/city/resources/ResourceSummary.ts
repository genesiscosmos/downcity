/**
 * City 只读查询的人类可读视图。只消费本次调用结果，不探测宿主、不查模型目录，
 * 不改变资源排序、稳定 ID 或原始 JSON。默认突出用户要选的对象，诊断字段按需展示。
 */
import { stripVTControlCharacters } from "node:util";
import { t } from "@/shared/CliLocale.js";
import { formatCliBlock, formatCliList, is_cli_verbose } from "@/shared/CliReporter.js";
import type { CliReportFact, CliReportListItem } from "@/shared/types/CliReporter.js";
import { format_agent_display_label } from "../agent/AgentSelection.js";
import type { AgentListData, WorkspaceListData } from "./ResourceResults.js";
import type { read_host_status } from "./HostCommands.js";

/** 终端上的每个字段只占一行，不把外部名称中的控制序列当作样式。 */
function field(value: string): string {
  return stripVTControlCharacters(value).replace(/\p{Cc}/gu, " ");
}

/** 只显示已核实的状态；离线不代表资源未加载或已停止。 */
function runtime_label(state: string): string {
  switch (state) {
    case "loaded": return t({ zh: "已加载", en: "Loaded" });
    case "unloaded": return t({ zh: "未加载", en: "Not loaded" });
    case "blocked": return t({ zh: "已阻塞", en: "Blocked" });
    default: return t({ zh: "运行状态未知", en: "Runtime unknown" });
  }
}

/** 显示完整 ID。模型来源与角色放在详细模式，缺失数据不误报为仅未配置模型。 */
function agent_row(agent: AgentListData["items"][number], verbose: boolean): CliReportListItem {
  const model = agent.model;
  const status = agent.data_missing ? t({ zh: "数据缺失", en: "Missing data" }) : runtime_label(agent.runtime_state);
  const detail = [status];
  if (model) detail.push(field(model.id));
  else if (!agent.data_missing) detail.push(t({ zh: "未设置模型", en: "No model set" }));
  const facts: CliReportFact[] = [];
  if (verbose) {
    if (model) facts.push({ label: t({ zh: "模型来源", en: "Source" }), value: field("client" in model ? model.client : model.downtown) });
    if (agent.role?.length) facts.push({ label: t({ zh: "角色", en: "Roles" }), value: field(agent.role.join(", ")) });
    if (agent.revision) facts.push({ label: t({ zh: "修订", en: "Revision" }), value: field(agent.revision) });
  }
  return { title: field(format_agent_display_label(agent)), detail: detail.join(" · "), facts };
}

/** 远程路径只标明所属主机，不把已登记推断成在线或可访问。 */
function workspace_row(item: WorkspaceListData["items"][number], verbose: boolean): CliReportListItem {
  const id = field(item.workspace_id);
  const name = field(item.name);
  const title = [name && name !== id ? name : "", id];
  if (item.internal) title.push(t({ zh: "内部", en: "Internal" }));
  else if (!item.registered) title.push(t({ zh: "未登记", en: "Unregistered" }));
  if (item.runtime_state === "blocked") title.push(runtime_label(item.runtime_state));
  if (item.path_state === "missing") title.push(t({ zh: "路径不存在", en: "Path missing" }));
  if (item.path_state === "inaccessible") title.push(t({ zh: "路径不可访问", en: "Path inaccessible" }));
  const path = item.workspace_path ? field(item.workspace_path) : t({ zh: "路径未知", en: "Unknown path" });
  const detail = item.source.kind === "ssh" ? `SSH · ${field(item.source.host)}:${path}` : path;
  const facts: CliReportFact[] = [];
  if (verbose) {
    if (item.runtime_state !== "blocked") facts.push({ label: t({ zh: "运行状态", en: "Runtime" }), value: runtime_label(item.runtime_state) });
    if (item.manager_agent_id) facts.push({ label: t({ zh: "负责人", en: "Manager" }), value: field(item.manager_agent_id) });
    if (item.revision) facts.push({ label: t({ zh: "修订", en: "Revision" }), value: field(item.revision) });
  }
  return { title: title.filter(Boolean).join(" · "), detail, facts };
}

/** 空列表和筛选无结果是不同情形；后者不能引导用户重复创建。 */
export function format_resource_list(command: "agent.list" | "workspace.list", data: unknown, input: Record<string, unknown>): string {
  const agents = command === "agent.list";
  const verbose = is_cli_verbose();
  const items = agents
    ? (data as AgentListData).items.map((agent) => agent_row(agent, verbose))
    : (data as WorkspaceListData).items.map((workspace) => workspace_row(workspace, verbose));
  const title = agents ? "Agents" : t({ zh: "工作区", en: "Workspaces" });
  if (items.length) return formatCliList({ title: `${title} · ${items.length}`, items });
  if (input.query || input.loaded || input.unloaded) {
    return formatCliBlock({ title: agents
      ? t({ zh: "没有匹配的 Agent", en: "No matching agents" })
      : t({ zh: "没有匹配的工作区", en: "No matching workspaces" }) });
  }
  return formatCliBlock({
    title: agents ? t({ zh: "还没有 Agent", en: "No agents yet" }) : t({ zh: "还没有工作区", en: "No workspaces yet" }),
    facts: [{ label: t({ zh: "下一步", en: "Next" }), value: agents ? "city agent create --help" : "city workspace register --help" }],
  });
}

/** 默认只列连接与排错所需的关键信息。完整能力目录留给详细模式和 JSON。 */
export function format_host_status(data: Awaited<ReturnType<typeof read_host_status>>["data"], root_path: string, explicit_root: boolean): string {
  const facts: CliReportFact[] = [{ label: t({ zh: "数据目录", en: "Root" }), value: field(root_path) }];
  if (data.state === "offline") {
    const start = explicit_root ? "city on --root <path>" : "city on";
    facts.push({ label: t({ zh: "下一步", en: "Next" }), value: t({ zh: `打开 Desktop 或运行 ${start}`, en: `Open Desktop or run ${start}` }) });
    return formatCliBlock({ title: "City", summary: t({ zh: "离线", en: "offline" }), facts });
  }
  const owner = data.owner === "desktop" ? "Desktop" : data.owner === "city" ? "City" : "CLI";
  facts.push({ label: "PID", value: String(data.pid) });
  const runtime = data.runtime;
  facts.push({ label: 'Version', value: runtime.version ?? '—' },
    { label: 'Protocol', value: runtime.protocol ? `${runtime.protocol} (Session ${runtime.session}, Interaction ${runtime.interaction})` : '—' },
    { label: 'Build', value: runtime.build_id?.slice(0, 12) ?? '—' });
  if (!runtime.compatible) facts.push({ label: t({ zh: '下一步', en: 'Next' }), value: t({
    zh: '业务协议不兼容。检查 SDK 和 City 版本，任务结束后再重启宿主。',
    en: 'Incompatible RPC. Check SDK and City versions; restart the host after tasks finish.',
  }) });
  else if (runtime.build_differs) facts.push({ label: 'SDK', value: t({ zh: '构建不同，协议兼容', en: 'Different build, compatible protocol' }) });
  if (data.rpc) {
    const host = field(data.rpc.host);
    const address = host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
    facts.push({ label: "RPC", value: `rpc://${address}:${data.rpc.port}` });
  }
  if (is_cli_verbose()) {
    facts.push(
      { label: t({ zh: "实例", en: "Instance" }), value: field(data.instance_id) },
      { label: t({ zh: "启动时间", en: "Started" }), value: field(data.started_at) },
      { label: t({ zh: "能力", en: "Capabilities" }), value: data.capabilities.map(field).join(", ") || "—" },
    );
  }
  return formatCliBlock({ title: `City · ${owner}`, summary: runtime.compatible ? t({ zh: "就绪", en: "ready" }) : t({ zh: "协议不兼容", en: "incompatible" }), tone: runtime.compatible ? "success" : "info", facts });
}
