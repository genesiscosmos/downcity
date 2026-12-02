# Messenger

Connects Bot Accounts to Agent Sessions through Telegram and Feishu / Lark.

## Bot Accounts

- City owns one Messenger Power runtime and its reliable Inbox/Outbox.
- Multiple Accounts can use the same provider.
- Each Account selects a default Agent for inbound routing; no Workspace binding is required. This binding does not restrict which Agent may send through the Bot.
- Credentials stay in City Power Config and are never copied into Agent state.
- Desktop applies Account changes immediately by restarting only that Connector.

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

`send` takes `account_id`, `chat_id`, optional `thread_id`, ordered `content`, and optional `available_at` (earliest delivery time as Unix milliseconds). `content` contains 1–64 blocks; `thread_id` supports only a positive-integer Telegram Topic ID and is unsupported on Feishu/Lark. Blocks are `{ type: "text", text }` or `{ type: "file" | "image" | "voice" | "audio" | "video", source, caption? }`. Text is literal and does not parse attachment instructions. No `session_id` or Conversation ownership is required.

Local sources are read through the calling Workspace's controlled `read_file` and snapshotted before enqueueing, with a current 8 MiB limit per local file. Telegram also accepts HTTP(S) attachment URLs; each attachment caption is limited to 1024 characters. Feishu/Lark requires local files: images upload as images, other media types upload as files, and captions follow as text. Platform media constraints and permissions still apply; the Bot must be able to reach the target chat, even when its ID is known.

`messenger({ action: "react", args: { account_id, chat_id, message_id, emoji } })` enqueues a Telegram reaction; `thread_id` and `is_big` are optional. `emoji` must be a supported Unicode emoji. Send/react receipts confirm enqueue acceptance, not platform delivery; do not automatically repeat an uncertain send.

`context` reads current IM context and accepts an optional `session_id` belonging to the calling Agent. Use Session tools to read canonical history.

## Access feedback

For unauthorized Telegram and Feishu group messages, the Bot replies to the source message with a pending-review or denied notice and directs the sender to an administrator in **Messenger Access**. Notices are limited to once per minute for each Account, chat, and sender. Access approval does not replay blocked messages; the sender must resend them.

## Questions and approvals

Telegram sends Session questions one at a time. Reply to each text question's message; use inline buttons for a single choice, or select multiple options and press **Submit**. Only after all questions are answered does Messenger submit the complete answer set to the original Session interaction.

The unique sender from the original source Turn can answer their own public questions. Cross-source management requires a separate host grant: have the user message the Telegram Bot privately, allow chat Access, then select the verified private chat and Agents in the Account's **Access → Interaction 管理** settings and grant management and approval permission. Access alone never grants approval authority.

Selected Agent requests, including Desktop and Work requests, are automatically projected to that private chat. `/inbox` lists current requests, with 20 entries per page (`/inbox 2` for the next page), and opens their existing bound messages. Commands and buttons are handled by Connector/Runtime without a model Turn or a model approval Action.

Approval messages show the Agent, original Session/Turn, and complete actual operation, with **批准一次** (approve once) and **拒绝** (deny). Oversized, incomplete, redacted, or private operations and Shell stdin writes require the original host. City rechecks the authenticated Connector actor, current grant, full original reference, running waiter, and the exact presented request. The original Session serializes the final decision; a Desktop or IM response invalidates other displays. Revoked grants block old callbacks, including after a new grant is issued.

Completed, cancelled, or invalid requests have buttons removed; known-message status updates can retry. Uncertain delivery or response submission is never automatically repeated; inspect the original Session. Forms containing secret questions send only a host-entry reminder; private question text and answers never enter chat or response audit logs.

Feishu text questions accept replies to the question message. Choice questions stay in the original host because the SDK's public WebSocket connection does not support card callbacks. Messenger does not enable private SDK APIs, add an HTTP callback server, or substitute numbered-text answers.

## Completion delivery

Every final Channel Turn output is sent as text and enters Outbox through `session.turn_committed`, including Turns triggered by delegated Work Session results. Turn routes retain their original Inbox message and thread rather than selecting the latest message. Stable completion and Conversation identifiers deduplicate Outbox submissions. Failed Turns send a brief failure notice; stopped Turns do not reply automatically.

Automatic final replies do not interpret frontmatter or attachment instructions. Send attachments with structured `send` content, and avoid repeating explicitly sent content in a nonempty final reply, which is also delivered automatically.

Agent journals completion events and retries callback failures independently from model execution. Custom SDK hosts call `agent.resume_work()` after assembling agents, Powers, Workspaces, and subscriptions to restore pending callbacks. Application callbacks can use the same Hook and must deduplicate by `completion_id`.

In Desktop, use the add button on the Messengers page to choose Telegram or Feishu/Lark and create the corresponding Bot Account.
