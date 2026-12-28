/** 不依赖仓储的资源参数预检，在获取写租约或创建 root 之前完成。 */
import { is_model_reference } from '@downcity/type';
import { is_agent_session_prompt_input_empty } from '@downcity/agent';
import { require_agent_id, require_workspace_id, require_resource_value } from "./ResourceError.js";

/** 只校验可确定的语法；资源存在性、CAS 与引用必须留在用例事务内检查。 */
export function validate_resource_input(method: string, input: Record<string, unknown>): void {
  if (method === "town.connection.delete_disabled") {
    require_resource_value(typeof input.downtown_id === "string" && input.downtown_id.trim()
      && Number.isSafeInteger(input.revision), "Connection ID and confirmed revision required");
  }
  if (method === 'group.get' || method === 'group.exists') require_resource_value(typeof input.id === 'string', 'A complete resource ID is required');
  if (method === 'group.update' || method === 'group.remove') {
    require_resource_value(typeof input.id === 'string' && input.id.trim() && input.id.trim() === input.id, 'Invalid Group ID');
    require_resource_value(input.if_revision === undefined || (typeof input.if_revision === 'string' && input.if_revision.trim()), 'Invalid Group revision');
  }
  if (method.startsWith("agent.")) {
    require_resource_value(input.approval_mode === undefined || input.approval_mode === "ask" || input.approval_mode === "always-allow", "approval_mode must be ask or always-allow");
    if (input.binding_id !== undefined) require_resource_value(is_model_reference(input.model) && typeof input.binding_id === 'string' && input.binding_id.trim(), 'Expected model and binding ID');
    if (input.if_revision !== undefined) require_resource_value(typeof input.if_revision === 'string' && input.if_revision.trim(), 'Invalid Agent revision');
    if (method === "agent.create") {
      require_resource_value(typeof input.name === "string" && input.name.trim(), "name is required");
      if (input.id !== undefined) require_agent_id(input.id);
    } else if (!["agent.list", "agent.catalog", "agent.import_candidates", "agent.import_existing"].includes(method)) require_agent_id(input.id);
    require_resource_value(!(input.loaded && input.unloaded), "loaded and unloaded are mutually exclusive");
    require_resource_value(!(input.model !== undefined && input.unset_model), "model and unset_model are mutually exclusive");
  }
  if (["agent.deletion.execute", "agent.deletion.result"].includes(method) || (method === "agent.delete" && input.operation_id !== undefined)) {
    require_resource_value(typeof input.operation_id === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u.test(input.operation_id), "operation_id must be a UUID v4");
  }
  if (input.if_incarnation !== undefined) require_resource_value(typeof input.if_incarnation === "string" && input.if_incarnation.length > 0, "if_incarnation must be an inspected Agent identity");
  if (method.startsWith("workspace.") && !["workspace.ensure_default", "workspace.list", "workspace.catalog", "workspace.local_roots", "workspace.register"].includes(method)) require_workspace_id(input.id, method === "workspace.get" || method === "workspace.location");
  if (method === "workspace.update") {
    require_resource_value(!(input.manager_agent_id !== undefined && input.unset_manager), "manager_agent_id and unset_manager are mutually exclusive");
    require_resource_value(input.unset_manager === undefined || typeof input.unset_manager === "boolean", "unset_manager must be a boolean");
    if (input.manager_agent_id !== undefined && input.manager_agent_id !== null) require_agent_id(input.manager_agent_id);
  }
  if (method === "workspace.register") {
    if (input.source !== undefined) {
      const source = input.source as Record<string, unknown> | null;
      require_resource_value(source && source.kind === "ssh" && typeof source.host === "string" && source.host.trim(), "SSH source requires kind=ssh and host");
    }
    require_resource_value(input.initialize_dependencies === undefined || typeof input.initialize_dependencies === "boolean", "initialize_dependencies must be a boolean");
    require_resource_value(input.initialize_dependencies !== true || input.source !== undefined, "Dependency initialization requires an SSH Workspace");
  }
  if (method.startsWith("session.")) {
    if (method !== "session.create" || input.type === "chat" || input.agent !== undefined) require_agent_id(input.agent);
    require_resource_value(input.type === undefined || input.type === "work" || input.type === "chat", "type must be chat or work");
    if (method === "session.default_chat") require_resource_value(input.create === undefined || typeof input.create === "boolean", "create must be a boolean");
    if (["session.catalog", "session.record", "session.tool_detail"].includes(method)) {
      require_resource_value(input.archived === undefined || typeof input.archived === "boolean", "archived must be a boolean");
    }
    if (!["session.list", "session.catalog", "session.workspace_activity", "session.create", "session.default_chat"].includes(method)) require_resource_value(typeof input.session_id === "string" && input.session_id.trim() && input.session_id.trim() === input.session_id, "A complete Session ID is required");
    if (method === "session.respond" || method === "session.submit_private_question") {
      require_resource_value(input.type === "chat" || input.type === "work", "Explicit Session type required");
      require_interaction_answer(input.answer);
    }
    if (['session.compact', 'session.settings', 'session.set_settings', 'session.rename', 'session.remove', 'session.fork', 'session.rewrite'].includes(method)) {
      require_resource_value(input.type && input.archived === undefined && [input.expected_workspace_id, input.expected_kind]
        .every(value => typeof value === 'string' && value.trim()), 'Complete active Session address required');
    }
    if (method === 'session.rename') require_resource_value(typeof input.title === 'string', 'Session title required');
    if (method === 'session.set_settings') require_resource_value(input.settings && typeof input.settings === 'object' && !Array.isArray(input.settings), 'Session settings required');
    if (method === 'session.fork' || method === 'session.rewrite') {
      require_resource_value(typeof input.message_id === 'string' && input.message_id.trim(), 'Message anchor required');
      require_resource_value(input.title === undefined || typeof input.title === 'string', 'Invalid branch title');
    }
    if (method === 'session.rewrite') {
      require_session_message(input.message);
      require_resource_value(typeof input.message !== 'string' && typeof input.request_id === 'string' && input.request_id.trim()
        && (input.action === 'fork' || input.action === 'replace'), 'Invalid rewrite request');
    }
    if (method === "session.send" || method === "session.enqueue") require_session_message(input.message);
    if (method === "session.enqueue") {
      require_resource_value(input.type === "chat" && typeof input.message !== "string", "Chat submission required");
      require_resource_value([input.request_id, input.expected_workspace_id, input.expected_kind].every(value => typeof value === "string" && value.trim()), "Chat address and request_id required");
      require_resource_value(input.draft && typeof input.draft === "object" && !Array.isArray(input.draft), "Chat draft required");
    }
    if (method === "session.create" && input.type === "chat") require_resource_value(input.workspace === undefined && input.workspace_path === undefined, "Chat uses the Agent private Workspace");
  }
  require_resource_value(!(input.workspace !== undefined && input.workspace_path !== undefined), "workspace and workspace-path are mutually exclusive");
  if (input.limit !== undefined) require_resource_value(Number.isSafeInteger(Number(input.limit)) && Number(input.limit) >= 1 && Number(input.limit) <= 200, "limit must be an integer from 1 to 200");
  if (input.before_sequence !== undefined) require_resource_value(Number.isSafeInteger(Number(input.before_sequence)) && Number(input.before_sequence) > 0, "before-sequence must be a positive integer");
}

/** 本机结构化输入限定为用户内容，执行身份及回调由宿主决定。 */
export function require_session_message(value: unknown): asserts value is string | import('./ChatInbox.js').ChatSubmission {
  if (typeof value === 'string') return require_resource_value(value.trim(), 'message must not be empty');
  const message = value as import('./ChatInbox.js').ChatSubmission;
  require_resource_value(message && is_model_reference(message.model)
    && (message.binding_id === undefined || (typeof message.binding_id === 'string' && message.binding_id.trim())), 'Invalid message model');
  require_message_query(message.query);
}

/** 群聊和单人会话共用同一份原始交互身份约束。 */
export function require_interaction_answer(value: unknown): void {
  const answer = value as Record<string, unknown> | undefined;
  require_resource_value(answer && typeof answer === "object" && answer.response && typeof answer.response === "object"
    && [answer.interaction_id, answer.expected_turn_id, answer.expected_request].every(value => typeof value === "string" && value.trim()),
    "Interaction, original Turn, request snapshot and response required");
}

/** 编辑器投影后的消息正文不携带模型配置。 */
export function require_message_query(query: unknown): asserts query is import('@downcity/agent').GroupPromptInput['query'] {
  require_resource_value(typeof query === 'string' || (Array.isArray(query) && query.every(part => {
    if (!part || typeof part !== 'object') return false;
    switch (part.type) {
      case 'text': return typeof part.text === 'string';
      case 'context': return typeof part.context === 'string' && typeof part.tag === 'string' && part.tag.trim();
      case 'file': return typeof part.media_type === 'string' && part.media_type.trim() && typeof part.url === 'string' && part.url.trim()
        && (part.filename === undefined || typeof part.filename === 'string') && part.media_version === undefined;
      case 'data': return typeof part.data_type === 'string' && part.data_type.trim() && part.data !== undefined
        && (part.data_id === undefined || typeof part.data_id === 'string');
      default: return false;
    }
  })), 'Invalid message content');
  require_resource_value(!is_agent_session_prompt_input_empty({ query }), 'message must not be empty');
}
