/** 一个本地 Downtown 独占其 AI 服务和数据库。Town 只借用进程内普通用户客户端。 */
import { desktop_ai_queue } from './DesktopAIQueue.js';
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { Database } from "@downcity/database-sqlite";
import { AIService, AnthropicChannel, CompletionsChannel, Downtown, GeminiChannel, ResponseChannel,
  type AIModelDefinition } from "@downcity/downtown";
import { open_local_key, type StoredLocalDowntown } from "./local_downtown_config.js";

const protocols = { completions: CompletionsChannel, responses: ResponseChannel, anthropic: AnthropicChannel, gemini: GeminiChannel };

/** 构造完整的新一代定义，旧请求仍持有其原始渠道。HTTP 回环仅走 SDK 的 Node 直连。 */
export async function local_models(config: Pick<StoredLocalDowntown, "channels" | "enabled">, store: import('./LocalCredentials.js').CredentialStore, ensure_network_ready: () => Promise<void>, validate_key = false): Promise<AIModelDefinition[]> {
  const definitions: AIModelDefinition[] = [];
  for (const item of config.channels) {
    const Channel = protocols[item.protocol];
    // 恢复目录不触发系统钥匙串交互。保存时预检，执行时并发共享读取，失败后允许重试。
    let key: Promise<string> | undefined;
    const read_key = () => key ??= open_local_key(store, item).catch(error => { key = undefined; throw error; });
    if (config.enabled && validate_key) await read_key();
    const channel = new Channel({
      id: item.id, base_url: item.base_url, allow_loopback_http: true,
      api_key: async input => {
        if (!config.enabled) throw new Error("local_downtown_disabled");
        input.abort_signal?.throwIfAborted();
        const value = await read_key();
        input.abort_signal?.throwIfAborted();
        await ensure_network_ready();
        input.abort_signal?.throwIfAborted();
        return value;
      },
    });
    definitions.push(...item.models.map(model => channel.model({ ...model })));
  }
  return definitions;
}

/** 只允许宿主生成的本机请求进入 owner，不对外监听，也不接受调用方注入身份。 */
export async function open_local_runtime(root_path: string, config: Pick<StoredLocalDowntown, "downtown_id" | "name">, models: AIModelDefinition[], background_jobs = false) {
  const directory = path.join(root_path, "downtown", config.downtown_id.slice("local:".length));
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const filename = path.join(directory, 'runtime.db');
  const database = new Database({ filename });
  let queue: ReturnType<typeof desktop_ai_queue> | undefined;
  let owner: Downtown | undefined;
  try {
    const instance = new Downtown({ id: config.downtown_id, name: config.name, database });
    owner = instance;
    const ai = new AIService().use(models);
    instance.use(ai);
    if (background_jobs) queue = desktop_ai_queue(instance.queue);
    await instance.ready();
    queue?.recover(filename);
    // 仅此客户端持有本次进程内桥接凭据；远程账户和上游密钥均不参与本地身份验证。
    const user_token = randomUUID();
    // 流结束后用量仍可能在写入。停用或退出时等 SDK 的后台任务结束，再关库。
    const pending = new Set<Promise<unknown>>();
    const execution = {
      waitUntil(task: Promise<unknown>) {
        pending.add(task);
        const release = () => pending.delete(task);
        void task.then(release, release);
      },
    };
    const client = new Downtown({ user_token, id: config.downtown_id, name: config.name, url: instance.url,
      fetch: (url, init) => {
        if (new URL(url).origin !== new URL(instance.url).origin) throw new Error("local_downtown_invalid_origin");
        const request = new Request(url, init);
        if (request.headers.get("authorization") !== `Bearer ${user_token}`) return instance.fetch(request, { execution });
        request.headers.delete("authorization");
        return instance.fetch(request, { execution, trusted_identity: { level: "user", user: { user_id: config.downtown_id } } });
      },
    });
    return { ai, client, async dispose() {
      try { await client.dispose(); }
      finally {
        await queue?.close();
        while (pending.size) await Promise.allSettled(pending);
        await instance.dispose();
      }
    } };
  } catch (error) {
    await queue?.close();
    await (owner ?? database).dispose();
    throw error;
  }
}
