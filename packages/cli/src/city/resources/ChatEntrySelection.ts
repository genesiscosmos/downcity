/** 明确选择对话模式、项目和 Session；复用 CLI 现有页面与返回导航。 */
import { get_agent_main_workspace_id } from "@downcity/city/local";
import { ManagedTuiRuntime } from "@/shared/tui/ManagedTuiRuntime.js";
import { t } from "@/shared/CliLocale.js";
import type { tui_prompt_option } from "@/shared/types/TuiPrompt.js";
import type { ResourceClient } from "./ResourceClient.js";
import type { WorkspaceListData, SessionListData } from "./ResourceResults.js";

/** 单页终端运行时始终在进入下一页之前释放。 */
async function select_page(title: string, options: tui_prompt_option[]) {
  const runtime = new ManagedTuiRuntime({ title: `Downcity · ${title}` });
  try {
    return await runtime.select({ title, options, show_detail: true,
      footer: t({ zh: "Enter 选择 · Esc / q 返回", en: "Enter select · Esc / q back" }) });
  } finally { runtime.close(); }
}

/** 选择已有 Session 或明确新建；翻页游标只属于当前 type/Workspace。 */
async function select_session(client: ResourceClient, agent: string, type: string, workspace?: string, kind?: string) {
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
    const selected = await select_page("Sessions", [
      { label: t({ zh: "新建会话", en: "New Session" }), value: "new" },
      ...page.items.map((item) => ({ label: item.title || item.preview_text || item.id, value: `session:${item.id}`, hint: item.id })),
      ...(cursors.length > 1 ? [{ label: t({ zh: "上一页", en: "Previous page" }), value: "previous" }] : []),
      ...(page.next_cursor ? [{ label: t({ zh: "下一页", en: "Next page" }), value: "next" }] : []),
      { label: t({ zh: "返回", en: "Back" }), value: "back" },
    ]);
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
  /** 显式类型跳过模式页。 */
  type?: string;
  /** 显式项目跳过 Workspace 页。 */
  workspace?: string;
  /** 仅列出已登记项目。 */
  workspaces: WorkspaceListData["items"];
  /** 可选用途过滤。 */
  kind?: string;
}) {
  while (true) {
    const type = input.type ?? await select_page(input.agent, [
      { label: "Chat", value: "chat", hint: t({ zh: "日常对话", en: "Everyday conversation" }) },
      { label: "Work", value: "work", hint: t({ zh: "项目工作", en: "Project work" }) },
      { label: t({ zh: "返回", en: "Back" }), value: "back" },
    ]);
    if (!type || type === "back") return;
    while (true) {
      const workspace = type === "work" ? input.workspace ?? await select_workspace(input.workspaces) : undefined;
      if (type === "work" && !workspace) break;
      const selected = await select_session(client, input.agent, type, type === "chat" ? get_agent_main_workspace_id(input.agent) : workspace, input.kind ?? (type === "work" ? "work" : undefined));
      if (selected) return { type, workspace, ...selected };
      if (type !== "work" || input.workspace) break;
    }
    if (input.type) return;
  }
}

/** 新 Work 和 Work 列表都必须显式选择项目，空列表仍可正常返回。 */
export async function select_workspace(workspaces: WorkspaceListData["items"]) {
  const selected = await select_page("Workspace", [
    ...workspaces.map((item) => ({ label: item.name || item.workspace_id, value: item.workspace_id, hint: item.workspace_path ?? undefined })),
    { label: t({ zh: "返回", en: "Back" }), value: "back" },
  ]);
  return selected && selected !== "back" ? selected : undefined;
}
