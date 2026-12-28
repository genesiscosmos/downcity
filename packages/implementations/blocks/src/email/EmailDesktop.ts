/** Desktop 邮箱管理入口。配置、写信请求在此独立校验，普通邮件操作交由 Agent 执行。 */
import type { BlockJsonObject, BlockJsonValue, BlockLifecycleContext, InstanceSecrets } from "@downcity/city/block";
import { z } from "zod";
import { EmailComposeRequests } from "./Compose.js";
import { find_account, public_accounts, resolve_account, save_accounts } from "./Config.js";
import { account_input, public_error, reply_input, send_input } from "./EmailContract.js";
import { with_imap } from "./MailClient.js";
import { verify_smtp } from "./Smtp.js";

/** 只有账号配置成功落盘后才通知当前 City 的收件监听器重连。 */
export function register_email_desktop(context: BlockLifecycleContext, secrets: InstanceSecrets, refresh: () => void): void {
  let saving = false;
  const compose_requests = new EmailComposeRequests(context);
  context.block.action({
    id: "email.config.read",
    run: async () =>
      public_accounts(context.config.get()) as unknown as BlockJsonValue,
  });
  context.block.action({
    id: "email.config.save",
    run: async (input, { credentials }) => {
      if (saving) throw new Error("Email settings are being saved");
      saving = true;
      try {
        const { snapshot, cleanup_failed } = await save_accounts(input, context.config, credentials);
        refresh();
        return { ...snapshot, cleanup_failed } as unknown as BlockJsonValue;
      } finally { saving = false; }
    },
  });
  context.block.action({
    id: "email.config.test",
    run: async (input) => {
      const { account_id } = account_input.parse(input);
      const account = await resolve_account(context.config.get(), account_id, secrets, "both");
      try {
        await with_imap(account, context.abort_signal, async () => undefined);
        await verify_smtp(account, context.abort_signal);
        return {
          success: true,
          message:
            "IMAP and SMTP authentication succeeded. No email was sent.",
        };
      } catch (error) {
        return { success: false, message: public_error(error) };
      }
    },
  });
  context.block.action({
    id: "email.agents",
    run: async () => {
      const agents = await context.system.list_agents();
      const access = await Promise.allSettled(
        agents.map(async (agent) => {
          const result = await context.system.invoke_agent_block({
            agent_id: agent.agent_id,
            block_id: context.block.id,
            action_id: "accounts",
            input: {},
          });
          return result &&
            typeof result === "object" &&
            !Array.isArray(result) &&
            result.success === true
            ? agent
            : null;
        }),
      );
      return access.flatMap((entry) =>
        entry.status === "fulfilled" && entry.value ? [entry.value] : [],
      ) as unknown as BlockJsonValue;
    },
  });
  // 无 Session 的宿主调用不具备审批端口，外发从 compose 转入普通 Chat Session。
  context.block.action({
    id: "email.compose",
    run: async (payload) => {
      const request = z
        .object({
          agent_id: z.string().min(1),
          request_id: z.uuid(),
          action: z.enum(["send", "reply"]),
          input: z.unknown(),
        })
        .strict()
        .parse(payload);
      const input =
        request.action === "send"
          ? send_input.parse(request.input)
          : reply_input.parse(request.input);
      find_account(context.config.get(), input.account_id);
      const permitted = await context.system.invoke_agent_block({
        agent_id: request.agent_id,
        block_id: context.block.id,
        action_id: "accounts",
        input: {},
      });
      if (
        !permitted ||
        typeof permitted !== "object" ||
        Array.isArray(permitted) ||
        permitted.success !== true
      ) {
        throw new Error("The selected Agent does not have Email access");
      }
      return (await compose_requests.submit({
        agent_id: request.agent_id,
        request_id: request.request_id,
        action: request.action,
        input: input as BlockJsonObject,
      })) as unknown as BlockJsonValue;
    },
  });
  for (const action_id of [
    "accounts",
    "mailboxes",
    "list",
    "read",
    "read_attachment",
    "download_attachment",
    "mark_read",
  ] as const) {
    context.block.action({
      id: `email.${action_id}`,
      run: async (input) => {
        const { agent_id, ...payload } = z
          .object({ agent_id: z.string().min(1) })
          .passthrough()
          .parse(input);
        return (await context.system.invoke_agent_block({
          agent_id,
          block_id: context.block.id,
          action_id,
          input: payload as BlockJsonValue,
        })) as unknown as BlockJsonValue;
      },
    });
  }
}
