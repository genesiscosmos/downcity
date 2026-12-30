# @downcity/city

`@downcity/city` 用于创建实例。宿主通过 `new City({ downtown })` 注入一个 Downtown，调用 `await city.start()` 启动，结束时调用 `await city.stop()`。宿主负责管理 Downtown 的生命周期。

安装 `@downcity/client` 连接运行中的 City。`new CityClient()` 使用 `DC_PLATFORM_ROOT` 或 `~/.downcity`。指定目录用 `new CityClient({ endpoint: "./data" })`，远程用 `new CityClient({ endpoint, token })`，其中 `endpoint` 为 HTTP(S) 地址。

```ts
import { CityClient, type CityAPI } from "@downcity/client";

const list_agents = (city: CityAPI) => city.agents.list();
const client = new CityClient();
try {
  const city = await client.city();
  console.log(await list_agents(city));
} finally {
  await client.close();
}
```

`CityAPI` 可接收真实实例或代理。重复调用 `client.city()` 复用连接。`client.close()` 释放连接与订阅，宿主继续执行已受理的任务。本机离线时，打开 Desktop 或执行 `downcity on` 启动。

## 在当前进程中运行并通过 HTTP 连接

```ts
import { CityClient } from "@downcity/client";
import { Agent, City } from "@downcity/city";

const owner = new City({ downtown, name: "research", agents: [new Agent({ id: "alice" })] });
await owner.start();
const client = new CityClient({ endpoint: "http://127.0.0.1:5314" });
try {
  await owner.http({ host: "127.0.0.1", port: 5314 });
  const reader = await client.city();
  console.log(await reader.agents.get("alice"));
} finally {
  await client.close();
  await owner.close();
}
```

只有自建实例能通过 `owner.host` 装配原生 Agent、Workspace 和 Block。直接访问该属性会初始化执行核心。自建实例默认使用内存存储，`close()` 同时释放其执行资源。

连接受保护服务时使用 `{ endpoint: "https://city.example.com", token }`。服务端通过 `runtime.http.authorize_agent` 限制可见 Agent。`agents.list()` 列出摘要，`agents.get(id)` 返回绑定当前连接的 Agent，找不到时返回 `null`。HTTP 暂不支持 Workspace、Block 目录查询及进程管理。

## 通过 Agent 使用会话

在已启动的 City 上，`agent.sessions.create()` 默认创建 `chat` 会话。`sessions.list()` 分页查询，`sessions.get(id, type)` 打开已有会话。下面的 `alice` 需要已配置模型。

```ts
const agent = await city.agents.get("alice");
if (!agent) throw new Error("Agent unavailable");
const session = await agent.sessions.create();
const unwatch = await session.watch(console.log, console.error);
const { turn_id } = await session.send("Hello");
```

`watch()` 就绪后开始接收后续事件。`send()` 返回时输入已受理，完成状态看同一 `turn_id` 的 `turn.finish` 事件。`session.stop(turn_id)` 停止该轮执行。离开页面时调用 `unwatch()`。断线后重新连接，打开原会话并用 `session.messages()` 读取历史，事件不会自动补发。

自建和本机路径支持 `city.agents.create({ id, name })`。创建身份不会配置模型。本机 `work` 会话需要传入 `workspace_id`，HTTP 暂不支持显式选择项目。
