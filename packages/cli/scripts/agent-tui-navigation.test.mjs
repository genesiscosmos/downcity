/** Chat TUI 输入框、上下文栏和会话切换；只模拟终端 I/O 与远程服务。 */
import assert from "node:assert/strict";
import test from "node:test";
import { stripVTControlCharacters } from "node:util";
import { ProcessTerminal, visibleWidth } from "@earendil-works/pi-tui";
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
    agent_id: "demo",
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
    assert.match(plain(header_lines).join("\n"), /demo · Build/);
    assert.match(plain(header_lines).join("\n"), /Model: GPT-5.6 Codex/);
  }
  assert.equal(header.render(96).length, 2);
  app_state.session_title = "long session name ".repeat(12);
  assert.match(plain(header.render(32)).join("\n"), /Model: GPT-5.6 Codex/);
  app_state.model_label = undefined;
  assert.match(plain(header.render(32)).join("\n"), /Model: Unknown/);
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
  const sessions = {
    async list() { return { items }; },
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
  const chat = new AgentChatTuiCoordinator({ agent_id: "reviewer", session_id: "one", remote_agent: { sessions } });
  const result = chat.run();
  const flush = () => new Promise((resolve) => setImmediate(resolve));
  try {
    await flush();
    assert.match(frames.at(-1), /Model-one/);
    for (const key of "/session\r") send(key);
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
    assert.deepEqual(activated, ["one", "two"]);
    assert.match(frames.at(-1), /Model-two/);
    assert.match(frames.at(-1), /Enter send/);
    send("x");
    await flush();
    assert.match(frames.at(-1), /> x/);
  } finally {
    await chat.stop();
  }
  assert.deepEqual(await result, { action: "exit", session_id: "two" });
});
