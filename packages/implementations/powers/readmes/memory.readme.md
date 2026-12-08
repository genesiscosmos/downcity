# Memory

MemoryPower owns persistent Agreements and searchable Knowledge. One platform data root has one local user (`local`), independent of Downtown login accounts. City owns base user information; Memory owns record semantics, creation context, processing and durable commits.

## Flow

Agreement and Knowledge share one canonical record store. Agreement has a complete content field and no title; Knowledge requires an independent title and content. User and Agent Agreements generate the Profile context. Knowledge is searched and read when needed. Profile is a derived view, not a separate writable document.

Each Turn loads the complete current Agreement projection. Before each Step request, required changes replace the corresponding Profile blocks in the Turn baseline. Complete system text is not persisted or restored. Required-memory loading failures must stop the model call; they must not silently omit agreements. Saving and loading into a Session are separate outcomes.

Ordinary actions use deterministic commits. Semantic actions create a bounded Memory Job, then a dedicated work/memory Session reviews fixed sources and stages changes. The host validates and commits; the model's final text is not a commit receipt. Background consolidation is disabled by default.

## Memory selection and evidence

Select memory for expected future usefulness: enduring goals and stable constraints, decision reasons, strategies and verified lessons that can change future choices or avoid repeated investigation. Skip routine logs, temporary progress and state readily available from the environment; short-term next steps belong in Task or Session context. Keep Agreements concise; put detailed experience and project information in searchable Knowledge.

When learning from success or failure, distinguish observations, explanations and verified rules. The business Agent should test explanations when authorized and practical, then retain the rule, verification evidence, applicable conditions and limitations. A successful retry, human acceptance or an exact quote alone does not establish causation. Repeated references are not new evidence. An untested explanation must not become a verified lesson; retain labeled observations or unresolved questions only when clearly useful, without accumulating speculation. Explicit user preferences and agreements require no experimental verification.

Session sources contain only canonical user and Agent body text. Tool Parts and outputs, attachments, context and other non-body fields are excluded at the storage query boundary. Text within persisted inbound Input content is eligible only with its own trusted user identity; runtime events cannot become user evidence. Only captured body text counts toward the digest budget.

The dedicated Memory Session reviews only the support in provided sources, including claimed verification; it does not perform business experiments. Narrow or skip unsupported conclusions, preserve counterevidence and uncertainty, and do not treat existing memories as independent corroboration. Explicit credential patterns are rejected in record text and captured source text, including digest inputs. This guard does not classify all sensitive information; keep unrelated private material out of selected evidence. Source and commit checks establish traceability and storage consistency, not semantic truth. Explicit remember directly saves submitted content; the calling Agent is responsible for its selection and wording.

Use the canonical `memory_id` returned by tools: `agent/<agent_id>/wiki/<opaque_id>`, `user/<hex_user_id>/wiki/<opaque_id>` or `workspace/<hex_workspace_id>/wiki/<opaque_id>`. Preserve the complete ID without URI prefixes, leading slashes or whitespace. A returned `memory:...@version#L...` citation is a body reference, not a record ID. Reads, updates, forgetting, revisions and management history share the same validation.

## remember

Create an Agreement:

```json
{"scope":"agent","kind":"agreement","content":"Ask for confirmation before changing multiple modules."}
```

Create Knowledge:

```json
{"scope":"workspace","kind":"knowledge","title":"Configuration snapshot boundary","content":"A turn uses one fixed configuration snapshot. Check the current implementation before relying on a specific reload path."}
```

`scope`, `kind` and `content` are required. Knowledge also requires `title`; Agreement forbids it. Workspace supports Knowledge only. remember saves supplied content directly without a model call. remember, update and forget never read Session text. The calling Agent judges agreements from the user's instructions. Optional `request_id` binds a replayable request; committed replays return the original receipt without duplicate writes. Titles are not unique keys and never select records for overwrite.

The host supplies memory_id, resolved scope, version, state, creation agent_id and, when a Session exists, session_id/session_type, plus created_at and updated_at. Management writes without an execution Session omit these fields. Updates preserve the original creation context and created_at; updated_at changes when content changes. Identical content returns unchanged. Creation context locates the request and does not establish semantic support. Memory validates content format, budgets, permissions, versions and persistence. Internal semantic inputs remain in Job and migration audit data, outside the record.

A successful write returns status=committed or unchanged, operation, request_id, commit_id, committed_at and record. Record state is active, invalidated or deleted and does not express verification. Agreement activation is next_turn_or_new_session; Knowledge activation is on_recall. A delete receipt omits the removed body.

## Profile maintenance

Use read to obtain the full record and version. update requires memory_id, expected_version and complete replacement content; Knowledge also requires the complete title. Scope and kind cannot change through update. forget requires memory_id and expected_version; state may be invalidated or deleted, defaulting to deleted. Neither state remains in ordinary read/list/search or the Agreement projection. Ordinary writes do not inspect Session history or require quoted user text.

list and search accept optional scope and kind. list also accepts `sort: "updated_at" | "created_at"`, defaulting to `updated_at`: it orders the complete filtered collection newest first, breaks timestamp ties by memory_id, then applies offset and limit. Search indexes Knowledge title and body separately; body citations preserve their original lines and record version. Desktop Agreement collections preview up to two lines of content directly, without adding or persisting a title. Knowledge labels always use title.

digest requires session_id, type (chat/work), scope and kind, with an optional bounded max_messages. revise requires memory_id, expected_version and instruction, with optional evidence. optimize consolidates a fixed snapshot of existing records in one scope and kind, including records without Session quotes. A complete optimization snapshot permits 100 records and 64,000 UTF-16 code units of serialized inputs; exceeding a limit fails without partial submission. Digest defaults to the latest 30 messages; max_messages accepts 1–100. It fixes message and stable Part boundaries and reads user/Agent body text through bounded pages, splitting long text into continuous ranges. The complete window permits 100 fragments, 64,000 Unicode code points and 256,000 UTF-8 bytes; exceeding a limit fails instead of submitting a partial window. Revise uses the bound record/version, its instruction and optional evidence without scanning history. These actions return asynchronous Jobs. Only succeeded with a durable receipt confirms committed changes; skipped means no changes. Pending or failed changes are not saved records.

The dedicated Session has one memory_stage tool for both kinds. It reads sources, searches before creating, and reads exact records and versions before updating or invalidating. Every staged change cites its fixed authorized computation inputs; existing records support consolidation without becoming independent evidence. Consolidation preserves applicable agreements, conditions and evidence; it does not move records across scopes or turn Knowledge into Agreements.

jobs and job_status omit source text. job_detail shows captured before/after, labels, actual read versions and source excerpts, rather than reconstructing history from current data. retry keeps the original sources, scope and kind, then resolves the current model configuration for its new attempt. Automatic batches are retried through their scope management.

The original calling Session/Turn receives a completion summary only while it can accept one. Otherwise the result remains in processing records, without starting another turn. delivery_status describes result delivery, not memory commit status. Delivery retries never repeat the memory commit.

## Desktop management

The Memory Sidebar contains only User agreements, User knowledge and Project knowledge, followed by a divider, Processing records and Settings. Mainview shows the selected category's collection. Its heading and count are on the left; the authorized Workspace selector for Project knowledge, Recently updated / Recently created sorting, New and More → Refresh are on the right. Filter the full authorized collection by category and project, sort newest first, then paginate with 30 records per page. Token counts are hidden by default.

Collections reuse the grouped-row style of Settings and Agent Info → Skills: one subtly shaded surface, shared rounded corners and light dividers. Knowledge shows a title and body summary; Agreements preview up to two lines of content directly. Each row has a short update time on the right with the full timestamp on hover.

Record details, creation and editing open in BayBar tabs. Reopening the same scope, Agent, project and memory ID reuses one tab. Changing category, sorting, project or the main page retains open-tab drafts. Opening or closing a record tab preserves the collection's category, sort order, page and scroll position. Closing an unsaved tab asks for confirmation; submission blocks closing that tab. Updates and deletion use the read version. Failed saves and conflicts retain the draft, and conflicts require reviewing the current content.

Details use one action bar with Edit and More on the right. Knowledge shows its real title; Agreements display their full Markdown body directly. Scope and update time appear once in one line. Creation details and version history open from More and temporarily replace the body; Back to content restores reading. History loads on demand, with each version initially collapsed. Editing shows only required fields and Save/Cancel: title and body for Knowledge, body only for Agreements. Creation details and history provide traceability, not verification.

The main page manages User Agreements, User Knowledge and authorized Workspace Knowledge. Agent Profile's Memory entry provides Agreements, Knowledge and Processing records within that Agent's private scope and reuses the shared record interface. Independently opened resource views also reuse that interface within their trusted context. Processing records retain fixed evidence, before/after changes, status and failed-job retries. Settings shows provider status, execution Agent and model configuration.

## Background consolidation

Trusted host APIs explicitly enable one Agent, Workspace context and scope combination. Automatic batches write only private Agent Knowledge or explicitly shareable Workspace Knowledge. They never write Agreements or User Knowledge and do not scan private Session history.

Inputs are explicit corrections and persisted Task acceptance/revision facts with explicit feedback. Execution success, opening a result and ending a turn are not human acceptance. Generated memories and processing feedback are not fresh original evidence.

Maintenance checks run every five minutes. A batch has at most four facts, sixteen sources and 32,000 characters. Each scope reserves at most two computations per UTC day, including retries, at least ten minutes apart. Attempts have a 120-second bound and a Job permits at most three attempts. Empty queues make no model calls. Explicit requests take priority at Job boundaries.

Host management actions are memory.dream.status, memory.dream.configure, memory.dream.correction and memory.dream.retry. They bind the actual Agent/Workspace identity and scope; ordinary model tools do not configure background permissions. Failed or deferred inputs remain pending. Automatic work has no chat recipient.

## Storage and configuration

Each scope has one canonical records manifest, immutable record versions, creation context, history, suppression information and durable commit receipts. Agreement and Knowledge use the same transaction boundary. Profile, list labels and search chunks are rebuildable projections. Logical memory IDs do not describe physical paths.

Mutations check the read version and use a scope lock. Same-request replay returns its fixed receipt; reusing a request key with different content fails. Exact duplicates can return unchanged. Similar wording is not sufficient for semantic deduplication.

Forgetting removes a record from active use but does not erase original Sessions, Job inputs, retained history or backups. Exact-content suppression cannot guarantee suppression of semantic paraphrases. Recreating forgotten content requires explicit current user authorization.

```ts
await city.powers.invoke("memory", "model.config.save", {
  model: selected.model,
  binding_id: selected.binding_id,
});
// Follow the execution Agent again.
await city.powers.invoke("memory", "model.config.save", { model: null });
```

Memory settings default to **Follow Agent**. An explicit Memory Power model takes priority; otherwise processing uses the execution Agent's model. Every new attempt fixes the selected model and authorization before Session creation. The attempt and its recovery retain this snapshot, while configuration changes apply to the next attempt. Town validates the selected source and authorization. An unavailable explicit model fails without fallback. The host controls channel access; switching Downtown accounts does not change the single local User.

On first use, the builtin provider prepares each scope resolved from the trusted access context. If its manifest is absent, it rechecks the scope under the same cross-process lock used for record commits. Only a scope with no stored or legacy material receives a `confirmed_empty` manifest at scope version `0`. This applies to User, new Agents, ordinary Workspaces and internal main Workspaces. Existing manifests are read without replacement; each required scope is checked independently.

The empty check uses metadata, including external User/Agent Profile files, Profile ledgers and backups, scope history, suppression data, unfinished publications and known legacy Memory directories. It does not scan private Session history or load document bodies. Symlinks, corrupt manifests and access failures fail explicitly. Storage adapters must implement `has_entries` without filtering temporary or unknown files. A host storing legacy material outside the adapter must supply `BuiltinMemoryProviderOptions.legacy_scope_probe`.

A scope with legacy material and no manifest fails with `MEMORY_MIGRATION_REQUIRED`. The SDK exports preview_memory_migration, memory_migration_preview_hash and publish_memory_migration accept explicitly supplied materials and reviewed mappings, require complete history/suppression preservation and a trusted write barrier, and do not collect a live data root automatically. Preview and review all existing records before activation; preserve original text, missing-source information, stable IDs and forgotten states. Unresolved agreement coverage or titles block activation. Running a migration, restarting a service and deploying require their own authorization.

Memory Jobs execute on the requesting Agent or a trusted-host `execution_agent_id` naming an existing registered Agent. A dedicated execution profile restores the attempt's fixed model and supplies restricted instructions and tools. Changing Agent or Power model settings does not alter an active attempt; failed-request retries start a new attempt using the current settings.
