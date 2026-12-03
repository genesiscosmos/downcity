/** Session 模型计量的纯 schema；离线工具和存储拥有者共用。 */
/** 正式计量表；删除响应及会话通过外键级联维护。 */
export const SESSION_MODEL_USAGE_SCHEMA_SQL = `
CREATE TABLE session_model_usage (
  session_key INTEGER NOT NULL REFERENCES sessions(session_key) ON DELETE CASCADE,
  message_id TEXT NOT NULL,
  turn_id TEXT NOT NULL CHECK (length(trim(turn_id)) > 0),
  step_id TEXT NOT NULL CHECK (length(trim(step_id)) > 0),
  request_id TEXT NOT NULL CHECK (length(trim(request_id)) > 0),
  commit_order INTEGER NOT NULL CHECK (commit_order > 0),
  response_end_sequence INTEGER NOT NULL CHECK (response_end_sequence >= 0),
  response_part_id TEXT,
  measured_at INTEGER NOT NULL CHECK (measured_at >= 0),
  model_id TEXT NOT NULL CHECK (length(trim(model_id)) > 0),
  model_name TEXT,
  context_window INTEGER CHECK (context_window > 0),
  input_tokens INTEGER NOT NULL CHECK (input_tokens >= 0),
  cached_input_tokens INTEGER CHECK (cached_input_tokens >= 0 AND cached_input_tokens <= input_tokens),
  output_tokens INTEGER CHECK (output_tokens >= 0),
  source_estimate TEXT CHECK (source_estimate IS NULL OR COALESCE(
    json_valid(source_estimate) AND json_type(source_estimate) = 'object'
    AND json_extract(source_estimate, '$.method') = 'request_token_estimate'
    AND ${["system", "tool_definitions", "conversation", "tool_calls", "tool_results", "attachments", "other", "total_tokens"]
      .map(key => `(json_type(source_estimate, '$.${key}') = 'integer' AND json_extract(source_estimate, '$.${key}') BETWEEN 0 AND 9007199254740991)`).join(" AND ")}
    AND json_extract(source_estimate, '$.total_tokens') = ${["system", "tool_definitions", "conversation", "tool_calls", "tool_results", "attachments", "other"]
      .map(key => `json_extract(source_estimate, '$.${key}')`).join(" + ")}, 0)),
  PRIMARY KEY (session_key, request_id),
  UNIQUE (session_key, commit_order),
  FOREIGN KEY (session_key, message_id) REFERENCES messages(session_key, message_id) ON DELETE CASCADE,
  FOREIGN KEY (session_key, response_part_id) REFERENCES message_parts(session_key, part_id) ON DELETE CASCADE,
  CHECK ((response_end_sequence = 0 AND response_part_id IS NULL)
    OR (response_end_sequence > 0 AND response_part_id IS NOT NULL))
) STRICT;
CREATE INDEX session_model_usage_latest ON session_model_usage(session_key, commit_order DESC);
CREATE INDEX session_model_usage_message ON session_model_usage(session_key, message_id, response_end_sequence);
CREATE TRIGGER session_model_usage_identity BEFORE INSERT ON session_model_usage
BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM messages WHERE session_key = NEW.session_key AND message_id = NEW.message_id
      AND role = 'agent' AND turn_id = NEW.turn_id
  ) THEN RAISE(ABORT, 'session_model_usage_message_conflict') END;
  SELECT CASE WHEN NEW.response_part_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM message_parts WHERE session_key = NEW.session_key AND message_id = NEW.message_id
      AND part_id = NEW.response_part_id AND sequence = NEW.response_end_sequence
  ) THEN RAISE(ABORT, 'session_model_usage_boundary_conflict') END;
  SELECT CASE WHEN NEW.commit_order > (SELECT revision FROM sessions WHERE session_key = NEW.session_key)
    THEN RAISE(ABORT, 'session_model_usage_order_conflict') END;
END;
CREATE TRIGGER session_model_usage_immutable BEFORE UPDATE ON session_model_usage
BEGIN SELECT RAISE(ABORT, 'session_model_usage_immutable'); END;
`;

