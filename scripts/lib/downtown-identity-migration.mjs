/**
 * @file Explicit PostgreSQL Federation-to-Downtown identity migration.
 * Signed plans are re-inspected under locks. Every write is one transaction with
 * a signed receipt; rollback refuses any later protected-state changes.
 * No connection creation, random identity generation or key initialization occurs here.
 */
import assert from 'node:assert/strict';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { inspect_identity_database } from './downtown-identity-inspection.mjs';

export const migration_id = '20261203_downtown_identity_v1';
const ledger_name = 'downcity_identity_migrations';
const suffixes = ['auth_keys', 'administrators', 'admin_sessions', 'user_sessions', 'user_token_revocations'];

/** Quote one catalog-provided PostgreSQL identifier, never an SQL expression. */
export function quote_identifier(value) {
  assert.ok(typeof value === 'string' && value.length > 0 && !value.includes('\0'), 'Invalid identifier');
  return '"' + value.replaceAll('"', '""') + '"';
}

/** Stable serialization authenticates all document properties regardless of insertion order. */
export function canonical_json(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical_json).join(',') + ']';
  if (value && typeof value === 'object') return '{' + Object.keys(value).filter(key => value[key] !== undefined).sort().map(key => JSON.stringify(key) + ':' + canonical_json(value[key])).join(',') + '}';
  return JSON.stringify(value);
}

/** Authenticate a plan/receipt with a separate local key which never enters the database. */
export function authenticate_document(value, fingerprint_key) {
  assert.ok(Buffer.isBuffer(fingerprint_key) && fingerprint_key.length === 32, 'A 32-byte fingerprint key is required');
  return createHmac('sha256', fingerprint_key).update(canonical_json(value)).digest('hex');
}

/** Reject artifact modifications before entering a write transaction. */
function assert_authenticated(value, fingerprint_key) {
  const { signature, ...body } = value ?? {};
  assert.match(signature ?? '', /^[a-f0-9]{64}$/, 'Unsigned migration artifact');
  assert.ok(timingSafeEqual(Buffer.from(signature, 'hex'), Buffer.from(authenticate_document(body, fingerprint_key), 'hex')), 'Migration artifact signature mismatch');
  return body;
}

/** Derive reversible symbolic operations from fixed source-only mappings. */
function build_operations(snapshot) {
  assert.equal(snapshot.blockers.length, 0, 'Inspection has blockers; review sanitized inspection output');
  assert.equal(snapshot.tables.length, suffixes.length, 'Incomplete authentication inspection');
  const operations = [];
  for (const suffix of suffixes) {
    const source = 'federation_' + suffix;
    const target = 'downtown_' + suffix;
    const table = snapshot.tables.find(entry => entry.source === source && entry.target === target);
    assert.equal(table?.state, 'source-only', 'Migration requires source-only tables; inspect conflicts or existing receipt');
    operations.push({ kind: 'table', source, target });
    const constraint_indexes = new Set();
    for (const constraint of table.source_info.constraints ?? []) {
      if (!constraint.name.startsWith('federation_')) continue;
      operations.push({ kind: 'constraint', table: target, source: constraint.name, target: constraint.name.replace(/^federation_/, 'downtown_') });
      constraint_indexes.add(constraint.name);
    }
    for (const index of table.source_info.indexes ?? []) {
      if (!index.name.startsWith('federation_') || constraint_indexes.has(index.name) || index.constraint_name) continue;
      operations.push({ kind: 'index', source: index.name, target: index.name.replace(/^federation_/, 'downtown_') });
    }
    if (table.source_info.required_unique_index) {
      const repair = table.source_info.required_unique_index;
      const column = suffix === 'administrators' ? 'admin_id' : suffix === 'admin_sessions' ? 'token_hash' : null;
      assert.ok(column && repair.name === target + '_' + column
        && canonical_json(repair.columns) === canonical_json([column])
        && table.source_info.unique_duplicate_groups === '0', 'Unreviewed unique-index repair');
      operations.push({ kind: 'create-unique-index', table: target, name: repair.name, column });
    }
  }
  for (const mapping of snapshot.env.mappings) {
    if (mapping.source === 'DOWNCITY_FEDERATION_ID') assert.equal(mapping.state, 'source-only', 'Existing Federation identity required without target conflict');
    if (mapping.state === 'missing') continue;
    assert.equal(mapping.state, 'source-only', 'Environment migration requires unambiguous source keys');
    operations.push({ kind: 'env', table: snapshot.env.table, source: mapping.source, target: mapping.target });
  }
  return operations;
}

/** Generate a plan inside a consistent read-only snapshot. */
export async function plan_identity_migration(sql, { schema = 'public', fingerprint_key, reviewed_event_triggers = [] }) {
  return sql.begin('isolation level repeatable read read only', async transaction => {
    await transaction.unsafe("SET LOCAL statement_timeout = '30s'");
    const before = await inspect_identity_database(transaction, { schema, fingerprint_key, reviewed_event_triggers });
    const body = { format: 1, migration_id, created_at: new Date().toISOString(), schema, reviewed_event_triggers, before, operations: build_operations(before) };
    return { ...body, signature: authenticate_document(body, fingerprint_key) };
  });
}

/** Validate version, signature, snapshot and regenerated fixed operations. */
function validate_plan(plan, fingerprint_key) {
  const body = assert_authenticated(plan, fingerprint_key);
  assert.equal(body.format, 1, 'Unsupported plan format');
  assert.equal(body.migration_id, migration_id, 'Unexpected migration identity');
  assert.equal(body.schema, body.before.schema, 'Plan schema mismatch');
  assert.equal(canonical_json(build_operations(body.before)), canonical_json(body.operations), 'Plan operation mismatch');
}

/** Require operational consent for the exact pre-migration fingerprint. */
function assert_write_consent(plan, options, action) {
  assert.equal(options.confirm, action + ':' + plan.before.fingerprint, 'Explicit fingerprint confirmation required');
  assert.equal(options.maintenance_confirmed, true, 'Stop Worker writes, queues and scheduled tasks first');
  assert.ok(typeof options.backup_reference === 'string' && options.backup_reference.trim().length >= 4, 'Verified recoverable backup reference required');
  assert.ok(options.backup_reference.length <= 256 && !options.backup_reference.includes('://'), 'Use a non-secret backup reference, not a connection URL');
}

/** Bound waits and serialize migrations; table locks prevent protected row changes. */
async function lock_migration(transaction, plan) {
  await transaction.unsafe("SET LOCAL lock_timeout = '5s'");
  await transaction.unsafe("SET LOCAL statement_timeout = '30s'");
  await transaction.unsafe('SELECT pg_advisory_xact_lock(734210, 20261203)');
  const names = [ledger_name, plan.before.env.table, ...suffixes.flatMap(suffix => ['federation_' + suffix, 'downtown_' + suffix])];
  for (const name of names.sort()) {
    const rows = await transaction.unsafe('SELECT c.oid FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=$1 AND c.relname=$2', [plan.schema, name]);
    if (rows.length) await transaction.unsafe(`LOCK TABLE ${quote_identifier(plan.schema)}.${quote_identifier(name)} IN ACCESS EXCLUSIVE MODE`);
  }
}

/** Read and authenticate a receipt bound to this exact plan. */
async function read_receipt(transaction, plan, fingerprint_key) {
  const exists = await transaction.unsafe(`SELECT c.oid, c.relkind, c.relrowsecurity, c.relforcerowsecurity,
    EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid=c.oid) AS has_triggers,
    EXISTS (SELECT 1 FROM pg_rewrite r WHERE r.ev_class=c.oid) AS has_rules,
    EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid=c.oid) AS has_policies,
    row_security_active(c.oid) AS row_filtering_active,
    (SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname=current_user) AS explicit_bypass
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=$1 AND c.relname=$2`, [plan.schema, ledger_name]);
  if (!exists.length) return null;
  const ledger = exists[0];
  assert.ok(ledger.relkind === 'r' && !ledger.relforcerowsecurity && !ledger.row_filtering_active
    && (!ledger.relrowsecurity || ledger.explicit_bypass)
    && !ledger.has_triggers && !ledger.has_rules && !ledger.has_policies, 'Existing migration ledger requires review');
  const columns = await transaction.unsafe(`SELECT a.attname AS name, format_type(a.atttypid,a.atttypmod) AS type,
    a.attnotnull AS not_null, a.atthasdef AS has_default FROM pg_attribute a
    WHERE a.attrelid=$1::oid AND a.attnum>0 AND NOT a.attisdropped ORDER BY a.attnum`, [ledger.oid]);
  assert.equal(canonical_json(columns), canonical_json([
    { name: 'migration_id', type: 'text', not_null: true, has_default: false },
    { name: 'receipt', type: 'jsonb', not_null: true, has_default: false },
  ]), 'Existing migration ledger has an unexpected schema');
  const unknown = await transaction.unsafe(`SELECT count(*)::text AS count FROM ${quote_identifier(plan.schema)}.${quote_identifier(ledger_name)} WHERE migration_id<>$1`, [migration_id]);
  assert.equal(unknown[0].count, '0', 'Existing migration ledger has unrelated entries');
  const rows = await transaction.unsafe(`SELECT receipt FROM ${quote_identifier(plan.schema)}.${quote_identifier(ledger_name)} WHERE migration_id=$1`, [migration_id]);
  assert.ok(rows.length <= 1, 'Migration receipt is not unique');
  if (!rows.length) return null;
  const receipt = typeof rows[0].receipt === 'string' ? JSON.parse(rows[0].receipt) : rows[0].receipt;
  assert_authenticated(receipt, fingerprint_key);
  assert.equal(receipt.plan_signature, plan.signature, 'Receipt belongs to another plan');
  return receipt;
}

/** Execute only known identifier renames and parameterized key changes, never artifact SQL. */
async function execute_operations(transaction, plan, reverse = false) {
  const relation = name => quote_identifier(plan.schema) + '.' + quote_identifier(name);
  for (const operation of reverse ? [...plan.operations].reverse() : plan.operations) {
    const source = reverse ? operation.target : operation.source;
    const target = reverse ? operation.source : operation.target;
    if (operation.kind === 'table') await transaction.unsafe(`ALTER TABLE ${relation(source)} RENAME TO ${quote_identifier(target)}`);
    else if (operation.kind === 'constraint') await transaction.unsafe(`ALTER TABLE ${relation(operation.table)} RENAME CONSTRAINT ${quote_identifier(source)} TO ${quote_identifier(target)}`);
    else if (operation.kind === 'index') await transaction.unsafe(`ALTER INDEX ${relation(source)} RENAME TO ${quote_identifier(target)}`);
    else if (operation.kind === 'create-unique-index') {
      if (reverse) await transaction.unsafe(`DROP INDEX ${relation(operation.name)}`);
      else await transaction.unsafe(`CREATE UNIQUE INDEX ${quote_identifier(operation.name)} ON ${relation(operation.table)} (${quote_identifier(operation.column)})`);
    }
    else if (operation.kind === 'env') {
      const rows = await transaction.unsafe(`UPDATE ${relation(operation.table)} SET key=$1 WHERE key=$2 RETURNING key`, [target, source]);
      assert.equal(rows.length, 1, 'Environment source changed; rolling back');
    } else assert.fail('Unsupported operation');
  }
}

/** Require exact protected-row digests and preserved column definitions after rename. */
function assert_preserved(before, after) {
  assert.equal(after.blockers.length, 0, 'Post-migration inspection has blockers');
  assert.equal(canonical_json(before.database_identity), canonical_json(after.database_identity), 'Database identity changed');
  const assert_security_preserved = (source, target) => {
    for (const key of ['oid', 'owner', 'rls', 'force_rls', 'row_security_active', 'can_select', 'grants', 'column_grants', 'policies']) {
      assert.equal(canonical_json(source[key]), canonical_json(target[key]), 'Security metadata preservation failed: ' + key);
    }
  };
  assert_security_preserved(before.env.table_info, after.env.table_info);
  for (const entry of before.tables) {
    const migrated = after.tables.find(item => item.source === entry.source);
    assert.equal(migrated?.state, 'target-only', 'Unexpected post-migration table state');
    assert_security_preserved(entry.source_info, migrated.target_info);
    assert.equal(migrated.target_info.data_digest, entry.source_info.data_digest, 'Authentication data preservation failed');
    assert.equal(String(migrated.target_info.row_count), String(entry.source_info.row_count), 'Authentication row count changed');
    assert.equal(canonical_json(migrated.target_info.columns), canonical_json(entry.source_info.columns), 'Authentication columns changed');
  }
  assert.ok(before.env.normalized_data_digest && after.env.normalized_data_digest, 'Complete environment preservation digest required');
  assert.equal(after.env.normalized_data_digest, before.env.normalized_data_digest, 'Environment rows changed beyond approved key renames');
  for (const mapping of before.env.mappings) {
    const migrated = after.env.mappings.find(item => item.source === mapping.source);
    assert.equal(migrated?.state, mapping.state === 'missing' ? 'missing' : 'target-only', 'Unexpected post-migration environment state');
    if (mapping.state !== 'missing') assert.equal(migrated.target_digest, mapping.source_digest, 'Environment value preservation failed');
  }
}

/** Atomically migrate the reviewed, unchanged pre-state and store a signed receipt. */
export async function apply_identity_migration(sql, plan, options) {
  validate_plan(plan, options.fingerprint_key);
  assert_write_consent(plan, options, 'apply');
  return sql.begin(async transaction => {
    await lock_migration(transaction, plan);
    const receipt = await read_receipt(transaction, plan, options.fingerprint_key);
    const current = await inspect_identity_database(transaction, { schema: plan.schema, fingerprint_key: options.fingerprint_key, reviewed_event_triggers: plan.reviewed_event_triggers });
    if (receipt) {
      assert.equal(receipt.status, 'applied', 'Rolled-back migration requires a fresh review');
      assert.equal(current.fingerprint, receipt.after.fingerprint, 'Applied database changed; inspect before retry');
      return { status: 'already-applied', fingerprint: current.fingerprint };
    }
    assert.equal(current.fingerprint, plan.before.fingerprint, 'Database changed after planning; create a fresh reviewed plan');
    await execute_operations(transaction, plan);
    const after = await inspect_identity_database(transaction, { schema: plan.schema, fingerprint_key: options.fingerprint_key, reviewed_event_triggers: plan.reviewed_event_triggers });
    assert_preserved(plan.before, after);
    const body = { migration_id, status: 'applied', plan_signature: plan.signature, completed_at: new Date().toISOString(), backup_reference: options.backup_reference, after };
    const next_receipt = { ...body, signature: authenticate_document(body, options.fingerprint_key) };
    await transaction.unsafe(`CREATE TABLE IF NOT EXISTS ${quote_identifier(plan.schema)}.${quote_identifier(ledger_name)} (migration_id TEXT PRIMARY KEY, receipt JSONB NOT NULL)`);
    await transaction.unsafe(`INSERT INTO ${quote_identifier(plan.schema)}.${quote_identifier(ledger_name)} (migration_id, receipt) VALUES ($1,$2::text::jsonb)`, [migration_id, JSON.stringify(next_receipt)]);
    return { status: 'applied', fingerprint: after.fingerprint };
  });
}

/** Verify the signed post-state under a consistent read-only transaction. */
export async function verify_identity_migration(sql, plan, { fingerprint_key }) {
  validate_plan(plan, fingerprint_key);
  return sql.begin('isolation level repeatable read read only', async transaction => {
    await transaction.unsafe("SET LOCAL statement_timeout = '30s'");
    const receipt = await read_receipt(transaction, plan, fingerprint_key);
    assert.ok(receipt && receipt.status === 'applied', 'No applied migration receipt');
    const current = await inspect_identity_database(transaction, { schema: plan.schema, fingerprint_key, reviewed_event_triggers: plan.reviewed_event_triggers });
    assert.equal(current.fingerprint, receipt.after.fingerprint, 'Post-migration state changed; inspect before acceptance');
    assert_preserved(plan.before, current);
    return { status: 'verified', fingerprint: current.fingerprint };
  });
}

/** Revert only an unchanged migrated state, never overwrite later authentication writes. */
export async function rollback_identity_migration(sql, plan, options) {
  validate_plan(plan, options.fingerprint_key);
  assert_write_consent(plan, options, 'rollback');
  return sql.begin(async transaction => {
    await lock_migration(transaction, plan);
    const receipt = await read_receipt(transaction, plan, options.fingerprint_key);
    assert.ok(receipt && receipt.status === 'applied', 'No applied migration receipt');
    const current = await inspect_identity_database(transaction, { schema: plan.schema, fingerprint_key: options.fingerprint_key, reviewed_event_triggers: plan.reviewed_event_triggers });
    assert.equal(current.fingerprint, receipt.after.fingerprint, 'Database changed after migration; automatic rollback refused');
    await execute_operations(transaction, plan, true);
    const restored = await inspect_identity_database(transaction, { schema: plan.schema, fingerprint_key: options.fingerprint_key, reviewed_event_triggers: plan.reviewed_event_triggers });
    assert.equal(restored.fingerprint, plan.before.fingerprint, 'Rollback preservation verification failed');
    const { signature: ignored_signature, ...previous } = receipt;
    const body = { ...previous, status: 'rolled-back', rolled_back_at: new Date().toISOString() };
    await transaction.unsafe(`UPDATE ${quote_identifier(plan.schema)}.${quote_identifier(ledger_name)} SET receipt=$1::text::jsonb WHERE migration_id=$2`, [JSON.stringify({ ...body, signature: authenticate_document(body, options.fingerprint_key) }), migration_id]);
    return { status: 'rolled-back', fingerprint: restored.fingerprint };
  });
}
