/** Chat TUI 输入框、上下文栏和会话切换；只模拟终端 I/O 与远程服务。 */
import assert from "node:assert/strict";
import test from "node:test";
import { stripVTControlCharacters } from "node:util";
import chalk from "chalk";
import { ProcessTerminal, visibleWidth } from "@earendil-works/pi-tui";
import { run_agent_chat_navigation } from "../bin/city/agent/AgentChatNavigation.js";
import { AgentChatTuiCoordinator } from "../bin/city/agent/tui/AgentChatTuiCoordinator.js";
import { AgentHeaderComponent } from "../bin/city/agent/tui/components/AgentHeader.js";
import { ChatFooterComponent } from "../bin/city/agent/tui/components/ChatFooter.js";
import { CommandHelpPanelComponent } from "../bin/city/agent/tui/components/CommandHelpPanel.js";
import { InlinePanelSlotComponent } from "../bin/city/agent/tui/components/InlinePanelSlot.js";
import { ChatEditorComponent } from "../bin/city/agent/tui/components/ChatEditor.js";
import { setCliLocale } from "../bin/shared/CliLocale.js";
import { SessionPickerComponent } from "../bin/city/agent/tui/dialogs/SessionPicker.js";

/** 保留可见文案以验证不同主题下的按键提示。 */
function plain(lines) {
  return lines.map((line) => stripVTControlCharacters(line));
}

test("Header 与 Footer 在宽屏和窄屏下保持上下文与操作层级", () => {
  const app_state = {
    agent_name: "小鹿",
    session_id: "session-123456789",
    live_execution: false,
    prompt_pending: false,
    session_title: "Build diagnostics",
    model_label: "GPT-5.6 Codex",
    is_executing: false,
    transcript_scroll_offset: 0,
  };
  const header = new AgentHeaderComponent(app_state);
  const footer = new ChatFooterComponent(app_state);

  for (const width of [96, 48, 24]) {
    const header_lines = header.render(width);
    const footer_lines = footer.render(width);
    assert.ok([...header_lines, ...footer_lines].every((line) => visibleWidth(line) <= width));
    assert.match(plain(header_lines).join("\n"), /小鹿 · Build/);
    assert.match(plain(header_lines).join("\n"), /Model: GPT-5.6 Codex/);
  }
  assert.equal(header.render(96).length, 2);
  app_state.session_title = "long session name ".repeat(12);
  assert.match(plain(header.render(32)).join("\n"), /Model: GPT-5.6 Codex/);
  app_state.model_label = undefined;
  assert.doesNotMatch(plain(header.render(32)).join("\n"), /Model:|Unknown/);
  assert.equal(header.render(32).length, 2);
  assert.match(plain(footer.render(96))[0], /Enter send.*Ctrl\+J newline.*\/session/);
  assert.deepEqual(new ChatFooterComponent(app_state, () => false).render(96), []);

  app_state.transcript_scroll_offset = 9;
  footer.set_state(app_state);
  assert.match(plain(footer.render(48)).join("\n"), /HISTORY · 9 lines/);

  app_state.transcript_scroll_offset = 0;
  app_state.prompt_pending = true;
  assert.match(plain(footer.render(96))[0], /Enter queue/);
  app_state.prompt_pending = false;
  app_state.live_execution = true;
  const busy = plain(footer.render(96))[0];
  assert.match(busy, /Enter queue.*Ctrl\+C exit chat/);
  assert.doesNotMatch(busy, /stop turn|\/session|edit queue/);
});

test("输入提示不写入草稿，Ctrl+J 换行，Enter 仅提交用户内容", () => {
  const editor = new ChatEditorComponent({ terminal: { rows: 24 }, requestRender() {} });
  editor.focused = true;
  let submitted;
  editor.on_submit = (text) => { submitted = text; };
  assert.equal(editor.getText(), "");
  assert.match(plain(editor.render(44))[1], /\/ commands · @ files/);
  for (const width of [16, 24, 44, 80]) assert.ok(editor.render(width).every((line) => visibleWidth(line) <= width));
  editor.handleInput("a");
  assert.doesNotMatch(plain(editor.render(44))[1], /commands/);
  editor.handleInput("\n");
  editor.handleInput("b");
  assert.equal(submitted, undefined);
  editor.handleInput("\r");
  assert.equal(submitted, "a\nb");
});

test("内联槽位空闲时不占高度并把输入转交给下方面板", () => {
  const slot = new InlinePanelSlotComponent();
  assert.deepEqual(slot.render(64), []);

  let closed = false;
  slot.show(new CommandHelpPanelComponent(() => {
    closed = true;
    slot.clear();
  }));
  assert.match(plain(slot.render(64)).join("\n"), /Slash commands/);
  slot.handleInput("\u001B");
  assert.equal(closed, true);
  assert.deepEqual(slot.render(64), []);
});

test("Session Picker 在输入框下方保持搜索和选择能力", () => {
  const slot = new InlinePanelSlotComponent();
  let selected_session;
  slot.show(new SessionPickerComponent({
    sessions: [{
      id: "session-2",
      title: "Second session",
      message_count: 2,
      executing: false,
    }],
    current_session_id: "default",
    on_select: (result) => {
      selected_session = result;
    },
    on_cancel: () => {},
  }));
  for (const character of "second") slot.handleInput(character);
  assert.match(plain(slot.render(64)).join("\n"), /Search: second/);
  slot.handleInput("\r");
  assert.deepEqual(selected_session, { kind: "session", session_id: "session-2" });
});

test("会话选择器支持中文、表情退格、粘贴 ID 和二次 Esc 退出", (ctx) => {
  setCliLocale("zh");
  ctx.after(() => setCliLocale("en"));
  const sessions = ["首页", "模型测试", "回归测试".repeat(15)].map((title, index) => ({ id: `session-${index}`, title, message_count: 2 }));
  const selected = [];
  let closed = false;
  const picker = new SessionPickerComponent({ sessions, current_session_id: "session-2", max_visible: 2,
    on_select: (item) => selected.push(item), on_cancel: () => { closed = true; } });
  assert.match(plain(picker.render(26)).join("\n"), /❯ .*← 当前/);
  picker.handleInput("\r");
  picker.handleInput("模型");
  picker.handleInput("👨‍💻");
  assert.match(plain(picker.render(40)).join("\n"), /没有匹配/);
  picker.handleInput("\r");
  picker.handleInput("\x7f");
  assert.match(plain(picker.render(40)).join("\n"), /搜索：模型\n/);
  picker.handleInput("\r");
  picker.handleInput("\x1b");
  picker.handleInput("\x1b[200~SESSION-0\x1b[201~");
  picker.handleInput("\r");
  assert.deepEqual(selected.map((item) => item.session_id), ["session-2", "session-1", "session-0"]);
  picker.handleInput("\x1b");
  assert.equal(closed, false);
  picker.handleInput("\x1b");
  assert.equal(closed, true);
});

/** 仅替换终端 I/O 和远程服务，走真实按键分发、订阅及焦点切换。 */
test("/session 从输入框打开，切换会话后恢复编辑器并更新模型", async (ctx) => {
  const frames = [];
  let send;
  const terminal = ProcessTerminal.prototype;
  ctx.mock.getter(terminal, "columns", () => 80);
  ctx.mock.getter(terminal, "rows", () => 24);
  ctx.mock.method(terminal, "start", (on_input) => { send = on_input; });
  for (const key of ["setTitle", "hideCursor", "showCursor", "stop"]) ctx.mock.method(terminal, key, () => {});
  ctx.mock.method(terminal, "write", (data) => {
    if (data.includes("\x1b[2J")) frames.push(plain([data])[0]);
  });
  const items = [{ id: "one", title: "First", message_count: 0 }, { id: "two", title: "第二次讨论", message_count: 0 }];
  const activated = [];
  let resolve_list;
  const sessions = {
    async list() { return await new Promise((resolve) => { resolve_list = resolve; }); },
    async get(id) {
      activated.push(id);
      return {
        subscribe() { return () => {}; },
        async get_info() { return { ...items.find((item) => item.id === id), model_label: `Model-${id}` }; },
        async status() { return { id, state: "idle", live_execution: false }; },
        async messages() { return { items: [] }; },
        async interactions() { return []; },
      };
    },
  };
  const chat = new AgentChatTuiCoordinator({ agent_name: "Ada Lovelace", session_id: "one", remote_agent: { sessions } });
  const result = chat.run();
  const flush = () => new Promise((resolve) => setImmediate(resolve));
  try {
    await flush();
    assert.match(frames.at(-1), /Model-one/);
    for (const key of "/session\r") send(key);
    await flush();
    assert.match(frames.at(-1), /Loading sessions/);
    const late = resolve_list;
    send("\x1b");
    await flush();
    assert.match(frames.at(-1), /Enter send/);
    for (const key of "/session\r") send(key);
    await flush();
    late({ items: [] });
    await flush();
    assert.match(frames.at(-1), /Loading sessions/);
    resolve_list({ items });
    await flush();
    assert.match(frames.at(-1), /type to search/);
    assert.doesNotMatch(frames.at(-1), /Enter send/);
    send("\r");
    await flush();
    assert.deepEqual(activated, ["one"]);
    for (const key of "/session\r") send(key);
    await flush();
    send("第二次");
    send("\r");
    await flush();
    assert.deepEqual(activated, ["one"]);
    resolve_list({ items });
    await flush();
    assert.match(frames.at(-1), /Search: 第二次/);
    send("\r");
    await flush();
    assert.deepEqual(activated, ["one", "two"]);
    assert.match(frames.at(-1), /Model-two/);
    assert.match(frames.at(-1), /Ada Lovelace · 第二次讨论/);
    assert.match(frames.at(-1), /Enter send/);
    send("x");
    await flush();
    assert.match(frames.at(-1), /> x/);
  } finally {
    await chat.stop();
  }
  assert.deepEqual(await result, { action: "exit", session_id: "two" });
});


/** 新建请求未完成时旧会话仍在订阅，草稿不能交给它或在切换后自动发送。 */
test("慢速新建、快照失败和重试期间保留草稿，只向就绪的新会话发送一次", async (ctx) => {
  setCliLocale("zh");
  ctx.after(() => setCliLocale("en"));
  let frame, send;
  const terminal = ProcessTerminal.prototype;
  ctx.mock.getter(terminal, "columns", () => 24);
  ctx.mock.getter(terminal, "rows", () => 12);
  ctx.mock.method(terminal, "start", (input) => { send = input; });
  for (const key of ["setTitle", "hideCursor", "showCursor", "stop"]) ctx.mock.method(terminal, key, () => {});
  ctx.mock.method(terminal, "write", data => {
    if (data.includes("\x1b[2J")) frame = stripVTControlCharacters(data);
  });
  const created = Promise.withResolvers();
  const snapshot = Promise.withResolvers();
  const sent = [];
  let attempts = 0;
  const sessions = {
    create: ctx.mock.fn(() => created.promise),
    async get(id) {
      return {
        subscribe() { return () => {}; },
        async get_info() { return { title: id === "a" ? "之前" : "现在" }; },
        async status() { return { id, state: "idle", live_execution: false }; },
        async messages() { return id === "b" && !attempts++ ? snapshot.promise : { items: [] }; },
        async interactions() { return []; },
        async prompt({ query }) { sent.push([id, query]); return { finished: Promise.resolve({ success: true }) }; },
      };
    },
  };
  const chat = new AgentChatTuiCoordinator({ agent_name: "Ada", session_id: "a", remote_agent: { sessions } });
  const done = chat.run();
  const type = async (keys = "") => {
    for (const key of keys) send(key);
    await new Promise(resolve => setImmediate(resolve));
  };
  try {
    await type();
    assert.match(frame, /Enter 发送.*Ctrl\+C 退出/);
    await type("/new\r草稿\r\r");
    assert.match(frame, /草稿[\s\S]*正在新建/);
    created.resolve({ id: "b" });
    await type();
    await type("\r");
    assert.match(frame, /草稿[\s\S]*正在打开/);
    snapshot.reject(new Error("离线"));
    await type();
    await type("\r");
    assert.match(frame, /草稿[\s\S]*Ctrl\+R 重试/);
    await type("\x12");
    assert.match(frame, /Ada · 现在[\s\S]*草稿[\s\S]*Enter 发送/);
    assert.equal(sessions.create.mock.callCount(), 1);
    assert.deepEqual(sent, []);
    await type("\r");
    assert.deepEqual(sent, [["b", "草稿"]]);
  } finally {
    await chat.stop();
    await done;
  }
});

/** 以实际导航入口验证名称传递，消息内容中不需要复制 Agent 资料。 */
test("对话页、终端标题、历史及流式回复只显示 Agent 名称，不显示内部 ID 或通用署名", async (ctx) => {
  setCliLocale("zh");
  ctx.after(() => setCliLocale("en"));
  const titles = [];
  const frames = [];
  let input;
  const terminal = ProcessTerminal.prototype;
  ctx.mock.getter(terminal, "columns", () => 60);
  ctx.mock.getter(terminal, "rows", () => 24);
  ctx.mock.method(terminal, "start", (receive) => { input = receive; });
  ctx.mock.method(terminal, "setTitle", (title) => titles.push(title));
  for (const key of ["hideCursor", "showCursor", "stop"]) ctx.mock.method(terminal, key, () => {});
  ctx.mock.method(terminal, "write", (data) => {
    if (data.includes("\x1b[2J")) frames.push(stripVTControlCharacters(data));
  });
  const session_id = "session-internal";
  const session = {
    subscribe() { return () => {}; },
    async get_info() { return { title: "未命名会话", model_label: "Demo" }; },
    async messages() {
      return { items: [
        { role: "agent", message_id: "a", state: "done", sequence: 1, parts: [{ type: "text", part_id: "a1", text: "你好！" }] },
        { role: "user", message_id: "b", sequence: 2, parts: [{ type: "text", text: "你叫什么名字？" }] },
        { role: "agent", message_id: "c", state: "streaming", sequence: 3, parts: [] },
      ] };
    },
    async status() { return { id: session_id, state: "idle", live_execution: false }; },
    async interactions() { return []; },
  };
  const done = run_agent_chat_navigation({
    agent_id: "cheng_xu_yuan", agent_name: "Ada Lovelace", session_id,
    remote_agent: { sessions: { async get() { return session; } } },
    configure_agent: async () => assert.fail("unexpected configuration"),
  });
  await new Promise((resolve) => setImmediate(resolve));
  const screen = frames.at(-1);
  input("\x03");
  await done;
  assert.match(screen, /Ada Lovelace · 未命名会话/);
  assert.match(screen, /Ada Lovelace[\s\S]*你好！[\s\S]*你叫什么名字？[\s\S]*Ada Lovelace · .*处理中/);
  assert.equal(screen.match(/Ada Lovelace/g)?.length, 3);
  assert.equal(titles.at(-1), "Ada Lovelace · 未命名会话");
  assert.doesNotMatch([screen, ...titles].join("\n"), /cheng_xu_yuan|session-internal|助手|Assistant/);
});


test("没有标题的会话用预览辨认；路由 ID 不展示但仍能搜索", () => {
  const picked = [];
  const picker = new SessionPickerComponent({
    sessions: [{ id: "raw-id-1", title: "", preview_text: "周五\n会议", message_count: 1 }, { id: "raw-id-2", message_count: 0 }],
    current_session_id: "raw-id-1", on_select: item => picked.push(item), on_cancel() {},
  });
  const result = plain(picker.render(80)).join("\n");
  assert.doesNotMatch(result, /raw-id/);
  assert.equal(result.match(/周五 会议/g)?.length, 1);
  assert.match(result, /Untitled/);
  picker.handleInput("raw-id-2");
  picker.handleInput("\r");
  assert.deepEqual(picked, [{ kind: "session", session_id: "raw-id-2" }]);
});

test("16 色、256 色和真彩终端的快捷键不再叠加黑色或暗化", (ctx) => {
  const previous = chalk.level;
  ctx.after(() => { chalk.level = previous; });
  const footer = new ChatFooterComponent({ live_execution: true, transcript_scroll_offset: 0 });
  for (const level of [0, 1, 2, 3]) {
    chalk.level = level;
    const line = footer.render(68)[0];
    assert.match(plain([line])[0], /Ctrl\+J newline.*\/help/);
    assert.doesNotMatch(line, /\x1b\[(?:2|30)m/);
    if (!level) assert.doesNotMatch(line, /\x1b/);
  }
});
