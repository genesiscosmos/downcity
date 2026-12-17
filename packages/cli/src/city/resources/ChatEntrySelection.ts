/** 明确选择对话模式、项目和 Session；复用 CLI 现有页面与返回导航。 */
import { get_agent_main_workspace_id } from "@downcity/city/local";
import { ManagedTuiRuntime } from "@/shared/tui/ManagedTuiRuntime.js";
import { chat_agent_name, display_text, session_list_title } from "../agent/tui/utils/text.js";
import { formatRelativeTime } from "../agent/tui/utils/time.js";
import { t } from "@/shared/CliLocale.js";
import type { tui_prompt_option } from "@/shared/types/TuiPrompt.js";
import type { ResourceClient } from "./ResourceClient.js";
import type { WorkspaceListData, SessionListData } from "./ResourceResults.js";

/** 单页终端运行时始终在进入下一页之前释放。 */
async function select_page(title: string, options: tui_prompt_option[], focus?: string) {
  const runtime = new ManagedTuiRuntime({ title: `Downcity · ${title}` });
  try {
    return await runtime.select({ title, options, show_detail: true,
      initial_index: Math.max(0, options.findIndex((item) => item.value === focus)),
      footer: t({ zh: "Enter 选择 · Esc / q 返回", en: "Enter select · Esc / q back" }) });
  } finally { runtime.close(); }
}

/** 会话项的值只用于路由。预览、消息数和更新时间帮助用户区分同名会话。 */
function session_option(item: SessionListData["items"][number]): tui_prompt_option {
  const count = item.message_count;
  const title = display_text(item.title);
  const preview = display_text(item.preview_text);
  const facts = [
    item.runtime?.state === "running" ? t({ zh: "运行中", en: "Running" }) : "",
    t({ zh: `${count} 条消息`, en: `${count} ${count === 1 ? "message" : "messages"}` }),
    item.updated_at ? formatRelativeTime(Date.parse(item.updated_at)) : "",
    title && preview !== title ? preview : "",
  ];
  return { label: session_list_title(title, preview), value: `session:${item.id}`, hint: facts.filter(Boolean).join(" · ") };
}

/** 选择已有 Session 或明确新建；翻页游标只属于当前 type/Workspace。 */
async function select_session(client: ResourceClient, title: string, agent: string, type: string, workspace?: string, kind?: string) {
  const cursors: (string | undefined)[] = [undefined];
  const pages = new Map<string | undefined, SessionListData>();
  while (true) {
    const cursor = cursors.at(-1);
    let page = pages.get(cursor);
    if (!page) {
      try {
        const result = await client.call("session.list", { agent, type, ...(workspace ? { workspace } : {}), kind, limit: 20, cursor });
        page = result.data as SessionListData;
        pages.set(cursor, page);
      } catch (error) {
        if (error instanceof Error && "code" in error && error.code === "cursor_expired") { cursors.splice(1); pages.clear(); continue; }
        throw error;
      }
    }
    const create = {
      label: t({ zh: "新建会话", en: "New session" }), value: "new",
      hint: page.total ? "" : t({ zh: "还没有会话，按 Enter 开始。", en: "No sessions yet. Press Enter to start." }),
    };
    const selected = await select_page(title, [
      create,
      ...page.items.map(session_option),
      ...(cursors.length > 1 ? [{ label: t({ zh: "上一页", en: "Previous page" }), value: "previous", hint: "" }] : []),
      ...(page.next_cursor ? [{ label: t({ zh: "下一页", en: "Next page" }), value: "next", hint: "" }] : []),
      { label: t({ zh: "返回", en: "Back" }), value: "back", hint: "" },
    ], page.items.length ? `session:${page.items[0].id}` : "new");
    if (!selected || selected === "back") return;
    if (selected === "next" && page.next_cursor) { cursors.push(page.next_cursor); continue; }
    if (selected === "previous") { cursors.pop(); continue; }
    if (selected === "new") return { new_session: true };
    if (selected.startsWith("session:")) return { session_id: selected.slice(8) };
  }
}

/** 返回上一级重新选择；取消不会创建 Session 或隐式进入最近会话。 */
export async function select_chat_entry(client: ResourceClient, input: {
  /** 完整 Agent 标识。 */
  agent: string;
  /** 入口已解析的展示名，不使用 ID 作为页面标题。 */
  agent_name?: string;
  /** 显式类型跳过模式页。 */
  type?: string;
  /** 显式项目跳过 Workspace 页。 */
  workspace?: string;
  /** 仅列出已登记项目。 */
  workspaces: WorkspaceListData["items"];
  /** 可选用途过滤。 */
  kind?: string;
}) {
  const name = chat_agent_name(input.agent, input.agent_name);
  const chat = t({ zh: "日常对话", en: "Chat" });
  const work = t({ zh: "项目工作", en: "Work" });
  let last_mode: string | undefined;
  let last_workspace: string | undefined;
  while (true) {
    const type = input.type ?? await select_page(name, [
      { label: chat, value: "chat", hint: t({ zh: "无需选择项目", en: "No project needed" }) },
      { label: work, value: "work", hint: t({ zh: "选择一个工作区", en: "Choose a workspace" }) },
      { label: t({ zh: "返回", en: "Back" }), value: "back", hint: "" },
    ], last_mode);
    if (!type || type === "back") return;
    last_mode = type;
    while (true) {
      const workspace = type === "work" ? input.workspace ?? await select_workspace(input.workspaces, last_workspace) : undefined;
      if (type === "work" && !workspace) break;
      if (workspace) last_workspace = workspace;
      const project = input.workspaces.find((item) => item.workspace_id === workspace);
      const context = type === "chat" ? chat : display_text(project?.name) || work;
      const selected = await select_session(client, `${name} · ${context}`, input.agent, type,
        type === "chat" ? get_agent_main_workspace_id(input.agent) : workspace,
        input.kind ?? (type === "work" ? "work" : undefined));
      if (selected) return { type, workspace, ...selected };
      if (type !== "work" || input.workspace) break;
    }
    if (input.type) return;
  }
}

/** 新 Work 和 Work 列表都必须显式选择项目；空列表告诉用户如何登记。 */
export async function select_workspace(workspaces: WorkspaceListData["items"], last_workspace?: string) {
  const title = t({ zh: "选择工作区", en: "Choose a workspace" });
  const selected = await select_page(title, [
    ...workspaces.map((item) => ({
      label: display_text(item.name) || display_text(item.workspace_path) || title,
      value: `workspace:${item.workspace_id}`,
      hint: display_text(item.workspace_path),
    })),
    { label: t({ zh: "返回", en: "Back" }), value: "back", hint: workspaces.length ? "" : t({
      zh: "还没有工作区。请先在项目目录运行 city workspace register .",
      en: "No workspaces yet. Run city workspace register . in a project directory.",
    }) },
  ], last_workspace ? `workspace:${last_workspace}` : undefined);
  return selected?.startsWith("workspace:") ? selected.slice("workspace:".length) : undefined;
}
