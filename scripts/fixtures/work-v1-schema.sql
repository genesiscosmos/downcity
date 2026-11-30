-- 冻结的 Workspace Work v1；仅供显式离线转换验证。

CREATE TABLE work_storage (
  singleton INTEGER PRIMARY KEY CHECK(singleton = 1),
  workspace_id TEXT NOT NULL,
  format_version INTEGER NOT NULL CHECK(format_version = 1),
  created_at INTEGER NOT NULL
) STRICT;
CREATE TABLE works (
  work_id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  title TEXT NOT NULL,
  main_branch_id TEXT NOT NULL,
  focus_branch_id TEXT NOT NULL,
  created_at INTEGER NOT NULL
) STRICT;
CREATE TABLE branches (
  branch_id TEXT PRIMARY KEY,
  work_id TEXT NOT NULL REFERENCES works(work_id),
  agent_id TEXT NOT NULL,
  generation INTEGER NOT NULL CHECK(generation > 0),
  state TEXT NOT NULL CHECK(state IN ('preparing','active','paused','draining','closed')),
  scope TEXT NOT NULL,
  grant_json TEXT NOT NULL CHECK(json_valid(grant_json)),
  head TEXT,
  context_revision INTEGER NOT NULL DEFAULT 0 CHECK(context_revision >= 0),
  checkpoint_id TEXT,
  return_to TEXT,
  metadata TEXT NOT NULL CHECK(json_valid(metadata)),
  instruction TEXT,
  execution_profile TEXT CHECK(execution_profile IS NULL OR json_valid(execution_profile)),
  UNIQUE(work_id, branch_id, generation)
) STRICT;
CREATE INDEX branches_work ON branches(work_id, agent_id, state);
CREATE TABLE messages (
  message_id TEXT PRIMARY KEY,
  work_id TEXT NOT NULL REFERENCES works(work_id),
  branch_id TEXT NOT NULL REFERENCES branches(branch_id),
  agent_id TEXT,
  revision INTEGER NOT NULL CHECK(revision > 0),
  sealed INTEGER NOT NULL CHECK(sealed IN (0,1)),
  body TEXT NOT NULL CHECK(json_valid(body)),
  created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX messages_work ON messages(work_id, created_at);
CREATE TABLE branch_messages (
  branch_id TEXT NOT NULL REFERENCES branches(branch_id),
  message_id TEXT NOT NULL REFERENCES messages(message_id),
  position INTEGER NOT NULL CHECK(position > 0),
  turn_id TEXT,
  inherited INTEGER NOT NULL DEFAULT 0 CHECK(inherited IN (0,1)),
  PRIMARY KEY(branch_id,message_id),
  UNIQUE(branch_id,position)
) STRICT;
CREATE TABLE receptions (
  work_id TEXT NOT NULL REFERENCES works(work_id),
  message_id TEXT NOT NULL REFERENCES messages(message_id),
  branch_id TEXT NOT NULL,
  generation INTEGER NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('pending','accepted','consumed','unknown')),
  turn_id TEXT,
  request_id TEXT NOT NULL,
  UNIQUE(branch_id,request_id),
  PRIMARY KEY(message_id,branch_id,generation),
  FOREIGN KEY(work_id,branch_id,generation) REFERENCES branches(work_id,branch_id,generation)
) STRICT;
CREATE TABLE history_nodes (
  node_id TEXT PRIMARY KEY,
  work_id TEXT NOT NULL REFERENCES works(work_id),
  branch_id TEXT NOT NULL REFERENCES branches(branch_id),
  previous_head TEXT,
  message_id TEXT NOT NULL REFERENCES messages(message_id),
  context_revision INTEGER NOT NULL,
  UNIQUE(branch_id,context_revision)
) STRICT;
CREATE TABLE runtime_receptions (
  branch_id TEXT NOT NULL REFERENCES branches(branch_id),
  generation INTEGER NOT NULL,
  input_id TEXT NOT NULL,
  turn_id TEXT NOT NULL,
  PRIMARY KEY(branch_id,generation,input_id)
) STRICT;
CREATE TABLE checkpoints (
  checkpoint_id TEXT PRIMARY KEY,
  work_id TEXT NOT NULL REFERENCES works(work_id),
  branch_id TEXT NOT NULL REFERENCES branches(branch_id),
  body TEXT NOT NULL CHECK(json_valid(body)),
  digest TEXT NOT NULL
) STRICT;
CREATE TABLE offers (
  offer_id TEXT PRIMARY KEY,
  work_id TEXT NOT NULL REFERENCES works(work_id),
  source_branch_id TEXT NOT NULL REFERENCES branches(branch_id),
  target_branch_id TEXT NOT NULL REFERENCES branches(branch_id),
  body TEXT NOT NULL CHECK(json_valid(body)),
  digest TEXT NOT NULL
) STRICT;
CREATE TABLE merge_commits (
  commit_id TEXT PRIMARY KEY,
  work_id TEXT NOT NULL REFERENCES works(work_id),
  target_branch_id TEXT NOT NULL REFERENCES branches(branch_id),
  body TEXT NOT NULL CHECK(json_valid(body))
) STRICT;
CREATE TABLE adoptions (
  target_branch_id TEXT NOT NULL REFERENCES branches(branch_id),
  source_branch_id TEXT NOT NULL REFERENCES branches(branch_id),
  item_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  digest TEXT NOT NULL,
  offer_id TEXT NOT NULL REFERENCES offers(offer_id),
  commit_id TEXT NOT NULL REFERENCES merge_commits(commit_id),
  PRIMARY KEY(target_branch_id,source_branch_id,item_id,version)
) STRICT;
CREATE TABLE pending_context (
  branch_id TEXT NOT NULL REFERENCES branches(branch_id),
  generation INTEGER NOT NULL,
  commit_id TEXT NOT NULL REFERENCES merge_commits(commit_id),
  sequence INTEGER NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('pending','consumed','unknown')),
  input_id TEXT NOT NULL UNIQUE,
  turn_id TEXT,
  PRIMARY KEY(branch_id,commit_id)
) STRICT;
CREATE TABLE places (
  place_id TEXT PRIMARY KEY,
  work_id TEXT NOT NULL REFERENCES works(work_id),
  title TEXT NOT NULL,
  owner_branch_id TEXT REFERENCES branches(branch_id),
  current_version_id TEXT,
  revision INTEGER NOT NULL DEFAULT 0,
  withdrawn INTEGER NOT NULL DEFAULT 0 CHECK(withdrawn IN (0,1))
) STRICT;
CREATE TABLE observations (
  work_id TEXT NOT NULL REFERENCES works(work_id),
  branch_id TEXT NOT NULL REFERENCES branches(branch_id),
  generation INTEGER NOT NULL,
  version_id TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('seen','used','reviewed')),
  note TEXT NOT NULL,
  PRIMARY KEY(branch_id,generation,version_id)
) STRICT;
CREATE TABLE material_versions (
  version_id TEXT PRIMARY KEY,
  work_id TEXT NOT NULL REFERENCES works(work_id),
  branch_id TEXT NOT NULL REFERENCES branches(branch_id),
  place_id TEXT NOT NULL,
  version INTEGER NOT NULL CHECK(version > 0),
  text TEXT NOT NULL,
  digest TEXT NOT NULL,
  UNIQUE(work_id,place_id,version)
) STRICT;
CREATE TABLE composer_checkpoints (
  branch_id TEXT NOT NULL REFERENCES branches(branch_id),
  namespace TEXT NOT NULL,
  checkpoint_id TEXT NOT NULL,
  body TEXT NOT NULL CHECK(json_valid(body)),
  PRIMARY KEY(branch_id,namespace,checkpoint_id)
) STRICT;
CREATE TABLE events (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id TEXT NOT NULL REFERENCES works(work_id),
  branch_id TEXT,
  kind TEXT NOT NULL,
  reference_id TEXT NOT NULL,
  created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX events_work ON events(work_id,sequence);
CREATE TABLE operations (
  operation_key TEXT PRIMARY KEY,
  digest TEXT NOT NULL,
  result TEXT NOT NULL CHECK(json_valid(result))
) STRICT;
CREATE TABLE step_consumptions (
  branch_id TEXT NOT NULL REFERENCES branches(branch_id),
  turn_id TEXT NOT NULL,
  step_id TEXT NOT NULL,
  input_references TEXT NOT NULL CHECK(json_valid(input_references)),
  PRIMARY KEY(branch_id,turn_id,step_id)
) STRICT;
CREATE TABLE completion_notifications (
  branch_id TEXT NOT NULL REFERENCES branches(branch_id),
  record_key TEXT NOT NULL,
  body TEXT NOT NULL CHECK(json_valid(body)),
  PRIMARY KEY(branch_id,record_key)
) STRICT;
CREATE TABLE turn_completions (
  branch_id TEXT NOT NULL REFERENCES branches(branch_id),
  turn_id TEXT NOT NULL,
  initial_event TEXT NOT NULL CHECK(json_valid(initial_event)),
  current_event TEXT NOT NULL CHECK(json_valid(current_event)),
  PRIMARY KEY(branch_id,turn_id)
) STRICT;
CREATE TABLE writer_leases (
  branch_id TEXT PRIMARY KEY REFERENCES branches(branch_id),
  generation INTEGER NOT NULL,
  token TEXT NOT NULL UNIQUE,
  state TEXT NOT NULL CHECK(state IN ('held','unknown'))
) STRICT;
