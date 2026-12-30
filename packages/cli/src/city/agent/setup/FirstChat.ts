/**
 * 首次日常聊天引导。只在用户选择创建并聊天或继续配置后进入，不记录引导完成标记。
 * 已提交的 Agent 和连接保留；启动、登录、选择模型与新建会话都是独立的显式动作。
 */
import { setTimeout as delay } from "node:timers/promises";
import { normalize_downtown_url } from "@downcity/city";
import { ResourceError, type TownConnection } from "@downcity/city/local";
import { CliError } from "@/shared/CliError.js";
import { t } from "@/shared/CliLocale.js";
import { ManagedTuiRuntime } from "@/shared/tui/ManagedTuiRuntime.js";
import { read_host_status } from "../../resources/HostCommands.js";
import { ResourceClient } from "../../resources/ResourceClient.js";
import type { AgentGetData } from "../../resources/ResourceResults.js";
import { call_cli_town } from "../../resources/TownClient.js";
import { listPlatformModelChoices } from "../../runtime/city-model/ExecutionModelBinding.js";
import { tui_login_terminal } from '../../tui/LoginTerminal.js';
import { login_town_connection } from "../../shared/TownLogin.js";
import prompts from "../../tui/Prompts.js";
import { chat_agent_name } from "../tui/utils/text.js";
import { city_on } from "../CityLifecycle.js";

/** 每个页面独占终端。进入登录或聊天页前必须释放当前页面。 */
async function page<T>(title: string, run: (runtime: ManagedTuiRuntime) => Promise<T>): Promise<T> {
  const runtime = new ManagedTuiRuntime({ title: `Downcity · ${title}` });
  try { return await run(runtime); }
  finally { runtime.close(); }
}

/** 已有宿主直接复用；查询失败不等于离线，绝不在错误分支启动第二个宿主。 */
async function ensure_chat_host(root: string): Promise<boolean> {
  const check = async () => (await read_host_status(root, new AbortController().signal)).data;
  let status = await check();
  while (status.state === "offline") {
    const { action } = await prompts({
      type: "select", name: "action",
      message: t({ zh: "聊天需要本机 City", en: "Chat needs a local City host" }),
      choices: [
        {
          title: t({ zh: "启动本机 City · city on", en: "Start City · city on" }), value: "start",
          description: t({ zh: "后台运行，退出聊天后仍保持运行。可用 city off 停止。", en: "Runs in the background after chat closes. Stop it with city off." }),
        },
        { title: t({ zh: "已打开 Desktop，重新检查", en: "I opened Desktop · check again" }), value: "retry" },
        { title: t({ zh: "稍后继续", en: "Set up later" }), value: "back" },
      ],
    });
    if (action !== "start" && action !== "retry") return false;
    if (action === "start") {
      // city on 返回时 RPC 可能刚就绪。只重查管理通道，不重复执行启动命令。
      try { await city_on({}); }
      catch (error) {
        if (!(error instanceof CliError)) throw error;
        const title = t({ zh: "未能启动 City", en: "City did not start" });
        await page(title, (runtime) => runtime.show_text(title, [
          error.note ?? error.message,
          t({ zh: "Agent 已保存。请运行 city status 检查后再继续。", en: "Your Agent is saved. Check city status before continuing." }),
        ].join("\n")));
        return false;
      }
      for (let attempt = 0; ; attempt++) {
        try {
          status = await check();
          if (status.state === "ready" || attempt >= 5) break;
        } catch (error) {
          if (!(error instanceof ResourceError && error.retryable) || attempt >= 5) throw error;
        }
        await delay(200);
      }
    } else status = await check();
  }
  if (!status.rpc) throw new Error(t({
    zh: "当前 City 未提供聊天连接。请检查宿主的 RPC 设置，再用 city status 确认。",
    en: "This City has no chat connection. Check its RPC settings and run city status.",
  }));
  return true;
}

/** 新增来源只接受用户提供的服务地址，保存与登录分开确认。 */
async function add_source(): Promise<void> {
  const title = t({ zh: "模型服务地址", en: "Model service URL" });
  await page(title, async (runtime) => {
    const address = await runtime.text({ title: t({ zh: "输入 Downtown 地址（不含密钥）", en: "Downtown URL (no keys)" }) });
    if (!address?.trim()) return;
    let url: string;
    try { url = normalize_downtown_url(address); }
    catch {
      await runtime.show_text(title, t({ zh: "请输入完整的 HTTP(S) 地址，不要包含账号、密码、查询参数或片段。", en: "Use an HTTP(S) URL without credentials, query or fragment." }));
      return;
    }
    const action = await runtime.select({
      title, footer: t({ zh: "Enter 确认 · Esc 取消", en: "Enter Confirm · Esc Cancel" }),
      options: [
        { label: t({ zh: "保存并查看模型", en: "Save and check models" }), value: "add", hint: url },
        { label: t({ zh: "返回", en: "Back" }), value: "back", hint: "" },
      ],
    });
    if (action === "add") await call_cli_town("town.connection.add", { url });
  });
}

/** 无可用模型时就地连接，或对用户指定的已有地址执行标准登录。 */
async function connect_source(empty: boolean): Promise<boolean> {
  const result = await call_cli_town("town.connection.list") as { items: TownConnection[] };
  const sources = result.items.filter((source) => source.status === "active" && source.source === "remote");
  const { action } = await prompts({
    type: "select", name: "action",
    message: empty ? t({ zh: "暂无可用的对话模型", en: "No chat models available" })
      : t({ zh: "模型服务", en: "Model services" }),
    subtitle: sources.length
      ? t({ zh: "登录模型服务或检查账号的模型权限", en: "Sign in or check model access for your account" })
      : t({ zh: "向团队或服务提供方获取 Downtown 地址", en: "Get a Downtown URL from your team or provider" }),
    choices: [
      ...sources.map((source) => ({
        title: t({ zh: `登录 · ${source.name}`, en: `Sign in · ${source.name}` }),
        description: source.url, value: source,
      })),
      { title: t({ zh: "添加模型服务", en: "Add a model service" }), value: "add" },
      { title: t({ zh: "查看模型列表", en: "Check models" }), value: "retry" },
      { title: t({ zh: "稍后继续", en: "Set up later" }), value: "back", description: t({ zh: "已保存的 Agent 和连接会保留", en: "Keep the saved Agent and connections" }) },
    ],
  });
  if (action === undefined || action === "back") return false;
  try {
    if (action === "add") await add_source();
    const target = sources.find((source) => source === action);
    if (target) {
      const result = await login_town_connection(target.url, undefined, tui_login_terminal);
      if (result && typeof result === "object" && "status" in result && result.status === "cancelled") {
        return false;
      }
    }
  } catch {
    // 登录失败不回显服务端响应、凭据或输入内容，也不自动重试登录。
    const title = t({ zh: "连接未完成", en: "Connection not completed" });
    await page(title, (runtime) => runtime.show_text(title, t({
      zh: "请检查服务地址、网络和登录状态。已移除的连接请先用 city towns restore <url> 恢复。",
      en: "Check the URL, network and sign-in. For a removed connection, use city towns restore <url> first.",
    })));
  }
  return true;
}

/** 选择来源明确的对话模型，目录为空与查询失败分开处理。 */
async function choose_model() {
  const title = t({ zh: "选择默认模型", en: "Choose a default model" });
  while (true) {
    const choices = await page(title, async (runtime) => {
      try {
        return await runtime.with_loading(t({ zh: "正在读取模型", en: "Loading models" }), () => listPlatformModelChoices());
      } catch {
        await runtime.show_text(title, t({
          zh: "暂时无法读取模型列表。请用 city status 检查本机服务，再从 Agent 列表继续。",
          en: "Could not load models. Check city status, then resume from your Agent list.",
        }));
        return undefined;
      }
    });
    if (!choices) return;
    if (!choices.length) {
      if (!(await connect_source(true))) return;
      continue;
    }
    const { choice } = await prompts({
      type: "select", name: "choice", message: title,
      subtitle: t({ zh: "发送消息可能产生模型费用", en: "Sending messages may incur model charges" }),
      choices: [
        ...choices.map((item) => ({ title: item.title, description: `${item.value.id} · ${item.model.source_name}`, value: item })),
        { title: t({ zh: "登录或添加其他服务", en: "Sign in or add another service" }), value: "sources" },
      ],
    });
    if (choice === "sources") {
      if (!(await connect_source(false))) return;
      continue;
    }
    return choices.find((item) => item === choice);
  }
}

/**
 * 返回进入方式，取消不创建 Session。普通用户保留原来的 Chat / Work 导航。
 * 对已存在的 Agent，根据最新版本决定是否需要配置，避免覆盖其他界面的并发修改。
 */
export async function prepare_agent_chat(agent_id: string, mode: "first" | "setup", agent_name?: string) {
  if (mode === "setup") {
    const { action } = await prompts({
      type: "select", name: "action", message: chat_agent_name(agent_id, agent_name),
      choices: [
        { title: t({ zh: "设置模型并新建对话", en: "Set up a model and start a chat" }), value: "setup",
          description: t({ zh: "日常聊天无需选择项目", en: "No project needed for everyday chat" }) },
        { title: t({ zh: "选择会话或项目", en: "Browse sessions or projects" }), value: "browse" },
      ],
    });
    if (!action) return;
    if (action === "browse") return {};
  }
  const client = new ResourceClient();
  if (!(await ensure_chat_host(client.root_path))) return;
  const agent = ((await client.call("agent.get", { id: agent_id })).data as AgentGetData).agent;
  if (!agent.registered || agent.data_missing || !agent.revision) {
    throw new Error(t({ zh: "Agent 数据不可用，请返回列表检查。", en: "Agent data is unavailable. Check the agent list." }));
  }
  if (!agent.model && !agent.definition_id) {
    const selected = await choose_model();
    if (!selected) return;
    await client.call("agent.update", { id: agent_id, model: selected.value, if_revision: agent.revision });
  }
  return { type: "chat", newSession: true };
}
