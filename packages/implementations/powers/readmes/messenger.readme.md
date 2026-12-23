# Messenger

Connects Bot Accounts to Agent Sessions through Telegram, Feishu / Lark, QQ, and personal WeChat (ClawBot / iLink).

## Bot Accounts

- City owns one Messenger Power runtime and its reliable Inbox/Outbox.
- Multiple Accounts can use the same provider.
- Each Account selects a default Agent for inbound routing; no Workspace binding is required. This binding does not restrict which Agent may send through the Bot.
- Credentials stay in City Power Config and are never copied into Agent state.
- Desktop applies Account changes immediately by restarting only that Connector.

## QQ Bot

Create a bot on the [QQ Open Platform](https://bot.q.qq.com/open). In **Messenger → Add Bot Account → QQ**, enter a name and choose the default Agent. Scan with mobile QQ, confirm one bot, check the App ID, and save. A scan session lasts five minutes. You can also enter the App ID and App Secret manually. Update the secret or scan again for the same bot in Settings. Configuration uses `provider: "qq"`, `app_id`, and `app_secret`. Each App ID can be added once.

The WebSocket connection receives direct and group messages without a public callback URL. Direct chats support a typing indicator during execution. QQ channels, threads, reactions, and buttons are unsupported. Handle questions and approvals in the original Session.

**Group observation**

Choose who can ask the bot a question under **Access → Group chats**. In the latest QQ mobile app, the group owner can select the bot in the member list and allow it to receive all group messages. With mentions only, the bot cannot see ordinary messages.

When group access is enabled, ordinary messages can provide context even if the sender cannot invoke the bot. By default, they trigger no reply or model call. Only attachment types are noted. Each bot keeps up to 20 recent messages per group in memory for up to 30 minutes. Restarting, disabling groups, or receiving a change to the group's delivery scope clears pending context.

When the Agent receives a question, that context joins it in the session and is not attached again to the next question. If a member quotes a message, the bot uses the original text and attachments supplied by QQ. With only a reference, it looks for the text in the same group's pending messages. Current and quoted files share the attachment limit, with current files first. Mentioning everyone does not wake the bot.

**Smart group replies (System One)**

Under **Access**, enable group chats, turn on **Smart group replies**, and choose a decision model. Once selected, the bot can respond without a mention in QQ groups that deliver ordinary messages. Turning off group access clears the model selection.

For ordinary messages from authorized members, System One considers the current message, the paired owner flag, the Agent’s name and roles, and up to six recent messages from that group, including the bot’s public replies. Other members’ messages may also be sent as context to the selected model. Decisions use text and attachment types only. Each call may incur charges.

The Agent is asked to reply only when the model recommends it with at least 80% confidence. An unavailable model, a failed decision or a three-second timeout leaves the bot observing. Consecutive messages may be handled together. Direct mentions always follow group access rules without waiting for System One.

- Receive text, images, files, and voice, with up to eight attachments totaling 8 MiB per message. Messenger uses QQ transcripts when provided. Otherwise it tries transcription if the model catalog is complete and exactly one ASR model is available.
- For `send`, preserve the full `chat_id` from `targets`: `c2c:<user_openid>` for direct chats or `group:<group_openid>` for groups. Send text, local images (PNG/JPEG), and local files up to 5 MiB each. Captions follow as separate messages.
- Recipient settings and platform quotas govern proactive sends. Reply windows and counts are limited. If delivery is unconfirmed, check with the recipient before retrying manually in **Reliability** to avoid duplicates.

## Personal WeChat (ClawBot / iLink)

In **Messenger → Add Bot Account → WeChat**, enter a name and select the default Agent, then choose **扫码登录** (scan to sign in). Scan with WeChat and confirm on your phone. If prompted for pairing digits, enter the digits shown by WeChat on your phone. After confirmation, choose **保存账号** (save account). Login sessions expire after five minutes. Leaving the page or choosing Cancel cancels an unsaved login.

WeChat private chats support sending and receiving text, images, files, voice messages, and videos through the default Agent. QR sign-in binds the owner automatically when it returns a user ID. Otherwise, pair in a private chat. Groups, Thread/Topic targets, reactions, and buttons are unsupported.

When you message the Agent, each message can include up to 10 attachments totaling 8 MiB. The Agent receives WeChat voice transcripts when available. If an attachment cannot be read, the text and other available attachments still go through.

To send attachments from the Agent, use local files in the current Workspace, up to 8 MiB each. Use `voice` for WAV or SILK clips up to 60 seconds. Use `audio` to send an original audio file such as an MP3. Captions follow their attachments as text.

When the Account reports an expired login, open **Settings → 重新登录** (sign in again), scan with the original WeChat identity, and choose **保存登录** (save login). This preserves the Account ID, Conversations, and routing. Network failures reconnect with Account backoff; expired authentication waits for a fresh scan.

The host saves credentials directly; the page receives only the QR image, status, and Bot identity. Reply context is stored privately per Account and peer and restored alongside the receive cursor. It is never included in model prompts. A peer must message first to establish reply context. Even a known target does not guarantee proactive delivery at an arbitrary time or scheduled reminder delivery. Account eligibility, context lifetime, rate limits, and client availability depend on the platform.

Public text questions can be answered by quoting the exact question message when the platform supplies a referenceable message ID. Choice questions, approvals, and secret input require the original Session's host interface. Ordinary chat replies never approve operations. WeChat messages cannot be edited, so closed questions may remain visible but cannot submit another answer.

Before sending, WeChat deliveries are persisted as requiring confirmation. Unconfirmed sends, timeouts, cancellation, or process exit during sending leave the item in **Reliability** without automatic replay. Check whether the peer received it before manually retrying; a manual retry may deliver a duplicate.

## Conversations

Each external chat and thread under an Account maps to its own Channel Session (`type = "chat"`, `kind = "channel"`), owned by the bound Agent. Histories are separate from other chats and the Agent's main conversation. Session Messages are the canonical conversation history. Messenger only stores routing, delivery state, Access, and diagnostic Activity.

Changing the bound Agent or resetting a Conversation creates a new Channel Session and preserves the previous Session. Agent main and Channel Sessions load the same Session management tools. In Desktop they default to the Agent's shared main Workspace, with the same Workspace tools, Powers, and custom Agent tools. SDK hosts provide the default context through the Agent's `workspace` option. Histories stay separate; file and Shell context follow the current Workspace.

Inbox deduplicates by `account_id` + external `chat_id` + platform `message_id`. Storage updates are transactional and preserve message IDs, payloads, delivery state, and routing references; an error rolls back the update and leaves the existing database intact.

## Proactive messages and attachments

Use `messenger({ action: "accounts", args: {} })` to list configured Bots without credentials and `messenger({ action: "targets", args: { account_id: "support-telegram" } })` to list known external chats. Omit `account_id` to list targets across Accounts. Targets are not filtered by Agent; a send does not require a pre-existing Conversation.

```ts
messenger({
  action: "send",
  args: {
    account_id: "support-telegram",
    chat_id: "123456789",
    content: [
      { type: "text", text: "Today's report" },
      { type: "file", source: "reports/daily.md", caption: "Daily report" },
    ],
  },
});
```

`send` takes `account_id`, `chat_id`, optional `thread_id`, ordered `content`, and optional `available_at` (earliest delivery time as Unix milliseconds). `content` contains 1–64 blocks; `thread_id` supports only a positive-integer Telegram Topic ID and is unsupported on Feishu/Lark, QQ, and WeChat. Blocks are `{ type: "text", text }` or `{ type: "file" | "image" | "voice" | "audio" | "video", source, caption? }`. Text is literal and does not parse attachment instructions. No `session_id` or Conversation ownership is required.

Local sources are read through the calling Workspace's controlled `read_file` and snapshotted before enqueueing, with a current 8 MiB limit per local file (5 MiB on QQ). Telegram also accepts HTTP(S) attachment URLs; each attachment caption is limited to 1024 characters. Feishu/Lark requires local files: images upload as images, other media types upload as files, and captions follow as text. Platform media constraints and permissions still apply; the Bot must be able to reach the target chat, even when its ID is known.

`messenger({ action: "react", args: { account_id, chat_id, message_id, emoji } })` enqueues a Telegram reaction; `thread_id` and `is_big` are optional. `emoji` must be a supported Unicode emoji. `react` only confirms enqueueing.

For immediate messages, `send` waits up to 15 seconds after enqueueing. `status` is the current Outbox state. `outcome` is `confirmed` when the platform accepts the message (with `external_message_id` when available), `scheduled` for future sends, or `queued` while offline. Future sends return immediately. `unknown` means the wait ended but delivery may still proceed. `unconfirmed` means the attempt ended without confirmation. Check before retrying; never automatically resend pending or uncertain content. Platform confirmation is not a read receipt.

`context` reads current IM context and accepts an optional `session_id` belonging to the calling Agent. Use Session tools to read canonical history.

## Bot access

Open **Access** on the bot account in Desktop. Set **Private chats** and **Group chats** independently. Private chats default to **Only me** and group chats default to **Off**. WeChat only shows private chats.

If the account has no owner, send `/pair` in a private chat with the bot. Enter your own code in Desktop and select **Pair**. The code is valid for this bot for 10 minutes. Send a new message after pairing. Blocked messages are not replayed.

- **Off** disables group chats for everyone, including the owner. This option is only available for groups.
- **Only me** allows the paired owner.
- **Selected users** allows the owner and the platform user IDs you add. Private and group chats share one list, used only where you select this option.
- **Everyone** allows all identified users who can reach the bot in that setting. For private chats, this includes people outside your groups.

For example, set private chats to **Only me** and group chats to **Everyone** so group members can mention the bot in a group but only you can use it privately.

**Identifying the owner in groups**

- Telegram matches the sender's personal user ID automatically. Messages sent anonymously or on behalf of a channel do not enter the conversation.
- Mention the bot in a QQ group. A matching member ID identifies the paired owner automatically. If QQ assigns a different ID, the bot treats the sender as a regular member. **Only me** blocks that ID, **Selected users** requires it on the list, and **Everyone** allows it.

The `is_owner` flag identifies the paired bot owner on each message, independently of group ownership or admin status. The agent can tailor replies to the sender. Group replies should stay within shared context even when the owner asks. The flag grants no approval rights.

## Questions and approvals

Telegram sends Session questions one at a time. Reply to each text question's message; use inline buttons for a single choice, or select multiple options and press **Submit**. Only after all questions are answered does Messenger submit the complete answer set to the original Session interaction.

The original sender can answer their own public questions. After pairing your Telegram account, open **Access → Remote approvals** and enable the agents you want to manage. Only the paired owner can receive these questions and approvals in private. Chat access alone does not grant approval rights.

Selected Agent requests, including Desktop and Work requests, are automatically projected to that private chat. `/inbox` lists current requests, with 20 entries per page (`/inbox 2` for the next page), and opens their existing bound messages. Commands and buttons are handled by Connector/Runtime without a model Turn or a model approval Action.

Approval messages show the Agent, original Session/Turn, and complete actual operation, with **批准一次** (approve once) and **拒绝** (deny). Oversized, incomplete, redacted, or private operations and Shell stdin writes require the original host. City rechecks the authenticated Connector actor, current grant, full original reference, running waiter, and the exact presented request. The original Session serializes the final decision; a Desktop or IM response invalidates other displays. Revoked grants block old callbacks, including after a new grant is issued.

Completed, cancelled, or invalid requests have buttons removed; known-message status updates can retry. Uncertain delivery or response submission is never automatically repeated; inspect the original Session. Forms containing secret questions send only a host-entry reminder; private question text and answers never enter chat or response audit logs.

Feishu text questions accept replies to the question message. Choice questions stay in the original host because the SDK's public WebSocket connection does not support card callbacks. Messenger does not enable private SDK APIs, add an HTTP callback server, or substitute numbered-text answers.

## Completion delivery

Every nonempty final Channel Turn output is sent as text and enters Outbox through `session.turn_committed`, including Turns triggered by delegated Work Session results. Turn routes retain their original Inbox message and thread rather than selecting the latest message. Stable completion and Conversation identifiers deduplicate Outbox submissions. Failed Turns send a brief failure notice; stopped Turns do not reply automatically.

Automatic replies do not interpret frontmatter or attachment instructions. Send attachments with structured `send` content. The prompt asks the Agent to skip routine announcements and confirmations. Once the platform confirms the full reply for the current chat or topic, the Agent normally leaves the final reply empty. It can still answer other questions or explain a problem.

Agent journals completion events and retries callback failures independently from model execution. Custom SDK hosts call `agent.resume_work()` after assembling agents, Powers, Workspaces, and subscriptions to restore pending callbacks. Application callbacks can use the same Hook and must deduplicate by `completion_id`.

In Desktop, use the add button on the Messengers page to choose Telegram, Feishu/Lark, WeChat, or QQ and create the corresponding Bot Account.

Protocol reference and Tencent MIT notice: [WeChat protocol reference](./wechat-protocol-notice.md).
