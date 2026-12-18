/**
 * Messenger Access 公开行为测试。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { MessengerAccessService } from "../bin/messenger.js";
import { TelegramBot } from "../bin/messenger/channels/telegram/Bot.js";

function create_project_root() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "downcity-chat-access-"));
}

function remove_project_root(project_root) {
  fs.rmSync(project_root, { recursive: true, force: true });
}

function telegram_identity(issuer, chat_type = "private") {
  return {
    channel: "telegram",
    issuer,
    subject_id: "8444574557",
    display_name: "Access Tester",
    chat_id: chat_type === "private" ? "8444574557" : "-100001",
    chat_type,
  };
}

const account = { provider: "telegram", account_id: "telegram-main" };

test("配对码绑定私聊身份，不能跨账号或重复使用", () => {
  const project_root = create_project_root();
  try {
    const service = new MessengerAccessService({ data_path: project_root });
    const sender = telegram_identity(account.account_id);
    const first = service.evaluate(sender, account);
    assert.equal(first.allowed, false);
    assert.match(first.pairing_code, /^[A-F0-9]{12}$/);
    assert.equal(service.evaluate(sender, account).pairing_code, first.pairing_code);
    assert.equal(service.check(sender, account).pairing_code, undefined);
    assert.throws(() => service.pair({ ...account, account_id: "other" }, first.pairing_code));
    assert.equal(service.pair(account, first.pairing_code).owner_id, sender.subject_id);
    assert.throws(() => service.pair(account, first.pairing_code));
    assert.equal(service.evaluate(sender, account).allowed, true);
  } finally {
    remove_project_root(project_root);
  }
});

test("Telegram 在私聊展示配对码，不展示 Agent 或请求编号", () => {
  const project_root = create_project_root();
  try {
    const bot = new TelegramBot(
      {
        account_id: "telegram-main",
        agent_id: "lucas_whitman",
        workspace_path: project_root,
        storage_path: project_root,
        logger: {
          debug() {},
          info() {},
          warn() {},
          error() {},
        },
        evaluate_access: async () => ({ allowed: true }),
        receive_message: async () => ({ chat_key: "test", position: 1 }),
        record_audit: async () => {},
        clear_conversation: async () => {},
      },
      "test-token",
    );
    const text = bot.buildAccessBlockedText({
      result: {
        allowed: false,
        reason: "pairing", scope: "direct", pairing_code: "ABC123456789",
      },
    });
    assert.match(text, /ABC123456789/);
    assert.doesNotMatch(text, /lucas_whitman|访问请求/);
  } finally {
    remove_project_root(project_root);
  }
});

test("群聊开关不放宽用户范围；公开聊天不赋予本人身份", () => {
  const project_root = create_project_root();
  try {
    const service = new MessengerAccessService({ data_path: project_root });
    const sender = telegram_identity(account.account_id);
    const group = telegram_identity(account.account_id, "supergroup");
    const other = { ...group, subject_id: "someone-else" };
    assert.equal(service.evaluate(group, account, true).pairing_code, undefined);
    const policy = { mode: "selected", user_ids: [sender.subject_id], allow_groups: false };
    service.configure(account, policy);
    assert.equal(service.evaluate(sender, account).allowed, true);
    assert.equal(service.evaluate(group, account).allowed, false);
    service.configure(account, { ...policy, allow_groups: true });
    assert.equal(service.evaluate(group, account).allowed, true);
    assert.equal(service.evaluate(other, account).allowed, false);
    service.configure(account, { ...policy, mode: "everyone", allow_groups: true });
    assert.equal(service.evaluate(other, account).allowed, true);
    assert.equal(service.check(other, account).is_owner, false);
    service.configure(account, { ...policy, mode: "owner" });
    assert.equal(service.check(sender, account).allowed, false);
  } finally {
    remove_project_root(project_root);
  }
});
