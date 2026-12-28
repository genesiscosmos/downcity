/** Email 配置校验与脱敏投影；普通配置只持有凭据版本，连接时按账号、协议和认证目标读取。 */
import { createHash, randomUUID } from "node:crypto";
import type { BlockConfigStore, HostCredentials, InstanceSecrets } from "@downcity/city/block";
import { z } from "zod";
import type { EmailAccount, EmailAccountView } from "./types/Email.js";

const server_schema = z
  .object({
    host: z
      .string()
      .trim()
      .min(1)
      .max(253)
      .regex(/^[a-zA-Z0-9.:-]+$/),
    port: z.number().int().min(1).max(65535),
    secure: z.boolean(),
    user: z.string().min(1).max(320),

  })
  .strict();
// 旧账号仅用于已保存配置的读取；用户提交表单时才迁入系统凭据库。
const stored_server = z.union([
  server_schema.extend({ credential: z.uuid() }),
  server_schema.extend({ password: z.string().min(1).max(4096) }),
]);
const account_schema = z
  .object({
    id: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/),
    label: z.string().trim().min(1).max(100),
    address: z.email(),
    imap: stored_server,
    smtp: stored_server,
  })
  .strict();
const config_schema = z
  .object({ accounts: z.array(account_schema).max(30).default([]) })
  .superRefine((config, context) => {
    if (
      new Set(config.accounts.map((account) => account.id)).size !==
      config.accounts.length
    ) {
      context.addIssue({
        code: "custom",
        message: "Account IDs must be unique",
      });
    }
  });
const patch_schema = account_schema.extend({
  imap: server_schema.extend({ password: z.string().max(4096).optional() }),
  smtp: server_schema.extend({ password: z.string().max(4096).optional() }),
});
const form_schema = z.strictObject({ accounts: z.array(patch_schema).max(30) });
type Account = z.infer<typeof account_schema>;
type Protocol = "imap" | "smtp";
const protocols = ["imap", "smtp"] as const;

/** 引用与认证目标绑定，配置被手动更改时不能将旧密码交给另一个服务器。 */
function target(id: string, protocol: Protocol, server: z.infer<typeof server_schema>) {
  return JSON.stringify([id, protocol, server.host, server.port, server.secure, server.user]);
}
function credential_key(account: Account, protocol: Protocol) {
  const server = account[protocol];
  if (!("credential" in server)) return;
  const scope = createHash("sha256").update(target(account.id, protocol, server)).digest("hex");
  return `form:${scope}:${server.credential}`;
}

export function read_accounts(config: unknown) {
  const parsed = config_schema.safeParse(config);
  if (!parsed.success) throw new Error("Invalid email account settings");
  return parsed.data.accounts;
}

/** 显式列举公开字段，不向 Desktop 和 Agent 返回密码、版本或凭据键。 */
export function public_accounts(config: unknown): { accounts: EmailAccountView[] } {
  function view({ host, port, secure, user }: Account[Protocol]) {
    return { host, port, secure, user, password_configured: true };
  }
  return { accounts: read_accounts(config).map(({ id, label, address, imap, smtp }) =>
    ({ id, label, address, imap: view(imap), smtp: view(smtp) })) };
}

export function find_account(config: unknown, id: string) {
  const account = read_accounts(config).find(item => item.id === id);
  if (!account) throw new Error("Email account is not configured");
  return account;
}

/** 只读取本次业务需要的协议；收件监听不依赖 SMTP 密码可用性。 */
export async function resolve_account(config: unknown, id: string, secrets: InstanceSecrets,
  use: Protocol | "both"): Promise<EmailAccount> {
  const account = find_account(config, id);
  async function server(kind: Protocol) {
    const { host, port, secure, user } = account[kind];
    const fields = { host, port, secure, user };
    if (use !== "both" && use !== kind) return { ...fields, password: "" };
    const stored = account[kind];
    const password = "password" in stored ? stored.password : await secrets.get(credential_key(account, kind)!);
    if (!password) throw new Error("Email credential unavailable; update account settings");
    return { ...fields, password };
  }
  return { ...account, imap: await server("imap"), smtp: await server("smtp") };
}

/** 全量保存：先检查所有账号，再暂存新版本，最后切换配置并清理失效版本。 */
export async function save_accounts(input: unknown, config: BlockConfigStore, credentials: HostCredentials) {
  const patch = form_schema.safeParse(input);
  if (!patch.success) throw new Error("Invalid email account settings");
  const original = config.get();
  const current = read_accounts(original);
  const staged = new Map<string, string>();
  const next = config_schema.parse({ accounts: patch.data.accounts.map(account => {
    const previous = current.find(item => item.id === account.id);
    function prepare(kind: Protocol) {
      const { password, ...fields } = account[kind];
      const old = previous?.[kind];
      if (!password && (!old || target(account.id, kind, old) !== target(account.id, kind, fields)))
        throw new Error(`Enter the ${kind.toUpperCase()} password for the new server`);
      if (!password && old && "credential" in old) return old;
      const value = password || (old && "password" in old ? old.password : undefined);
      if (!value) throw new Error("Email password required");
      const credential = randomUUID();
      staged.set(credential, value);
      return { ...fields, credential };
    }
    return { ...account, imap: prepare("imap"), smtp: prepare("smtp") };
  }) });
  const retained = new Set<string>();
  const created: string[] = [];
  try {
    for (const account of next.accounts) for (const kind of protocols) {
      const server = account[kind];
      if (!("credential" in server)) throw new Error("Email credential required");
      const key = credential_key(account, kind)!;
      retained.add(key);
      const value = staged.get(server.credential);
      if (value) {
        await credentials.stage(key, value);
        created.push(key);
      }
    }
    if (JSON.stringify(original) !== JSON.stringify(config.get())) throw new Error("Email settings changed; reload before saving");
    await config.set(next);
  } catch (error) {
    // 宿主可能在写入后才报告失败，不能回收已经提交的引用。
    if (JSON.stringify(original) === JSON.stringify(config.get()))
      await Promise.allSettled(created.map(key => credentials.remove(key)));
    throw error;
  } finally { staged.clear(); }
  const obsolete = current.flatMap(account => protocols.map(kind => credential_key(account, kind)))
    .filter((key): key is string => !!key && !retained.has(key));
  const cleanup = await Promise.allSettled(obsolete.map(key => credentials.remove(key)));
  return { snapshot: public_accounts(next), cleanup_failed: cleanup.some(item => item.status === "rejected") };
}
