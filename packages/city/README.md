# @downcity/city

在 Node.js 中，`name` 创建由应用持有的 City，`endpoint` 连接另一座 City。无参构造默认使用 `DC_PLATFORM_ROOT` 指定的本机目录，未设置时使用 `~/.downcity`。

```ts
import { City } from "@downcity/city";

const city = new City({ endpoint: "~/.downcity" });
await city.start();
try {
  console.log(await city.agents.list());
} finally {
  await city.close();
}
```

本地 `start()` 复用经过身份校验的宿主。离线时，SDK 启动独立进程，默认只开放当前用户的管理通道。`status()` 可以在启动前查询。`close()` 释放连接，`stop()` 请求支持停止操作的实例退出。

## 在当前进程中运行并通过 HTTP 连接

```ts
import { Agent, City } from "@downcity/city";

const owner = new City({ name: "research", agents: [new Agent({ id: "alice" })] });
await owner.start();
const reader = new City({ endpoint: "http://127.0.0.1:5314" });
try {
  await owner.http({ host: "127.0.0.1", port: 5314 });
  await reader.start();
  console.log(await reader.agents.get("alice"));
} finally {
  await reader.close();
  await owner.close();
}
```

只有自建实例能通过 `owner.host` 装配原生 Agent、Workspace 和 Power。直接访问该属性会初始化执行核心。自建实例默认使用内存存储，`close()` 同时释放其执行资源。

连接受保护服务时使用 `{ endpoint: "https://city.example.com", token }`。服务端通过 `runtime.http.authorize_agent` 限制可见 Agent。`agents.list()` 列出摘要，`agents.get(id)` 返回绑定当前连接的 Agent，找不到时返回 `null`。HTTP 暂不支持 Workspace、Power 目录查询及进程管理。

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
