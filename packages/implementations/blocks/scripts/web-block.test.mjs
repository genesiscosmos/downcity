/** WebBlock 配置与运行时上下文能力回归测试。 */

import { run_action } from "./run-action.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { WebBlock } from "../bin/index.js";

/** 创建 WebBlock Action 测试所需的最小完整上下文。 */
function create_context(workspace_id = "workspace-a", config = {}) {
  return {
    abort_signal: new AbortController().signal,
    agent: { id: "agent-a" },
    workspace: { id: workspace_id, env: {} },
    storage: { path: "/tmp/downcity-web-block-test" },
    config,
  };
}

test("WebBlock 允许空配置并暴露稳定 actions", () => {
  const block = new WebBlock();
  assert.deepEqual(Object.keys(block.actions), [
    "status",
    "search",
    "open",
    "browser_create_session",
    "browser_observe",
    "browser_act",
    "browser_semantic_act",
    "browser_extract",
    "browser_semantic_extract",
    "browser_close_session",
    "browser_list_sessions",
  ]);
  assert.deepEqual(block.availability(create_context()), {
    enabled: true,
    available: true,
    reasons: [],
  });
  assert.match(block.system(create_context()), /direct search or document reading/u);
  assert.match(block.system(create_context()), /browser actions/u);
});

test("browser_act schema 强制 ref 代次协议并保留显式 selector", () => {
  const schema = new WebBlock().actions.browser_act.input_schema.zod;
  const payload = (action) => ({ session_id: "session-id", action });

  assert.equal(schema.safeParse(payload({ type: "click", ref: "e1" })).success, false);
  assert.equal(schema.safeParse(payload({
    type: "click",
    ref: "e1",
    selector: "button",
    observation_generation: 1,
  })).success, false);
  assert.equal(schema.safeParse(payload({ type: "click" })).success, false);
  assert.equal(schema.safeParse(payload({
    type: "click",
    ref: "e1",
    observation_generation: 1,
  })).success, true);
  assert.equal(schema.safeParse(payload({ type: "click", selector: "button" })).success, true);
});

test("配置读取不回显 API Key，空输入保留密钥，显式清除才删除", async () => {
  const actions = new Map();
  let stored_config = {
    search_provider: "tavily",
    document_provider: "fetch",
    browser_provider: "disabled",
    timeout_ms: 12_000,
    tavily_api_key: "secret-tavily-key",
  };
  const block = new WebBlock();
  block.initialize({
    abort_signal: new AbortController().signal,
    block: {
      id: "web",
      action(action) { actions.set(action.id, action); },
      config_action() {},
    },
    config: {
      get() { return structuredClone(stored_config); },
      async set(next) { stored_config = structuredClone(next); },
    },
    system: {},
  });

  const read = await actions.get("web.config.read").run(undefined);
  assert.equal(read.tavily_api_key_configured, true);
  assert.equal("tavily_api_key" in read, false);

  const kept = await actions.get("web.config.save").run({ tavily_api_key: "" });
  assert.equal(stored_config.tavily_api_key, "secret-tavily-key");
  assert.equal("tavily_api_key" in kept, false);

  const cleared = await actions.get("web.config.save").run({ clear_tavily_api_key: true });
  assert.equal("tavily_api_key" in stored_config, false);
  assert.equal(cleared.tavily_api_key_configured, false);
  await block.dispose();
});

test("配置保存是字段级增量：只改提交的字段，其余字段保持原值", async () => {
  const actions = new Map();
  let stored_config = {
    search_provider: "tavily",
    document_provider: "firecrawl",
    browser_provider: "disabled",
    timeout_ms: 12_000,
    max_observation_chars: 8_000,
    cdp_url: "https://browser.example.com/cdp",
    tavily_api_key: "secret-tavily-key",
  };
  const block = new WebBlock();
  block.initialize({
    abort_signal: new AbortController().signal,
    block: {
      id: "web",
      action(action) { actions.set(action.id, action); },
      config_action() {},
    },
    config: {
      get() { return structuredClone(stored_config); },
      async set(next) { stored_config = structuredClone(next); },
    },
    system: {},
  });

  // 侧栏只改一个下拉，就必须只动这一个字段。
  await actions.get("web.config.save").run({ browser_provider: "cdp" });
  assert.equal(stored_config.browser_provider, "cdp");
  assert.equal(stored_config.search_provider, "tavily");
  assert.equal(stored_config.document_provider, "firecrawl");
  assert.equal(stored_config.timeout_ms, 12_000);
  assert.equal(stored_config.max_observation_chars, 8_000);
  assert.equal(stored_config.cdp_url, "https://browser.example.com/cdp");
  assert.equal(stored_config.tavily_api_key, "secret-tavily-key");

  // 高级参数只提交超时，其它字段同样不被清空。
  await actions.get("web.config.save").run({ timeout_ms: 5_000 });
  assert.equal(stored_config.timeout_ms, 5_000);
  assert.equal(stored_config.browser_provider, "cdp");
  assert.equal(stored_config.tavily_api_key, "secret-tavily-key");

  // 空字符串是显式清除，而不是“保留”。
  await actions.get("web.config.save").run({ cdp_url: "" });
  assert.equal("cdp_url" in stored_config, false);
  assert.equal(stored_config.tavily_api_key, "secret-tavily-key");
  await block.dispose();
});

test("search 与 open 由 WebBlock 自己拥有的 Provider 实现", async () => {
  const disposed = [];
  const block = new WebBlock({
    search_provider: {
      name: "mock-search",
      async search(input) {
        return {
          provider: "mock-search",
          items: [{
            url: "https://example.com",
            title: input.query,
            snippet: null,
            score: null,
          }],
        };
      },
      async dispose() {
        disposed.push("search");
      },
    },
    document_provider: {
      name: "mock-reader",
      async open(input) {
        return {
          provider: "mock-reader",
          url: input.url,
          title: "Example",
          content: "Example content",
        };
      },
      async dispose() {
        disposed.push("document");
      },
    },
  });
  const search_result = await run_action(block, "search", {
    context: create_context(),
    input: { query: "official docs" },
  });
  const open_result = await run_action(block, "open", {
    context: create_context(),
    input: { url: "https://example.com" },
  });
  assert.equal(search_result.success, true);
  assert.equal(search_result.message, "web search completed");
  assert.equal(search_result.data.provider, "mock-search");
  assert.equal(open_result.success, true);
  assert.equal(open_result.data.content, "Example content");
  assert.equal(block.availability(create_context()).available, true);
  assert.match(block.system(create_context()), /direct search or document reading/u);
  await block.dispose();
  assert.deepEqual(disposed.sort(), ["document", "search"]);
});

test("浏览器 Provider 按 Agent 与 Workspace 作用域隔离并惰性复用", async () => {
  const created_scopes = [];
  const disposed_scopes = [];
  const block = new WebBlock({
    browser_provider_factory(scope) {
      const scope_name = `${scope.agent_id}/${scope.workspace_id}`;
      created_scopes.push(scope_name);
      return {
        name: "mock-browser",
        async create_session() {
          return {
            provider: "mock-browser",
            session_id: scope_name,
            url: "about:blank",
            title: "",
            observation_generation: 1,
            accessibility_snapshot: "",
            text: "",
            elements: [],
            screenshot_data_url: null,
          };
        },
        async observe(input) {
          return {
            provider: "mock-browser",
            session_id: input.session_id,
            url: "about:blank",
            title: "",
            observation_generation: 1,
            accessibility_snapshot: "",
            text: "",
            elements: [],
            screenshot_data_url: null,
          };
        },
        async act(input) {
          return await this.observe(input);
        },
        async extract(input) {
          return {
            provider: "mock-browser",
            session_id: input.session_id,
            url: "about:blank",
            content: "",
          };
        },
        async close_session() {},
        async dispose() {
          disposed_scopes.push(scope_name);
        },
      };
    },
  });
  const context_a = create_context("workspace-a");
  const context_b = create_context("workspace-b");

  await Promise.all([
    run_action(block, "browser_create_session", { context: context_a, input: {} }),
    run_action(block, "browser_create_session", { context: context_a, input: {} }),
  ]);
  await run_action(block, "browser_create_session", { context: context_b, input: {} });

  assert.deepEqual(created_scopes, ["agent-a/workspace-a", "agent-a/workspace-b"]);
  await block.dispose();
  assert.deepEqual(disposed_scopes.sort(), ["agent-a/workspace-a", "agent-a/workspace-b"]);
});

test("保存配置后释放旧浏览器 Provider，并在下一次调用惰性重建", async () => {
  const actions = new Map();
  let created_count = 0;
  let disposed_count = 0;
  const block = new WebBlock({
    browser_provider_factory() {
      created_count += 1;
      return {
        name: "mock-browser",
        async create_session() {
          return {
            provider: "mock-browser",
            session_id: String(created_count),
            url: "about:blank",
            title: "",
            observation_generation: 1,
            accessibility_snapshot: "",
            text: "",
            elements: [],
            screenshot_data_url: null,
          };
        },
        async observe() { throw new Error("not used"); },
        async act() { throw new Error("not used"); },
        async extract() { throw new Error("not used"); },
        async close_session() {},
        async dispose() { disposed_count += 1; },
      };
    },
  });
  block.initialize({
    abort_signal: new AbortController().signal,
    block: {
      id: "web",
      action(action) { actions.set(action.id, action); },
      config_action() {},
    },
    config: { async set() {}, get() { return {}; } },
    system: {},
  });
  const context = create_context();

  await run_action(block, "browser_create_session", { context, input: {} });
  await actions.get("web.config.save").run({ timeout_ms: 5_000 });
  assert.equal(disposed_count, 1);

  await run_action(block, "browser_create_session", { context, input: {} });
  assert.equal(created_count, 2);
  await block.dispose();
  assert.equal(disposed_count, 2);
});

test("显式关闭搜索和浏览器时只让对应 action 失败", async () => {
  const block = new WebBlock();
  const context = create_context("web-test-workspace", {
    search_provider: "disabled",
    browser_provider: "disabled",
  });
  const search_result = await run_action(block, "search", {
    context,
    input: { query: "test" },
  });
  const browser_result = await run_action(block, "browser_create_session", {
    context,
    input: { url: "https://example.com" },
  });
  assert.equal(search_result.success, false);
  assert.match(search_result.error, /not configured/u);
  assert.equal(browser_result.success, false);
  assert.match(browser_result.error, /not configured/u);
  await block.dispose();
});

test("WebBlock 只接受公开的浏览器 provider 枚举", () => {
  assert.doesNotThrow(() => new WebBlock({ config: { browser_provider: "cdp" } }));
  assert.throws(
    () => new WebBlock({ config: { browser_provider: "unknown" } }),
    /Unsupported Web browser provider/u,
  );
});
