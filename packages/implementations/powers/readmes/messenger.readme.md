# Messenger

Connects Bot Accounts to Agent Sessions through Telegram, Feishu / Lark, and QQ.

## Bot Accounts

- City owns one Messenger Power runtime and its reliable Inbox/Outbox.
- Multiple Accounts can use the same provider.
- Each Account selects a default Agent for new Conversations; no Workspace binding is required.
- Credentials stay in City Power Config and are never copied into Agent state.
- Desktop applies Account changes immediately by restarting only that Connector.

## Conversations

Each external chat and thread under an Account maps to its own Channel Session (`type = "work"`, `kind = "channel"`), owned by the bound Agent. Histories are separate from other chats and the Agent's main conversation. Session Messages are the canonical conversation history. Messenger only stores routing, delivery state, Access, and diagnostic Activity.

Changing the bound Agent or resetting a Conversation creates a new Channel Session and preserves the previous Session. Agent main and Channel Sessions load the same Session management tools. In Desktop they default to the Agent's shared main Workspace, with the same Workspace tools, Powers, and custom Agent tools. SDK hosts provide the default context through the Agent's `workspace` option. Histories stay separate; file and Shell context follow the current Workspace.

Inbox deduplicates by `account_id` + external `chat_id` + platform `message_id`. Storage updates are transactional and preserve message IDs, payloads, delivery state, and routing references; an error rolls back the update and leaves the existing database intact.

## Access feedback

For unauthorized Telegram and Feishu group messages, the Bot replies to the source message with a pending-review or denied notice and directs the sender to an administrator in **Messenger Access**. Notices are limited to once per minute for each Account, chat, and sender. Access approval does not replay blocked messages; the sender must resend them.

## Questions and approvals

Telegram sends Session questions one at a time. Reply to each text question's message; use inline buttons for a single choice, or select multiple options and press **Submit**. Only after all questions are answered does Messenger submit the complete answer set to the original Session interaction.

Only the unique sender from the original source Turn can answer. Each answer is bound to the Account, chat, and question message. Messenger rechecks direct/group Access, the exact original `session_type`, `session_id`, `turn_id`, and `interaction_id`, and `can_respond`. Child Session questions require a verified Messenger source reached through the exact parent creation Turn; unresolved sources leave the request in its original host interface.

Completed, cancelled, or invalid requests have their buttons removed; failed message updates are retried. An uncertain question-message send is not automatically repeated; continue in the original host interface.

Tool approval notices show the actual command, `cwd`, and tool input when they fit, or ask the user to inspect the full operation in the host. External chat identities have no trusted mapping to host approval identities, so tool approvals stay in the original host and have no remote approval buttons. Forms containing a secret question only send a reminder to use the original private interface; secret question text and answers are never sent to chat.

Feishu text questions accept replies to the question message. Choice questions stay in the original host because the SDK's public WebSocket connection does not support card callbacks. Messenger does not enable private SDK APIs, add an HTTP callback server, or substitute numbered-text answers.

## Completion delivery

Every final Channel Turn output enters Outbox through `session.turn_committed`, including Turns triggered by delegated Work Session results. Turn routes retain their original Inbox message and thread rather than selecting the latest message. Stable completion and Conversation identifiers deduplicate Outbox submissions. Failed Turns send a brief failure notice; stopped Turns do not reply automatically.

Agent journals completion events and retries callback failures independently from model execution. Custom SDK hosts call `agent.resume_work()` after assembling agents, Powers, Workspaces, and subscriptions to restore pending callbacks. Application callbacks can use the same Hook and must deduplicate by `completion_id`.

In Desktop, use the add button on the Messengers page to choose Telegram, Feishu/Lark, or QQ and create the corresponding Bot Account.
