/**
 * @file 验证 City 级 HTTP/RPC 在共享端口上按 Agent ID 隔离路由。
 */

import { fixture_downtown } from "./helpers/FixtureDowntown.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Agent } from "@downcity/agent";
import { LocalStorageProvider, RemoteAgent, Workspace } from "@downcity/city";
import { City } from "../bin/index.js";

const network_tests_enabled = process.env.DOWNCITY_RUN_NETWORK_TESTS === "1";

async function reserve_port() {
  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function create_city(runtime = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "downcity-city-transport-"));
  await Promise.all([
    fs.mkdir(path.join(root, "first")),
    fs.mkdir(path.join(root, "second")),
  ]);
  const first_workspace = new Workspace({
    id: "first",
    path: path.join(root, "first"),
  });
  const second_workspace = new Workspace({
    id: "second",
    path: path.join(root, "second"),
  });
  const city = new City({
    downtown: fixture_downtown(),
    name: "test",
    storage: new LocalStorageProvider(path.join(root, "city-data")),
    workspaces: [first_workspace, second_workspace],
    runtime,
  }).host;
  const first_agent = new Agent({ id: "first_agent" });
  const second_agent = new Agent({ id: "second_agent" });
  city.agents.add(first_agent);
  city.agents.add(second_agent);
  const agents = [first_agent, second_agent];
  return {
    city,
    agents,
    root,
    transport: city.http_transport,
    rpc_transport: city.rpc_transport,
  };
}

test("CityHTTP mounts each Agent below its stable ID", async () => {
  const { city, agents, root, transport } = await create_city();
  try {
    const first_create = await transport.router().request(
      "/agents/first_agent/workspaces/first/api/sdk/sessions",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ session_id: "shared-session" }),
      },
    );
    assert.equal(first_create.status, 200);
    const first_list = await transport.router().request(
      "/agents/first_agent/workspaces/first/api/sdk/sessions",
    );
    const second_list = await transport.router().request(
      "/agents/second_agent/workspaces/second/api/sdk/sessions",
    );
    const first_sessions = (await first_list.json()).sessions;
    assert.equal(first_sessions.length, 1);
    assert.match(first_sessions[0].session_id, /^session-/u);
    assert.deepEqual((await second_list.json()).sessions, []);
    assert.equal(
      (await transport.router().request("/agents/missing/workspaces/first/api/sdk/sessions")).status,
      404,
    );
  } finally {
    await transport.close();
    await city.close();
    await Promise.all(agents.map((agent) => agent.dispose()));
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("CityHTTP Workspace 路由只返回当前 Workspace 的 Session", async () => {
  const { city, agents, root, transport } = await create_city();
  try {
    const first_create = await transport.router().request(
      "/agents/first_agent/workspaces/first/api/sdk/sessions",
      { method: "POST" },
    );
    const second_create = await transport.router().request(
      "/agents/first_agent/workspaces/second/api/sdk/sessions",
      { method: "POST" },
    );
    assert.equal(first_create.status, 200);
    assert.equal(second_create.status, 200);

    const first_list = await transport.router().request(
      "/agents/first_agent/workspaces/first/api/sdk/sessions",
    );
    const second_list = await transport.router().request(
      "/agents/first_agent/workspaces/second/api/sdk/sessions",
    );
    assert.equal((await first_list.json()).sessions.length, 1);
    assert.equal((await second_list.json()).sessions.length, 1);
  } finally {
    await transport.close();
    await city.close();
    await Promise.all(agents.map((agent) => agent.dispose()));
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("CityHTTP 按任意 origin 类型确定性访问 Session", async () => {
  const { city, agents, root, transport } = await create_city();
  try {
    const create_response = await transport.router().request(
      "/agents/first_agent/workspaces/first/api/sdk/sessions",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          origin: {
            category: "work",
            type: "automation/daily",
            schedule_id: "daily-report",
          },
        }),
      },
    );
    assert.equal(create_response.status, 200);
    const created = (await create_response.json()).session;
    assert.deepEqual(created.origin, {
      category: "work",
      type: "automation/daily",
      schedule_id: "daily-report",
    });

    const default_list = await transport.router().request(
      "/agents/first_agent/workspaces/first/api/sdk/sessions",
    );
    assert.deepEqual((await default_list.json()).sessions, []);

    const origin_query = "category=work";
    const origin_list = await transport.router().request(
      `/agents/first_agent/workspaces/first/api/sdk/sessions?${origin_query}`,
    );
    assert.deepEqual(
      (await origin_list.json()).sessions.map((item) => item.session_id),
      [created.session_id],
    );

    const default_get = await transport.router().request(
      `/agents/first_agent/workspaces/first/api/sdk/sessions/${created.session_id}`,
    );
    assert.equal(default_get.status, 500);
    const origin_get = await transport.router().request(
      `/agents/first_agent/workspaces/first/api/sdk/sessions/${created.session_id}?${origin_query}`,
    );
    assert.equal(origin_get.status, 200);
    assert.equal((await origin_get.json()).session.origin.type, "automation/daily");

    const archive_response = await transport.router().request(
      `/agents/first_agent/workspaces/first/api/sdk/sessions/${created.session_id}/archive?${origin_query}`,
      { method: "POST" },
    );
    assert.equal(archive_response.status, 200);
    const archived_list = await transport.router().request(
      `/agents/first_agent/workspaces/first/api/sdk/archived-sessions?${origin_query}`,
    );
    assert.deepEqual(
      (await archived_list.json()).page.items.map((item) => item.session_id),
      [created.session_id],
    );
  } finally {
    await transport.close();
    await city.close();
    await Promise.all(agents.map((agent) => agent.dispose()));
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("CityHTTP concurrently creates only one Agent extension", async () => {
  let extension_count = 0;
  let dispose_count = 0;
  const { city, agents, root, transport } = await create_city({
    http: {
      create_agent_extension: ({ sdk_router }) => {
        extension_count += 1;
        return {
          router: sdk_router,
          dispose: () => {
            dispose_count += 1;
          },
        };
      },
    },
  });
  try {
    const responses = await Promise.all(Array.from({ length: 8 }, () =>
      transport.router().request("/agents/first_agent/workspaces/first/api/sdk/sessions")
    ));
    assert.equal(responses.every((response) => response.status === 200), true);
    assert.equal(extension_count, 1);
  } finally {
    await transport.close();
    await city.close();
    await Promise.all(agents.map((agent) => agent.dispose()));
    await fs.rm(root, { recursive: true, force: true });
  }
  assert.equal(dispose_count, 1);
});

test("CityHTTP does not recreate an Agent removed while router resolution is queued", async () => {
  let release_dispose;
  let extension_count = 0;
  const dispose_gate = new Promise((resolve) => {
    release_dispose = resolve;
  });
  const { city, agents, root, transport } = await create_city({
    http: {
      create_agent_extension: ({ sdk_router }) => {
        extension_count += 1;
        return { router: sdk_router, dispose: async () => await dispose_gate };
      },
    },
  });
  try {
    assert.equal(
      (await transport.router().request("/agents/first_agent/workspaces/first/api/sdk/sessions")).status,
      200,
    );
    const detach_promise = transport.detach_agent("first_agent");
    const queued_request = transport.router().request("/agents/first_agent/workspaces/first/api/sdk/sessions");
    const remove_promise = (async () => {
      await city.agents.remove(agents[0].id);
      await detach_promise;
    })();
    release_dispose();
    await Promise.all([detach_promise, remove_promise]);
    assert.equal((await queued_request).status, 404);
    assert.equal(extension_count, 1);
  } finally {
    release_dispose();
    await transport.close();
    await city.close();
    await Promise.all(agents.map((agent) => agent.dispose()));
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("CityHTTP retries an extension disposer after a failed close", async () => {
  let dispose_count = 0;
  const { city, agents, root, transport } = await create_city({
    http: {
      create_agent_extension: ({ sdk_router }) => ({
        router: sdk_router,
        dispose: () => {
          dispose_count += 1;
          if (dispose_count === 1) throw new Error("dispose failed");
        },
      }),
    },
  });
  try {
    assert.equal(
      (await transport.router().request("/agents/first_agent/workspaces/first/api/sdk/sessions")).status,
      200,
    );
    await assert.rejects(transport.close(), /CityHTTP extension close failed/);
    await transport.close();
    assert.equal(dispose_count, 2);
  } finally {
    await transport.close();
    await city.close();
    await Promise.all(agents.map((agent) => agent.dispose()));
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("CityHTTP 动态识别运行中新增和删除的 Agent", async () => {
  const { city, agents, root, transport } = await create_city();
  try {
    transport.router();
    await fs.mkdir(path.join(root, "third"));
    const agent = new Agent({
      id: "third_agent",
    });
    const workspace = new Workspace({
      id: "third",
      path: path.join(root, "third"),
      data_root_path: path.join(root, "data"),
    });
    city.agents.add(agent);
    city.workspaces.add(workspace);
    await agent.sessions.create({ workspace });
    const created = await transport.router().request(
      "/agents/third_agent/workspaces/third/api/sdk/sessions",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ session_id: "dynamic-session" }),
      },
    );
    assert.equal(created.status, 200);
    await city.agents.remove(agent.id);
    await agent.dispose();
    assert.equal(
      (await transport.router().request("/agents/third_agent/workspaces/third/api/sdk/sessions")).status,
      404,
    );
  } finally {
    await transport.close();
    await city.close();
    await Promise.all(agents.map((agent) => agent.dispose()));
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("CityRPC routes RemoteAgent by rpc URL Agent ID", {
  skip: !network_tests_enabled,
}, async () => {
  const { city, agents, root, rpc_transport: transport } = await create_city();
  const port = await reserve_port();
  const first = new RemoteAgent({ url: `rpc://127.0.0.1:${port}/first_agent/first` });
  const second = new RemoteAgent({ url: `rpc://127.0.0.1:${port}/second_agent/second` });
  const first_in_second = new RemoteAgent({ url: `rpc://127.0.0.1:${port}/first_agent/second` });
  const first_agent_scope = new RemoteAgent({ url: `rpc://127.0.0.1:${port}/first_agent` });
  try {
    await transport.listen({ host: "127.0.0.1", port });
    const first_session = await first.sessions.create();
    const second_workspace_session = await first_in_second.sessions.create();
    assert.deepEqual((await first.sessions.list()).items.map((item) => item.session_id), [
      first_session.id,
    ]);
    assert.deepEqual((await second.sessions.list()).items, []);

    // Agent 级列表不绑定 Workspace，用于发现该 Agent 的全部会话。
    const agent_scoped_sessions = (await first_agent_scope.sessions.list()).items;
    assert.deepEqual(
      agent_scoped_sessions.map((item) => item.session_id).sort(),
      [first_session.id, second_workspace_session.id].sort(),
    );
    assert.deepEqual(
      [...new Set(agent_scoped_sessions.map((item) => item.workspace_id))].sort(),
      ["first", "second"],
    );
    // 写操作仍然必须携带 workspace_id。
    await assert.rejects(
      first_agent_scope.sessions.create(),
      /requires workspace_id/u,
    );

    const missing = new RemoteAgent({ url: `rpc://127.0.0.1:${port}/missing/first` });
    await assert.rejects(missing.sessions.list(), /Agent not found in City: missing/);
    const missing_scope = new RemoteAgent({ url: `rpc://127.0.0.1:${port}/missing` });
    await assert.rejects(missing_scope.sessions.list(), /Agent not found: missing/u);
    await Promise.all([missing.close(), missing_scope.close()]);
  } finally {
    await Promise.allSettled([
      first.close(),
      second.close(),
      first_in_second.close(),
      first_agent_scope.close(),
      transport.close(),
    ]);
    await city.close();
    await Promise.all(agents.map((agent) => agent.dispose()));
    await fs.rm(root, { recursive: true, force: true });
  }
});
