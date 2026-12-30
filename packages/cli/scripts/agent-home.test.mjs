/** Agent 首页回归：使用编译后的页面和真实列表组件，隔离终端与持久化。 */
import { DowntownAccount } from "@downcity/downtown";
import { CityClient } from "@downcity/client";
import { LocalHostClient } from "@downcity/city/local";
import { prepare_agent_chat } from "../bin/city/agent/setup/FirstChat.js";
import { select_chat_entry } from "../bin/city/resources/ChatEntrySelection.js";
import { resolve_chat_entry } from "../bin/city/resources/ChatEntry.js";
import { MessageListComponent } from "../bin/city/agent/tui/components/MessageList.js";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { stripVTControlCharacters as plain } from "node:util";
import test from "node:test";
import { ProcessTerminal, visibleWidth } from "@earendil-works/pi-tui";
import { runInteractiveCityManager } from "../bin/city/shared/CityManager.js";
import { ResourceClient } from "../bin/city/resources/ResourceClient.js";
import { ManagedTuiRuntime } from "../bin/shared/tui/ManagedTuiRuntime.js";
import { TuiSelectComponent, TuiTextViewComponent } from "../bin/shared/tui/TuiComponents.js";
import { setCliLocale } from "../bin/shared/CliLocale.js";

/** 只替换终端边界，使用真实选择逻辑检查选中值和分组。 */
function setup_home(ctx, locale) {
  setCliLocale(locale);
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "city-first-chat-"));
  const previous_root = process.env.DC_PLATFORM_ROOT;
  process.env.DC_PLATFORM_ROOT = path.join(home, "fresh");
  ctx.after(() => {
    if (previous_root === undefined) delete process.env.DC_PLATFORM_ROOT;
    else process.env.DC_PLATFORM_ROOT = previous_root;
    fs.rmSync(home, { recursive: true, force: true });
    setCliLocale("en");
  });
  for (const stream of [process.stdin, process.stdout]) {
    const previous = Object.getOwnPropertyDescriptor(stream, "isTTY");
    Object.defineProperty(stream, "isTTY", { value: true, configurable: true });
    ctx.after(() => {
      if (previous) Object.defineProperty(stream, "isTTY", previous);
      else delete stream.isTTY;
    });
  }
  for (const key of ["setTitle", "showCursor", "write"]) ctx.mock.method(ProcessTerminal.prototype, key, () => {});
  const runtime = ManagedTuiRuntime.prototype;
  ctx.mock.method(runtime, "with_loading", async (_, task) => task());
  ctx.mock.method(runtime, "show_message", async (_, message) => assert.fail(message));
  const screens = [];
  const actions = [];
  ctx.mock.method(runtime, "select", async (input) => {
    const view = new TuiSelectComponent({ ...input, show_detail: input.show_detail ?? true, on_finish() {} });
    const lines = view.render(34).map(plain);
    assert.ok(lines.every((line) => visibleWidth(line) < 34));
    screens.push(lines.join("\n"));
    assert.ok(actions.length, "Unexpected menu");
    const next = actions.shift();
    if (next) assert.ok(input.options.some((item) => !item.disabled && item.value === next));
    return next;
  });
  return { screens, actions, runtime };
}

test("取消草稿不创建；确认仅写入一次，按返回的 ID 定位同名命令 Agent", async (ctx) => {
  const { screens, actions, runtime } = setup_home(ctx, "zh");
  const items = [];
  const writes = [];
  ctx.mock.method(ResourceClient.prototype, "call", async (method, input) => {
    if (method === "agent.list") return { data: { items } };
    assert.equal(method, "agent.create");
    writes.push(input);
    const agent = { name: input.name, agent_id: "help" };
    items.push({ name: "Other", agent_id: "other" }, agent);
    return { data: { agent } };
  });
  const inputs = ["Draft", "Reviewer", "测试， 编辑", undefined];
  ctx.mock.method(runtime, "text", async () => inputs.shift());
  actions.push("create", undefined, "create", "roles", "description", "create", undefined);
  await runInteractiveCityManager({ program: {} });
  assert.match(screens[0], /❯ 创建第一个 Agent/u);
  assert.match(screens[2], /❯ 创建第一个 Agent/u);
  assert.deepEqual(writes, [{ name: "Reviewer", role: ["测试", "编辑"], description: "" }]);
  assert.match(screens.at(-1), /❯ Reviewer\n/u);
  assert.doesNotMatch(screens.at(-1), /Reviewer · help/u);
});

test("帮助页等待关闭，返回仍选中命令帮助", async (ctx) => {
  const { screens, actions, runtime } = setup_home(ctx, "en");
  ctx.mock.method(ResourceClient.prototype, "call", async () => ({ data: { items: [] } }));
  const read = ctx.mock.method(runtime, "show_text", async (title, text) => {
    assert.equal(title, "Command help");
    assert.equal(text, "Usage: city");
  });
  actions.push("help", undefined);
  await runInteractiveCityManager({ program: { helpInformation: () => "Usage: city\n" } });
  assert.equal(read.mock.callCount(), 1);
  assert.match(screens.at(-1), /❯ Command help/u);
});

test("窄屏帮助页滚到底后能立即向上滚动一行", () => {
  const view = new TuiTextViewComponent({ title: "命令帮助", footer: "Esc Back · ↑↓ Scroll · PgUp/PgDn Page", content: Array.from({ length: 1000 }, (_, index) => `line ${index}`).join("\n"), on_finish() {} });
  for (let i = 0; i < 1100; i++) view.handleInput("\x1b[6~");
  const bottom = view.render(26).map(plain);
  assert.ok(bottom.every((line) => visibleWidth(line) < 26));
  assert.equal(bottom.at(-1), "line 999");
  view.handleInput("\x1b[A");
  assert.equal(plain(view.render(26).at(-1)), "line 998");
});


/** 用已连接的模拟宿主验证真正的 ResourceClient 与 Town 目录调用，禁止外部请求。 */
function mock_host(ctx, dispatch) {
  const calls = [];
  const host = async () => ({
    state: { owner: "desktop", instance_id: "demo", rpc_host: "127.0.0.1", rpc_port: 15314 },
    capabilities: [],
    async call(method, input) {
      calls.push([method, input]);
      return dispatch(method, input);
    },
    async close() {},
  });
  ctx.mock.method(LocalHostClient, "inspect", host);
  ctx.mock.method(LocalHostClient, "connect", host);
  ctx.mock.method(CityClient.prototype, "city", async () => ({
    mode: "local",
    agents: { ref: agent => ({ sessions: { async create(options) {
      const input = { agent, ...options };
      calls.push(["session.create", input]);
      return (await dispatch("session.create", input)).session;
    } } }) },
  }));
  return calls;
}

const agent = { agent_id: "ada", revision: "original", registered: true, model: null };
const models = ["A", "B"].map((source_name) => ({
  id: "shared", name: "Chat", source_name, modalities: ["text"], model: { downtown: source_name, id: "shared" },
}));

test("首次保存后取消启动：只创建一次，返回原 Agent，无 Session 或隐式连接", async (ctx) => {
  const { actions, screens, runtime } = setup_home(ctx, "zh");
  const inspect = ctx.mock.method(LocalHostClient, "inspect", async () => null);
  const connect = ctx.mock.method(LocalHostClient, "connect", async () => null);
  ctx.mock.method(runtime, "text", async () => "Ada");
  actions.push("create", "start", undefined, undefined);
  await runInteractiveCityManager({ program: {} });
  assert.match(screens[1], /创建并开始聊天/);
  assert.match(screens[2], /启动本机 City/);
  assert.match(screens.at(-1), /❯ Ada\n/);
  const result = await new ResourceClient().call("agent.list");
  assert.equal(result.data.total, 1);
  assert.equal(result.data.items[0].model, null);
  assert.equal(inspect.mock.callCount(), 1);
  assert.equal(connect.mock.callCount(), 4);
});

test("首次聊天显式选择同名模型的来源并新建私有 Chat，不登记项目或自动发送", async (ctx) => {
  const { actions } = setup_home(ctx, "en");
  const calls = mock_host(ctx, (method) => {
    if (method === "agent.get") return { agent };
    if (method === "town.models") return { items: models };
    if (method === "agent.update") return { agent: { ...agent, model: models[1].model } };
    if (method === "session.create") return { session: { id: "chat-1", workspace_id: "agent-main:ada", kind: "cli" } };
    assert.fail(method);
  });
  actions.push("choice:1");
  const options = await prepare_agent_chat("ada", "first");
  assert.deepEqual(options, { type: "chat", newSession: true });
  const entry = await resolve_chat_entry(new ResourceClient(), { agent: "ada", type: options.type, new_session: options.newSession, interactive: true });
  assert.equal(entry.workspace_id, "agent-main:ada");
  assert.deepEqual(calls.map(([method]) => method), ["agent.get", "town.models", "agent.update", "session.create"]);
  assert.deepEqual(calls[2][1], { id: "ada", model: models[1].model, if_revision: "original" });
  assert.deepEqual(calls[3][1], { agent: "ada", type: "chat", kind: "cli", workspace_id: undefined });
});

test("模型目录为空：确认保存用户输入的来源后刷新，取消选模型不改 Agent", async (ctx) => {
  const { actions, runtime } = setup_home(ctx, "zh");
  let added = false;
  const calls = mock_host(ctx, (method, input) => {
    if (method === "agent.get") return { agent };
    if (method === "town.models") return { items: added ? models : [] };
    if (method === "town.connection.list") return { items: [] };
    if (method === "town.connection.add") {
      assert.equal(input.url, "https://team.example.com");
      added = true;
      return {};
    }
    assert.fail(method);
  });
  ctx.mock.method(runtime, "text", async () => "https://team.example.com/");
  actions.push("choice:0", "choice:0", "add", undefined);
  assert.equal(await prepare_agent_chat("ada", "setup"), undefined);
  assert.deepEqual(calls.map(([method]) => method), ["agent.get", "town.models", "town.connection.list", "town.connection.add", "town.models"]);
});

test("已配置的 Agent 复用模型，不重新建立来源；普通浏览不启动宿主", async (ctx) => {
  const { actions } = setup_home(ctx, "en");
  const calls = mock_host(ctx, () => ({ agent: { ...agent, model: models[0].model } }));
  actions.push("choice:1");
  assert.deepEqual(await prepare_agent_chat("ada", "setup"), {});
  assert.equal(calls.length, 0);
  assert.deepEqual(await prepare_agent_chat("ada", "first"), { type: "chat", newSession: true });
  assert.deepEqual(calls.map(([method]) => method), ["agent.get"]);
});

test("空聊天示例不写入历史，已有内容时不展示", () => {
  let idle = false;
  const list = new MessageListComponent({ agent_name: "Ada", get_viewport_height: () => 10, show_empty_hint: () => idle });
  assert.deepEqual(list.render(80), []);
  idle = true;
  assert.match(list.render(80).join("\n"), /Try asking/);
  assert.equal(list.item_count, 0);
  list.add_notice({ id: "test", kind: "local-status", text: "hello", created_at: 1 });
  assert.doesNotMatch(list.render(80).join("\n"), /Try asking/);
});


test("取消服务登录不提交账户，也不创建会话", async (ctx) => {
  const { actions } = setup_home(ctx, "zh");
  const source = { url: "https://example.com", name: "Team", source: "remote", status: "active", revision: 2 };
  const calls = mock_host(ctx, (method) => {
    if (method === "agent.get") return { agent };
    if (method === "town.models") return { items: [] };
    if (method === "town.connection.list") return { items: [source] };
    if (method === "town.connection.get") return source;
    assert.fail(method);
  });
  const providers = ctx.mock.method(DowntownAccount.prototype, "providers", async () => [
    { type: "input", id: "email", enabled: true, login_enabled: true },
  ]);
  actions.push("choice:0", undefined);
  assert.equal(await prepare_agent_chat("ada", "first"), undefined);
  assert.equal(providers.mock.callCount(), 1);
  assert.deepEqual(calls.map(([method]) => method), ["agent.get", "town.models", "town.connection.list", "town.connection.get"]);
});

test("读取模型失败不当作空目录，不泄露响应，允许之后继续", async (ctx) => {
  const { runtime } = setup_home(ctx, "zh");
  const calls = mock_host(ctx, (method) => {
    if (method === "agent.get") return { agent };
    throw new Error("RAW_RESPONSE");
  });
  const show = ctx.mock.method(runtime, "show_text", async (_, text) => {
    assert.match(text, /city status/);
    assert.doesNotMatch(text, /RAW_RESPONSE/);
  });
  assert.equal(await prepare_agent_chat("ada", "first"), undefined);
  assert.equal(show.mock.callCount(), 1);
  assert.deepEqual(calls.map(([method]) => method), ["agent.get", "town.models"]);
});


test("工作会话返回时恢复项目和模式，列表显示名字、预览和时间，不泄露编号", async ctx => {
  const { screens, actions } = setup_home(ctx, "zh");
  const client = { async call(method, input) {
    assert.equal(method, "session.list");
    assert.equal(input.agent, "cheng_xu_yuan");
    assert.equal(input.workspace, "second");
    return { data: { total: 1, items: [{ id: "internal-uuid", title: null, preview_text: "版本计划", updated_at: new Date().toISOString(), message_count: 3 }] } };
  } };
  actions.push("work", "workspace:second", undefined, undefined, undefined);
  const selection = await select_chat_entry(client, {
    agent: "cheng_xu_yuan", agent_name: "Ada Lovelace",
    workspaces: [{ workspace_id: "first", name: "文档" }, { workspace_id: "second", name: "产品" }],
  });
  assert.equal(selection, undefined);
  assert.match(screens[2], /Ada Lovelace · 产品[\s\S]*❯ 版本计划[\s\S]*3 条消息 · 刚刚/);
  assert.match(screens[3], /❯ 产品/);
  assert.match(screens[4], /❯ 项目工作/);
  assert.doesNotMatch(screens.join("\n"), /cheng_xu_yuan|internal-uuid|workspace:second|\bback\b/);
});
