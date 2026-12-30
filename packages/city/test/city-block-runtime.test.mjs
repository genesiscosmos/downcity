/**
 * City Block 单实例、全 Agent 投影与生命周期测试。
 */

import { fixture_downtown } from "./helpers/FixtureDowntown.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { Agent } from "@downcity/agent";
import { City, Workspace } from "@downcity/city";
import { create_action } from "@downcity/city/block";

/** 用模块声明创建一个无隐藏生命周期的测试 Block。 */
function make_block(definition) {
  const { lifecycle, ...fields } = definition;
  return { ...fields, ...lifecycle };
}

/** 创建一个 Agent/Workspace 测试范围。 */
function create_scope(id) {
  return {
    agent: new Agent({ id: `agent_${id}` }),
    workspace: new Workspace({ id: `workspace_${id}`, path: process.cwd() }),
  };
}

class ObservableBlock {
  name = "observable";
  title = "Observable";
  description = "Observes City lifecycle";

  constructor(events) {
    this.lifecycle_log = events;
  }

  initialize() {
    this.lifecycle_log.push("initialize");
  }

  dispose() {
    this.lifecycle_log.push("dispose");
  }

  actions = {
    scope: create_action({
      description: "Read the current execution scope.",
      execute: async ({ context }) => ({
        success: true,
        data: {
          agent_id: context.agent.id,
          workspace_id: context.workspace.id,
        },
      }),
    }),
  };
}

test("City owns one Block instance and exposes it to every Agent", async () => {
  const events = [];
  const block = new ObservableBlock(events);
  const scope_a = create_scope("a");
  const scope_b = create_scope("b");
  const city = new City({
    downtown: fixture_downtown(),
    name: "test",
    blocks: [block],
    workspaces: [scope_a.workspace, scope_b.workspace],
    agents: [scope_a.agent, scope_b.agent],
  }).host;

  await Promise.all([
    scope_a.agent.sessions.create({ workspace: scope_a.workspace }),
    scope_b.agent.sessions.create({ workspace: scope_b.workspace }),
  ]);
  const result_a = await city.blocks.scope({
    agent_id: scope_a.agent.id,
    workspace_id: scope_a.workspace.id,
  }).run_action({ block: block.name, action: "scope" });
  const result_b = await city.blocks.scope({
    agent_id: scope_b.agent.id,
    workspace_id: scope_b.workspace.id,
  }).run_action({ block: block.name, action: "scope" });

  assert.equal(city.blocks.get(block.name), block);
  assert.deepEqual(result_a.data, {
    agent_id: scope_a.agent.id,
    workspace_id: scope_a.workspace.id,
  });
  assert.deepEqual(result_b.data, {
    agent_id: scope_b.agent.id,
    workspace_id: scope_b.workspace.id,
  });
  assert.equal(events.filter((event) => event === "initialize").length, 1);

  await city.close();
  assert.equal(events.filter((event) => event === "dispose").length, 1);
});

test("City dynamically adds and removes one Block for every Agent", async () => {
  const events = [];
  const block = new ObservableBlock(events);
  const scope = create_scope("dynamic");
  const city = new City({ downtown: fixture_downtown(), name: "test", workspaces: [scope.workspace], agents: [scope.agent] }).host;
  await scope.agent.sessions.create({ workspace: scope.workspace });

  await city.blocks.add(block);
  await city.blocks.settled();
  assert.equal(city.blocks.scope({
    agent_id: scope.agent.id,
    workspace_id: scope.workspace.id,
  }).has(block.name), true);

  assert.equal(await city.blocks.remove(block.name), true);
  assert.equal(city.blocks.get(block.name), null);
  assert.deepEqual(events, ["initialize", "dispose"]);
  await city.close();
});

test("City creates a fresh BlockContext for every call", async () => {
  const contexts = [];
  const block = new ObservableBlock([]);
  block.name = "fresh-context";
  block.actions = {
    inspect: create_action({
      execute: ({ context }) => {
        contexts.push(context);
        return {
          success: true,
          data: {
            agent_id: context.agent.id,
            workspace_id: context.workspace.id,
          },
        };
      },
    }),
  };
  const scope = create_scope("fresh-context");
  const city = new City({
    downtown: fixture_downtown(),
    name: "test",
    blocks: [block],
    workspaces: [scope.workspace],
    agents: [scope.agent],
  }).host;
  await scope.agent.sessions.create({ workspace: scope.workspace });
  const runtime = city.blocks.scope({
    agent_id: scope.agent.id,
    workspace_id: scope.workspace.id,
  });

  await runtime.run_action({ block: block.name, action: "inspect" });
  await runtime.run_action({ block: block.name, action: "inspect" });

  assert.equal(contexts.length, 2);
  assert.notEqual(contexts[0], contexts[1]);
  assert.equal(contexts[0].agent.id, scope.agent.id);
  assert.equal(contexts[1].workspace.id, scope.workspace.id);
  await city.close();
});

test("BlockContext captures one deeply immutable Config snapshot per call", async () => {
  let current_config = { nested: { value: "before" } };
  const observed_values = [];
  const block = new ObservableBlock([]);
  block.name = "config-snapshot";
  block.availability = async (context) => {
    const first_config = context.config;
    current_config = { nested: { value: "after" } };
    const second_config = context.config;
    observed_values.push({
      same_reference: first_config === second_config,
      value: first_config.nested.value,
      nested_frozen: Object.isFrozen(first_config.nested),
    });
    assert.throws(() => {
      first_config.nested.value = "mutated";
    }, TypeError);
    return { enabled: true, available: true, reasons: [] };
  };
  const scope = create_scope("config-snapshot");
  const city = new City({
    downtown: fixture_downtown(),
    name: "test",
    blocks: [block],
    workspaces: [scope.workspace],
    agents: [scope.agent],
    block_host: {
      config: () => ({
        get: () => current_config,
        set: async (config) => {
          current_config = config;
        },
      }),
      notifications: () => ({ publish: async () => {}, dismiss: async () => {} }),
    },
  }).host;
  await scope.agent.sessions.create({ workspace: scope.workspace });
  const runtime = city.blocks.scope({
    agent_id: scope.agent.id,
    workspace_id: scope.workspace.id,
  });

  await runtime.availability(block.name);

  assert.deepEqual(observed_values, [{
    same_reference: true,
    value: "before",
    nested_frozen: true,
  }]);
  assert.deepEqual(current_config, { nested: { value: "after" } });
  await city.close();
});

test("Agent removal does not own or dispose the City Block", async () => {
  const events = [];
  let release_action;
  const action_released = new Promise((resolve) => {
    release_action = resolve;
  });
  let mark_action_started;
  const action_started = new Promise((resolve) => {
    mark_action_started = resolve;
  });
  const block = new ObservableBlock(events);
  block.actions = {
    wait: create_action({
      description: "Wait until the lifecycle assertion releases this action.",
      execute: async () => {
        events.push("action:start");
        mark_action_started();
        await action_released;
        events.push("action:finish");
        return { success: true, data: null };
      },
    }),
  };
  const scope = create_scope("detach");
  const city = new City({
    downtown: fixture_downtown(),
    name: "test",
    blocks: [block],
    workspaces: [scope.workspace],
    agents: [scope.agent],
  }).host;
  await scope.agent.sessions.create({ workspace: scope.workspace });

  const action = city.blocks.scope({
    agent_id: scope.agent.id,
    workspace_id: scope.workspace.id,
  }).run_action({ block: block.name, action: "wait" });
  await action_started;
  const removal = city.agents.remove(scope.agent.id);
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.deepEqual(events, ["initialize", "action:start"]);
  release_action();
  await Promise.all([action, removal]);
  assert.deepEqual(events, ["initialize", "action:start", "action:finish"]);
  await city.close();
  assert.deepEqual(events.at(-1), "dispose");
});

test("City 撤销 Block 入口后等待执行中的 Session Hook，再释放实例", async () => {
  const events = [];
  let release_hook;
  const hook_released = new Promise((resolve) => {
    release_hook = resolve;
  });
  let mark_hook_started;
  const hook_started = new Promise((resolve) => {
    mark_hook_started = resolve;
  });
  const block = new ObservableBlock(events);
  block.session_hooks = {
    pipeline: {
      wait: [async ({ value }) => {
        events.push("hook:start");
        mark_hook_started();
        await hook_released;
        events.push("hook:finish");
        return value;
      }],
    },
  };
  const scope = create_scope("hook-removal");
  const city = new City({
    downtown: fixture_downtown(),
    name: "test",
    blocks: [block],
    workspaces: [scope.workspace],
    agents: [scope.agent],
  }).host;
  await scope.agent.sessions.create({ workspace: scope.workspace });
  const runtime = city.blocks.scope({
    agent_id: scope.agent.id,
    workspace_id: scope.workspace.id,
  });

  const hook = runtime.pipeline("wait", { ready: true });
  await hook_started;

  const removal = city.blocks.remove(block.name);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(city.blocks.get(block.name), null);
  assert.equal(events.includes("dispose"), false);
  release_hook();
  await Promise.all([hook, removal]);
  assert.deepEqual(events.slice(-2), ["hook:finish", "dispose"]);
  await city.close();
});

test("City rejects a second instance with the same Block ID", async () => {
  const city = new City({ downtown: fixture_downtown(), name: "test", blocks: [new ObservableBlock([])] }).host;
  await assert.rejects(city.blocks.add(new ObservableBlock([])), {
    message: "Block already exists in City: observable",
  });
  await city.close();
});

test("City Block add exposes asynchronous initialization failure", async () => {
  const city = new City({ downtown: fixture_downtown(), name: "test" }).host;
  const block = new ObservableBlock([]);
  block.name = "broken-initialize";
  block.initialize = async () => {
    throw new Error("block-initialize-failed");
  };

  await assert.rejects(city.blocks.add(block), /block-initialize-failed/u);
  assert.equal(city.blocks.get(block.name), null);
  assert.deepEqual(city.blocks.snapshots()
    .filter((snapshot) => snapshot.name === block.name)
    .map(({ name, status, last_error }) => ({ name, status, last_error })), [{
    name: block.name,
    status: "error",
    last_error: "block-initialize-failed",
  }]);
  await assert.rejects(
    city.blocks.invoke(block.name, "missing"),
    /Block is unavailable in City: broken-initialize: block-initialize-failed/u,
  );
  await city.close();
});

test("City never publishes a Block whose initialization fails", async () => {
  const events = [];
  const block = new ObservableBlock(events);
  block.name = "transactional";
  const scope_a = create_scope("transaction_a");
  const scope_b = create_scope("transaction_b");
  block.initialize = () => {
    events.push("initialize:failed");
    throw new Error("initialize-failed");
  };
  const city = new City({
    downtown: fixture_downtown(),
    name: "test",
    workspaces: [scope_a.workspace, scope_b.workspace],
    agents: [scope_a.agent, scope_b.agent],
  }).host;
  await Promise.all([
    scope_a.agent.sessions.create({ workspace: scope_a.workspace }),
    scope_b.agent.sessions.create({ workspace: scope_b.workspace }),
  ]);

  await assert.rejects(city.blocks.add(block), /initialize-failed/u);

  assert.equal(city.blocks.get(block.name), null);
  assert.equal(
    city.blocks.snapshots().find((snapshot) => snapshot.name === block.name)?.status,
    "error",
  );
  assert.equal(city.blocks.scope({
    agent_id: scope_a.agent.id,
    workspace_id: scope_a.workspace.id,
  }).has(block.name), false);
  assert.equal(city.blocks.scope({
    agent_id: scope_b.agent.id,
    workspace_id: scope_b.workspace.id,
  }).has(block.name), false);
  assert.deepEqual(events, ["initialize:failed", "dispose"]);
  await city.blocks.settled();

  block.initialize = () => {
    events.push("initialize:retry");
  };
  await city.blocks.add(block);
  assert.equal(city.blocks.get(block.name), block);
  assert.equal(
    city.blocks.snapshots().find((snapshot) => snapshot.name === block.name)?.status,
    "ready",
  );
  await city.close();
});

test("City initializes one Block instance and disposes it on close", async () => {
  const events = [];
  const registration = {
    readme: import.meta.filename,
    has_config: false,
    has_mainview: true,
    block: make_block({
      name: "main-test",
      title: "Main Test",
      description: "Verifies Block ownership",
      initialize(context) {
        events.push("initialize");
        context.block.action({ id: "ping", run: (input) => input ?? null });
      },
      dispose() {
        events.push("dispose");
      },
    }),
  };
  const city = new City({ downtown: fixture_downtown(), name: "test", blocks: [registration] }).host;

  assert.deepEqual(await Promise.all([
    city.blocks.invoke("main-test", "ping", { order: 1 }),
    city.blocks.invoke("main-test", "ping", { order: 2 }),
  ]), [{ order: 1 }, { order: 2 }]);
  assert.deepEqual(events, ["initialize"]);

  await city.close();
  assert.deepEqual(events, ["initialize", "dispose"]);
});

test("City waits for an active Block host action before disposal", async () => {
  const events = [];
  let release_action;
  const action_released = new Promise((resolve) => {
    release_action = resolve;
  });
  let mark_action_started;
  const action_started = new Promise((resolve) => {
    mark_action_started = resolve;
  });
  const city = new City({
    downtown: fixture_downtown(),
    name: "test",
    blocks: [{
      readme: import.meta.filename,
      has_config: false,
      has_mainview: true,
      block: make_block({
        name: "host-lease",
        title: "Host Lease",
        description: "Verifies host action lifecycle leases",
        initialize(context) {
          context.block.action({
            id: "wait",
            run: async () => {
              events.push("action:start");
              mark_action_started();
              await action_released;
              events.push("action:finish");
              return null;
            },
          });
        },
        dispose() {
          events.push("dispose");
        },
      }),
    }],
  }).host;

  const invocation = city.blocks.invoke("host-lease", "wait");
  await action_started;
  const removal = city.blocks.remove("host-lease");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(events, ["action:start"]);

  release_action();
  await Promise.all([invocation, removal]);
  assert.deepEqual(events, ["action:start", "action:finish", "dispose"]);
  await city.close();
});

test("City close immediately rejects new Block operations", async () => {
  const city = new City({ downtown: fixture_downtown(), name: "test" }).host;
  const closing = city.close();

  assert.throws(
    () => city.blocks.add(new ObservableBlock([])),
    /City Block Runtime is disposing/u,
  );
  await assert.rejects(
    city.blocks.remove("observable"),
    /City Block Runtime is disposing/u,
  );
  await closing;
});

test("City config actions use the Block-owned config store", async () => {
  const requests = [];
  const city = new City({
    downtown: fixture_downtown(),
    name: "test",
    block_host: {
      config(block_id) {
        requests.push(block_id);
        return {
          get: () => ({ token: "secret" }),
          set: async () => {},
        };
      },
      notifications: () => ({ publish: async () => {}, dismiss: async () => {} }),
    },
    blocks: [{
      readme: import.meta.filename,
      has_config: true,
      has_mainview: false,
      block: make_block({
        name: "config-main",
        title: "Config Main",
        description: "Verifies config actions",
        initialize(context) {
          context.block.config_action({
            id: "read",
            run: async (_input, action_context) => await action_context.config.get(),
          });
        },
      }),
    }],
  }).host;

  assert.deepEqual(
    await city.blocks.invoke_config("config-main", "read"),
    { token: "secret" },
  );
  assert.deepEqual(
    requests.filter((id) => id === "config-main"),
    ["config-main"],
  );
  await city.close();
});
