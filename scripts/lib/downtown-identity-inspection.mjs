/**
 * Read-only PostgreSQL inventory for the fixed Federation → Downtown identity migration.
 *
 * The caller owns connection creation, isolation and disposal. Use a REPEATABLE READ,
 * READ ONLY transaction for a coherent snapshot, and inspect again inside apply's locked
 * transaction. This module never creates a connection, reads files, changes settings,
 * starts transactions or mutates database data/catalogs.
 *
 * Only catalog identifiers, structural metadata, counts, booleans and domain-separated
 * HMAC-SHA256 commitments leave this module. SQL expressions and raw identity rows stay
 * private. Supply the same external fingerprint key (at least 32 random bytes) across
 * inspect, plan, apply and verify. No ordinary hash of credentials is emitted.
 *
 * PostgreSQL row JSON stays text to preserve bigint precision. Per-row HMACs are sorted
 * and committed as a multiset, including duplicates. Table data commitments omit names
 * to survive rename; the overall fingerprint includes names/OIDs. Reads are capped at
 * 100,000 rows/32 MiB per table, checked before fetching row JSON and again afterwards.
 * A consistent caller transaction is required to make that preflight authoritative.
 *
 * Snapshot contract:
 * - schema: validated, case-sensitive schema identifier.
 * - database_identity: database name, schema OID, current role and its explicit
 *   rolsuper/rolbypassrls flags, no connection URL.
 * - tables: five source/target/state/source_info/target_info mappings.
 * - table_info: catalog/dependency inventories, row_count (decimal string), data_digest
 *   (alias data_hmac) and safe invariants. Null digest means complete data was not read.
 *   Missing fixed admin unique declarations report unique_duplicate_groups (decimal
 *   string); only zero groups and a free target index name yield required_unique_index
 *   { name: fixed target index identifier, columns: fixed declared unique columns }.
 *   This inventory never creates the index; the reviewed migration must do so.
 * - env: table='env', table_info, columns, keys, mappings and safe comparisons. All env
 *   rows are internally HMACed under the same bounds; secret values are never exposed.
 *   normalized_data_digest normalizes only the two mapped key names, preserving every
 *   other original field/value to support strict before/after preservation checks.
 * - blockers: { code, object, reason }; any entry forbids automatic migration.
 * - fingerprint: HMAC of the stable snapshot excluding the fingerprint field itself.
 *
 * Database errors propagate; callers must sanitize them before displaying/logging.
 * RLS is supported only without FORCE or policies, with inactive row_security_active
 * and an explicit current-role SUPERUSER/BYPASSRLS flag; owner-only bypass is rejected.
 * These effective-security facts and existing ACL catalogs enter the fingerprint.
 * Unsupported catalog features fail closed rather than returning apparent success.
 */
import { createHmac as create_hmac, createHash as create_hash } from 'node:crypto';

/** These specs mirror the current Downtown pgTable declarations; PK order is exact. */
const table_specs = [
  { suffix: 'auth_keys', primary_key: 'key_id', columns: ['key_id', 'algorithm', 'public_jwk', 'private_jwk', 'status', 'created_at', 'retired_at'] },
  { suffix: 'administrators', primary_key: 'owner_slot', unique_column: 'admin_id', columns: ['owner_slot', 'admin_id', 'password_hash', 'status', 'failed_attempts', 'locked_until', 'provision_id', 'created_at', 'updated_at'] },
  { suffix: 'admin_sessions', primary_key: 'session_id', unique_column: 'token_hash', columns: ['session_id', 'admin_id', 'token_hash', 'status', 'created_at', 'expires_at', 'last_seen_at', 'revoked_at'] },
  { suffix: 'user_sessions', primary_key: 'session_id', bigint_columns: ['expires_at', 'revoked'], columns: ['session_id', 'user_id', 'token_hash', 'previous_hash', 'refresh_id_hash', 'expires_at', 'revoked'] },
  { suffix: 'user_token_revocations', primary_key: 'token_id', bigint_columns: ['expires_at'], columns: ['token_id', 'expires_at'] },
];
const env_spec = { primary_key: 'key', columns: ['key', 'value', 'created_at', 'updated_at'] };
const env_keys = [
  'DOWNCITY_FEDERATION_ID', 'DOWNCITY_DOWNTOWN_ID',
  'DOWNCITY_FEDERATION_BASE_URL', 'DOWNCITY_DOWNTOWN_BASE_URL',
  'DOWNCITY_DATABASE_PREPARATION_VERSION', 'BETTER_AUTH_SECRET',
];
const row_limit = 100_000;
const byte_limit = 32 * 1024 * 1024;

/** Quote identifiers separately from SQL parameters; schema input is also validated. */
function quote_identifier(value) {
  return `"${value.replaceAll('"', '""')}"`;
}

/** Stable recursive metadata serialization without converting credential-bearing JSON. */
function stable_json(value) {
  if (Array.isArray(value)) return `[${value.map(stable_json).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stable_json(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/** Select the public state vocabulary for either a table or a fixed env-key mapping. */
function mapping_state(source_present, target_present) {
  return source_present ? (target_present ? 'both' : 'source-only') : (target_present ? 'target-only' : 'missing');
}

/** Inspect a caller-supplied postgres-js compatible unsafe(query, params) reader. */
export async function inspect_identity_database(sql, { schema = 'public', fingerprint_key, reviewed_event_triggers = [] } = {}) {
  if (!sql || typeof sql.unsafe !== 'function') throw new Error('A PostgreSQL unsafe(query, params) reader is required');
  if (typeof schema !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(schema)) {
    throw new Error('Schema must be a PostgreSQL identifier of at most 63 ASCII bytes');
  }
  if (!(typeof fingerprint_key === 'string' || fingerprint_key instanceof Uint8Array)
    || Buffer.byteLength(fingerprint_key) < 32) throw new Error('A fingerprint key of at least 32 bytes is required');
  const digest = (domain, value) => create_hmac('sha256', fingerprint_key).update(`${domain}\0`).update(value).digest('hex');
  const query = async (text, params = []) => Array.from(await sql.unsafe(text, params));
  const blockers = [];
  const block = (code, object, reason) => blockers.push({ code, object, reason });
  const [identity] = await query(`SELECT current_database() AS database, current_user AS role,
    r.rolsuper, r.rolbypassrls,
    (SELECT oid::text FROM pg_catalog.pg_namespace WHERE nspname = $1) AS schema_oid
    FROM pg_catalog.pg_roles r WHERE r.rolname = current_user`, [schema]);
  const snapshot = { schema, database_identity: identity, tables: [], env: null, blockers };
  if (!identity.schema_oid) block('schema_missing', schema, 'Requested schema does not exist');
  // Database-wide DDL hooks can mutate unrelated business rows during ALTER TABLE.
  // A table-trigger inventory alone cannot establish a code-free rename operation.
  const event_rows = await query(`SELECT e.oid::text AS oid, e.evtname AS name,
    e.evtevent AS event, e.evtenabled AS enabled, e.evtfoid::text AS function_oid,
    e.evttags::text AS tags, pg_catalog.pg_get_userbyid(e.evtowner) AS owner,
    n.nspname AS function_schema, p.proname AS function_name,
    pg_catalog.pg_get_functiondef(p.oid) AS definition
    FROM pg_catalog.pg_event_trigger e JOIN pg_catalog.pg_proc p ON p.oid=e.evtfoid
    JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace ORDER BY e.evtname`);
  snapshot.event_triggers = event_rows.map(({ definition, ...trigger }) => ({ ...trigger,
    definition_sha256: create_hash('sha256').update(definition).digest('hex') }));
  if (!Array.isArray(reviewed_event_triggers)) throw new Error('Reviewed DDL hook inventory must be an array');
  for (const trigger of snapshot.event_triggers.filter(trigger => trigger.enabled !== 'D')) {
    const expected = reviewed_event_triggers.find(entry => entry.name === trigger.name);
    const fields = ['event', 'enabled', 'tags', 'owner', 'function_schema', 'function_name', 'definition_sha256'];
    if (!expected || fields.some(field => stable_json(expected[field]) !== stable_json(trigger[field]))) {
      block('ddl_event_trigger', trigger.name, 'Enabled DDL hook is absent from the separately reviewed exact-definition inventory');
    }
  }
  if (reviewed_event_triggers.some(expected => !snapshot.event_triggers.some(trigger => trigger.name === expected.name))) {
    block('ddl_event_trigger_review_changed', schema, 'A reviewed DDL hook is missing; review the changed database inventory');
  }

  /** Inventory structural facts without returning executable SQL or raw defaults. */
  async function inspect_table(name, spec, identity_data = true) {
    const qualified = `${quote_identifier(schema)}.${quote_identifier(name)}`;
    const [relation] = await query(`SELECT c.oid::text AS oid, c.relname AS name, c.relkind AS kind,
      pg_catalog.pg_get_userbyid(c.relowner) AS owner, c.relrowsecurity AS rls,
      c.relforcerowsecurity AS force_rls, pg_catalog.row_security_active(c.oid) AS row_security_active,
      c.relispartition AS is_partition,
      c.relreplident AS replica_identity, c.relpersistence AS persistence,
      c.reloptions AS options, c.reltablespace::text AS tablespace_oid,
      pg_catalog.has_table_privilege(c.oid, 'SELECT') AS can_select
      FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = $1 AND c.relname = $2`, [schema, name]);
    if (!relation) return null;
    const info = { ...relation, columns: [], indexes: [], constraints: [], grants: [],
      column_grants: [], policies: [], triggers: [], inheritance: [], view_dependencies: [],
      foreign_keys: [], extension_dependencies: [], publications: [], rules: [],
      row_count: null, data_bytes: null, data_hmac: null, data_digest: null, invariants: null };
    if (info.kind !== 'r') block('unsupported_relation', name, 'Only ordinary non-partitioned tables are supported');
    if (info.persistence !== 'p') block('nonpersistent_table', name, 'Identity tables must be permanent');
    if (!info.can_select) block('select_denied', name, 'Current role cannot read the complete table');
    // Owner-only bypass is insufficient: a reviewed RLS read needs an explicit
    // current-role capability and PostgreSQL's own effective-security check.
    const row_security_safe = info.force_rls === false && info.row_security_active === false
      && (info.rls === false || identity.rolsuper === true || identity.rolbypassrls === true);
    if (!row_security_safe) block('row_security', name,
      'RLS requires no FORCE, inactive effective row security and explicit current-role SUPERUSER or BYPASSRLS');
    if (info.is_partition) block('partition', name, 'Partitioned relations are not supported');
    info.options_hmac = info.options ? digest('relation-options', stable_json(info.options)) : null;
    if (info.options?.length) block('relation_options', name, 'Custom relation options need review');
    delete info.options;
    const columns = await query(`SELECT a.attnum AS ordinal, a.attname AS name,
      pg_catalog.format_type(a.atttypid, a.atttypmod) AS type, a.atttypid::text AS type_oid,
      a.attnotnull AS not_null, a.attidentity AS identity, a.attgenerated AS generated,
      a.attcollation::text AS collation_oid, a.attcollation = t.typcollation AS default_collation,
      a.atthasdef AS has_default, pg_catalog.pg_get_expr(d.adbin, d.adrelid) AS default_expression,
      a.attacl IS NOT NULL AS has_column_acl
      FROM pg_catalog.pg_attribute a JOIN pg_catalog.pg_type t ON t.oid = a.atttypid
      LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
      WHERE a.attrelid = $1::oid AND a.attnum > 0 AND NOT a.attisdropped ORDER BY a.attnum`, [info.oid]);
    info.columns = columns.map(({ default_expression, ...column }) => ({ ...column,
      default_hmac: default_expression === null ? null : digest('column-default', default_expression) }));
    let columns_match = columns.length === spec.columns.length;
    for (const column of columns) {
      const expected_type = spec.bigint_columns?.includes(column.name) ? 'bigint' : 'text';
      if (!spec.columns.includes(column.name) || column.type !== expected_type || !column.not_null
        || !column.default_collation || column.has_default || column.identity || column.generated) columns_match = false;
    }
    if (!columns_match) block('column_mismatch', name, 'Columns, types, nullability, collation or default/generated attributes differ from the current pgTable declaration');
    const indexes = await query(`SELECT i.indexrelid::text AS oid, ic.relname AS name,
      (SELECT conname FROM pg_catalog.pg_constraint WHERE conindid = i.indexrelid
        AND conrelid = i.indrelid AND contype IN ('p', 'u', 'x') LIMIT 1) AS constraint_name,
      i.indisunique AS is_unique, i.indisprimary AS is_primary, i.indisvalid AS is_valid,
      i.indisready AS is_ready, i.indislive AS is_live, i.indisexclusion AS is_exclusion,
      am.amname AS method, i.indnkeyatts AS key_count, i.indnatts AS attribute_count,
      i.indkey::text AS attribute_numbers, i.indclass::text AS operator_classes,
      i.indcollation::text AS collations, i.indoption::text AS options,
      pg_catalog.pg_get_expr(i.indpred, i.indrelid) AS predicate,
      pg_catalog.pg_get_expr(i.indexprs, i.indrelid) AS expressions,
      -- JSONB avoids array-type discovery when the caller disables fetch_types.
      pg_catalog.to_jsonb(ARRAY(SELECT a.attname FROM unnest(i.indkey) WITH ORDINALITY k(num, pos)
        LEFT JOIN pg_catalog.pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.num
        ORDER BY k.pos)) AS columns
      FROM pg_catalog.pg_index i JOIN pg_catalog.pg_class ic ON ic.oid = i.indexrelid
      JOIN pg_catalog.pg_am am ON am.oid = ic.relam WHERE i.indrelid = $1::oid
      ORDER BY ic.relname`, [info.oid]);
    info.indexes = indexes.map(({ predicate, expressions, ...index }) => ({ ...index,
      predicate_hmac: predicate === null ? null : digest('index-predicate', predicate),
      expressions_hmac: expressions === null ? null : digest('index-expressions', expressions),
      active_key_predicate: predicate !== null && /^\(?status = 'active'::text\)?$/.test(predicate) }));
    for (const index of info.indexes) {
      if (!index.is_valid || !index.is_ready || !index.is_live || index.is_exclusion
        || index.expressions_hmac || index.method !== 'btree'
        || (index.predicate_hmac && !(spec.suffix === 'auth_keys' && index.active_key_predicate
          && index.is_unique && stable_json(index.columns) === '["status"]'))) {
        block('complex_index', `${name}.${index.name}`, 'Invalid, expression, exclusion, non-btree or unsupported partial index requires review');
      }
    }
    info.constraints = await query(`SELECT con.oid::text AS oid, con.conname AS name,
      con.contype AS type, con.conindid::text AS index_oid, con.convalidated AS validated,
      con.condeferrable AS deferrable, con.condeferred AS initially_deferred,
      con.confrelid::text AS referenced_table_oid,
      pg_catalog.to_jsonb(ARRAY(SELECT a.attname FROM unnest(con.conkey) WITH ORDINALITY k(num, pos)
        JOIN pg_catalog.pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = k.num
        ORDER BY k.pos)) AS columns
      FROM pg_catalog.pg_constraint con WHERE con.conrelid = $1::oid ORDER BY con.conname`, [info.oid]);
    const primary_keys = info.constraints.filter((constraint) => constraint.type === 'p');
    if (primary_keys.length !== 1 || stable_json(primary_keys[0].columns) !== stable_json([spec.primary_key])) {
      block('primary_key_mismatch', name, 'Exactly the declared primary key is required');
      columns_match = false;
    }
    for (const constraint of info.constraints) {
      // PostgreSQL 18 records NOT NULL in pg_constraint; older releases use attnotnull.
      if (!['p', 'u', 'n'].includes(constraint.type) || !constraint.validated || constraint.deferrable) {
        block('complex_constraint', `${name}.${constraint.name}`, 'Only validated, immediate primary/unique/not-null constraints are supported');
      }
    }
    const has_unique = (column) => indexes.some((index) => index.is_unique && index.is_valid
      && !index.predicate && !index.expressions && index.key_count === 1
      && index.attribute_count === 1 && stable_json(index.columns) === stable_json([column]));
    const missing_declared_unique = Boolean(spec.unique_column && !has_unique(spec.unique_column));
    if (spec.suffix === 'auth_keys' && !info.indexes.some((index) => index.is_unique
      && index.active_key_predicate && stable_json(index.columns) === '["status"]')) {
      block('active_key_index_missing', name, 'A unique status index restricted to active signing keys is required');
    }
    info.grants = await query(`SELECT CASE WHEN acl.grantee = 0 THEN 'PUBLIC'
      ELSE pg_catalog.pg_get_userbyid(acl.grantee) END AS grantee,
      pg_catalog.pg_get_userbyid(acl.grantor) AS grantor, acl.privilege_type, acl.is_grantable
      FROM pg_catalog.pg_class c, LATERAL pg_catalog.aclexplode(
        COALESCE(c.relacl, pg_catalog.acldefault('r', c.relowner))) acl
      WHERE c.oid = $1::oid ORDER BY grantee, grantor, privilege_type, is_grantable`, [info.oid]);
    info.column_grants = await query(`SELECT a.attname AS column_name,
      CASE WHEN acl.grantee = 0 THEN 'PUBLIC' ELSE pg_catalog.pg_get_userbyid(acl.grantee) END AS grantee,
      pg_catalog.pg_get_userbyid(acl.grantor) AS grantor, acl.privilege_type, acl.is_grantable
      FROM pg_catalog.pg_attribute a, LATERAL pg_catalog.aclexplode(a.attacl) acl
      WHERE a.attrelid = $1::oid AND a.attnum > 0
      ORDER BY column_name, grantee, grantor, privilege_type, is_grantable`, [info.oid]);
    const policies = await query(`SELECT oid::text AS oid, polname AS name, polcmd AS command,
      polpermissive AS permissive, polroles::text AS roles, polqual::text AS qual,
      polwithcheck::text AS with_check FROM pg_catalog.pg_policy
      WHERE polrelid = $1::oid ORDER BY polname`, [info.oid]);
    info.policies = policies.map(({ qual, with_check, ...policy }) => ({ ...policy,
      qual_hmac: qual === null ? null : digest('policy-qual', qual),
      with_check_hmac: with_check === null ? null : digest('policy-check', with_check) }));
    info.triggers = await query(`SELECT oid::text AS oid, tgname AS name, tgenabled AS enabled,
      tgisinternal AS internal, tgfoid::text AS function_oid FROM pg_catalog.pg_trigger
      WHERE tgrelid = $1::oid ORDER BY tgname`, [info.oid]);
    info.inheritance = await query(`SELECT inhrelid::text AS child_oid, inhparent::text AS parent_oid,
      inhseqno AS sequence FROM pg_catalog.pg_inherits
      WHERE inhrelid = $1::oid OR inhparent = $1::oid ORDER BY inhrelid, inhparent`, [info.oid]);
    info.view_dependencies = await query(`SELECT DISTINCT v.oid::text AS oid, n.nspname AS schema,
      v.relname AS name, v.relkind AS kind FROM pg_catalog.pg_depend d
      JOIN pg_catalog.pg_rewrite rw ON rw.oid = d.objid AND d.classid = 'pg_catalog.pg_rewrite'::regclass
      JOIN pg_catalog.pg_class v ON v.oid = rw.ev_class
      JOIN pg_catalog.pg_namespace n ON n.oid = v.relnamespace
      WHERE d.refclassid = 'pg_catalog.pg_class'::regclass AND d.refobjid = $1::oid
      AND v.oid <> $1::oid ORDER BY n.nspname, v.relname`, [info.oid]);
    info.foreign_keys = await query(`SELECT con.oid::text AS oid, con.conname AS name,
      con.conrelid::text AS table_oid, n.nspname AS schema, c.relname AS table_name,
      con.confrelid::text AS referenced_table_oid FROM pg_catalog.pg_constraint con
      JOIN pg_catalog.pg_class c ON c.oid = con.conrelid
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      WHERE con.contype = 'f' AND (con.conrelid = $1::oid OR con.confrelid = $1::oid)
      ORDER BY n.nspname, c.relname, con.conname`, [info.oid]);
    info.extension_dependencies = await query(`SELECT e.oid::text AS oid, e.extname AS name
      FROM pg_catalog.pg_depend d JOIN pg_catalog.pg_extension e ON e.oid = d.refobjid
      WHERE d.classid = 'pg_catalog.pg_class'::regclass AND d.objid = $1::oid
      AND d.refclassid = 'pg_catalog.pg_extension'::regclass ORDER BY e.extname`, [info.oid]);
    info.publications = await query(`SELECT p.oid::text AS oid, p.pubname AS name
      FROM pg_catalog.pg_publication p WHERE p.puballtables OR EXISTS (
        SELECT 1 FROM pg_catalog.pg_publication_rel r WHERE r.prpubid = p.oid AND r.prrelid = $1::oid)
      OR EXISTS (SELECT 1 FROM pg_catalog.pg_publication_namespace pn
        JOIN pg_catalog.pg_class c ON c.relnamespace = pn.pnnspid
        WHERE pn.pnpubid = p.oid AND c.oid = $1::oid) ORDER BY p.pubname`, [info.oid]);
    info.rules = await query(`SELECT oid::text AS oid, rulename AS name, ev_enabled AS enabled
      FROM pg_catalog.pg_rewrite WHERE ev_class = $1::oid ORDER BY rulename`, [info.oid]);
    for (const dependency of ['policies', 'triggers', 'inheritance', 'view_dependencies',
      'foreign_keys', 'extension_dependencies', 'publications', 'rules']) {
      if (info[dependency].length) block(`unsupported_${dependency}`, name, `${dependency} require a separately reviewed migration`);
    }
    if (!identity_data || !columns_match || info.kind !== 'r' || !row_security_safe || info.policies.length
      || info.is_partition || info.inheritance.length || !info.can_select) return info;
    const [size] = await query(`SELECT count(*)::text AS row_count,
      COALESCE(sum(octet_length(row_to_json(identity_row)::text)), 0)::text AS data_bytes
      FROM (SELECT * FROM ${qualified} LIMIT ${row_limit + 1}) identity_row`);
    info.row_count = size.row_count;
    info.data_bytes = size.data_bytes;
    if (BigInt(size.row_count) > BigInt(row_limit) || BigInt(size.data_bytes) > BigInt(byte_limit)) {
      block('data_limit_exceeded', name, 'Identity summary exceeds 100000 rows or 32 MiB; row_count is capped at 100001');
      return info;
    }
    // The scalar aggregate condition prevents row payloads from reaching the driver
    // even if a caller neglects repeatable-read and concurrent writes enlarge the table.
    const rows = await query(`WITH bounded_rows AS MATERIALIZED (
      SELECT row_to_json(identity_row)::text AS row_json FROM
        (SELECT * FROM ${qualified} LIMIT ${row_limit + 1}) identity_row)
      SELECT row_json FROM bounded_rows WHERE (SELECT count(*) <= ${row_limit}
        AND COALESCE(sum(octet_length(row_json)), 0) <= ${byte_limit} FROM bounded_rows)`);
    const read_bytes = rows.reduce((total, row) => total + Buffer.byteLength(row.row_json), 0);
    if (rows.length !== Number(size.row_count) || read_bytes !== Number(size.data_bytes)) {
      block('data_changed_during_inspection', name, 'Row count or byte size changed; use a consistent read transaction');
      return info;
    }
    const row_digests = rows.map(({ row_json }) => digest('identity-row-v1', row_json)).sort();
    info.data_hmac = digest('identity-rowset-v1', stable_json(row_digests));
    info.data_digest = info.data_hmac;
    if (spec.suffix === 'auth_keys') {
      const [counts] = await query(`SELECT count(*) FILTER (WHERE status = 'active')::text AS active_count,
        count(*) FILTER (WHERE status NOT IN ('active', 'retired', 'revoked'))::text AS invalid_status_count,
        count(*) FILTER (WHERE algorithm <> 'EdDSA' OR key_id = '' OR public_jwk = '' OR private_jwk = '')::text AS invalid_key_count
        FROM ${qualified}`);
      info.invariants = counts;
      if (counts.active_count !== '1' || counts.invalid_status_count !== '0' || counts.invalid_key_count !== '0') {
        block('signing_key_invariant', name, 'Exactly one active EdDSA signing key with nonempty material and supported statuses is required');
      }
    } else if (spec.suffix === 'administrators') {
      const [counts] = await query(`SELECT count(*) FILTER (WHERE owner_slot = 'owner')::text AS owner_count,
        count(*) FILTER (WHERE owner_slot = 'owner' AND status = 'active')::text AS active_owner_count,
        count(*) FILTER (WHERE owner_slot <> 'owner' OR admin_id = '' OR password_hash = '')::text AS invalid_owner_count
        FROM ${qualified}`);
      info.invariants = counts;
      if (counts.owner_count !== '1' || counts.active_owner_count !== '1' || counts.invalid_owner_count !== '0') {
        block('owner_invariant', name, 'Exactly one active owner with nonempty identity/password digest is required');
      }
    } else if (spec.suffix === 'user_sessions') {
      const [counts] = await query(`SELECT count(*) FILTER (WHERE revoked NOT IN (0, 1)
        OR expires_at < 0)::text AS invalid_session_count FROM ${qualified}`);
      info.invariants = counts;
      if (counts.invalid_session_count !== '0') block('session_invariant', name, 'Session revocation flags or expiration values are invalid');
    }
    // Only the two fixed pgTable unique declarations may be repaired. Never
    // infer uniqueness from filtered RLS rows or expose the duplicate values.
    if (missing_declared_unique) {
      const column = quote_identifier(spec.unique_column);
      const [duplicates] = await query(`SELECT count(*)::text AS duplicate_groups
        FROM (SELECT ${column} FROM ${qualified} GROUP BY ${column} HAVING count(*) > 1) duplicate_keys`);
      info.unique_duplicate_groups = duplicates.duplicate_groups;
      if (duplicates.duplicate_groups !== '0') {
        block('required_unique_index_duplicates', name, 'The declared unique column contains duplicate groups');
      } else {
        const index_name = `downtown_${spec.suffix}_${spec.unique_column}`;
        const occupied = await query(`SELECT c.oid::text AS oid FROM pg_catalog.pg_class c
          JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = $1 AND c.relname = $2`, [schema, index_name]);
        if (occupied.length) block('index_name_collision', index_name, 'An existing relation occupies the required unique index name');
        else info.required_unique_index = { name: index_name, columns: [spec.unique_column] };
      }
    }
    return info;
  }

  for (const spec of table_specs) {
    const source = `federation_${spec.suffix}`;
    const target = `downtown_${spec.suffix}`;
    const source_info = await inspect_table(source, spec);
    const target_info = await inspect_table(target, spec);
    const state = mapping_state(Boolean(source_info), Boolean(target_info));
    snapshot.tables.push({ source, target, state, source_info, target_info });
    if (state === 'both') block('table_collision', target, 'Source and target both exist; automatic merge or overwrite is forbidden');
    if (state === 'missing') block('table_missing', source, 'Neither source nor target table exists');
    if (state === 'source-only') {
      for (const index of source_info.indexes) {
        if (!index.name.startsWith('federation_')) continue;
        const target_name = index.name.replace(/^federation_/, 'downtown_');
        const occupied = await query(`SELECT c.oid::text AS oid FROM pg_catalog.pg_class c
          JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = $1 AND c.relname = $2`, [schema, target_name]);
        if (occupied.length) block('index_name_collision', target_name, 'An existing relation occupies the renamed index name');
      }
      for (const constraint of source_info.constraints) {
        if (!constraint.name.startsWith('federation_')) continue;
        const target_name = constraint.name.replace(/^federation_/, 'downtown_');
        if (source_info.constraints.some((item) => item.name === target_name)) {
          block('constraint_name_collision', target_name, 'An existing constraint occupies the renamed constraint name');
        }
      }
    }
  }
  const states = new Set(snapshot.tables.map(({ state }) => state));
  if (states.has('source-only') && states.has('target-only')) {
    block('mixed_table_state', schema, 'A partially renamed identity schema requires manual review');
  }
  const env_info = await inspect_table('env', env_spec);
  const env = { table: 'env', table_info: env_info, columns: env_info?.columns ?? [], keys: {},
    mappings: [], identity: null, base_url: null, preparation_ready: false, secret_present: false,
    unknown_federation_keys: [], data_hmac: env_info?.data_hmac ?? null,
    data_digest: env_info?.data_digest ?? null, normalized_data_digest: null };
  snapshot.env = env;
  if (!env_info) {
    block('env_table_missing', 'env', 'The current runtime env table does not exist');
  } else if (!blockers.some((item) => item.object === 'env' || item.object.startsWith('env.'))) {
    const rows = await query(`SELECT key,
      CASE WHEN key IN ($1,$2,$3,$4) THEN value ELSE NULL END AS value,
      CASE WHEN key IN ($1,$2,$3,$4) THEN (to_jsonb(env_row) - 'key')::text
        ELSE NULL END AS preservation_json,
      length(btrim(value)) > 0 AS nonempty,
      CASE WHEN key = 'DOWNCITY_DATABASE_PREPARATION_VERSION' THEN value = '1' ELSE NULL END AS preparation_ready
      FROM ${quote_identifier(schema)}."env" env_row WHERE key IN ($1,$2,$3,$4,$5,$6) ORDER BY key`, env_keys);
    const values = new Map();
    for (const row of rows) {
      if (values.has(row.key)) block('duplicate_env_key', row.key, 'Multiple records exist for the same env key');
      values.set(row.key, row);
    }
    for (const key of env_keys) {
      const row = values.get(key);
      env.keys[key] = { present: Boolean(row), nonempty: row?.nonempty ?? false,
        value_hmac: row?.value === null || !row ? null : digest(`env-value-v1:${key}`, row.value) };
    }
    const compare_pair = (source, target) => {
      const source_row = values.get(source);
      const target_row = values.get(target);
      const selected_value = source_row?.value ?? target_row?.value;
      const source_digest = source_row ? digest('env-preservation-v1', source_row.preservation_json) : null;
      const target_digest = target_row ? digest('env-preservation-v1', target_row.preservation_json) : null;
      const mapping = { source, target, state: mapping_state(Boolean(source_row), Boolean(target_row)),
        source_digest, target_digest,
        matches: source_row && target_row ? source_row.value === target_row.value : null };
      env.mappings.push(mapping);
      return { ...mapping, old_present: Boolean(source_row), new_present: Boolean(target_row),
        selected_nonempty: typeof selected_value === 'string' && selected_value.trim().length > 0,
        value_hmac: selected_value === undefined ? null : digest('env-pair-v1', selected_value) };
    };
    env.identity = compare_pair(env_keys[0], env_keys[1]);
    env.base_url = compare_pair(env_keys[2], env_keys[3]);
    env.base_url.valid = [env_keys[2], env_keys[3]].every((key) => {
      if (!values.has(key)) return true;
      try {
        const url = new URL(values.get(key).value);
        return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password
          && !url.search && !url.hash && Boolean(url.hostname);
      } catch { return false; }
    });
    env.preparation_ready = values.get('DOWNCITY_DATABASE_PREPARATION_VERSION')?.preparation_ready === true;
    env.secret_present = env.keys.BETTER_AUTH_SECRET.nonempty;
    // Historical standalone secrets are not consumed by current authentication.
    // Keep them verbatim (covered by the complete env HMAC); do not rotate or remove.
    const retained_keys = ['DOWNCITY_FEDERATION_ADMIN_SECRET_KEY', 'DOWNCITY_FEDERATION_TOKEN_SIGNING_KEY'];
    env.retained_legacy_keys = retained_keys;
    const unknown = await query(`SELECT key FROM ${quote_identifier(schema)}."env"
      WHERE starts_with(key, 'DOWNCITY_FEDERATION_') AND key NOT IN ($1,$2,$3,$4,$5,$6,$7,$8) ORDER BY key`, [...env_keys, ...retained_keys]);
    env.unknown_federation_keys = unknown.map(({ key }) => key);
    // Commit every env row (including unrelated business configuration and the auth
    // secret) while replacing only the two key names the migration is allowed to edit.
    const normalized_rows = await query(`WITH bounded_rows AS MATERIALIZED (
      SELECT (to_jsonb(env_row) || jsonb_build_object('key', CASE key
        WHEN 'DOWNCITY_FEDERATION_ID' THEN 'DOWNCITY_DOWNTOWN_ID'
        WHEN 'DOWNCITY_FEDERATION_BASE_URL' THEN 'DOWNCITY_DOWNTOWN_BASE_URL'
        ELSE key END))::text AS row_json FROM
        (SELECT * FROM ${quote_identifier(schema)}."env" LIMIT ${row_limit + 1}) env_row)
      SELECT row_json FROM bounded_rows WHERE (SELECT count(*) <= ${row_limit}
        AND COALESCE(sum(octet_length(row_json)), 0) <= ${byte_limit} FROM bounded_rows)`);
    if (normalized_rows.length !== Number(env_info.row_count)) {
      block('env_data_limit_or_change', 'env', 'Normalized env summary exceeded limits or env changed during inspection');
    } else {
      env.normalized_data_digest = digest('env-normalized-rowset-v1', stable_json(
        normalized_rows.map(({ row_json }) => digest('env-normalized-row-v1', row_json)).sort()));
    }
    if (!env.identity.selected_nonempty || env.identity.matches === false) {
      block('identity_env_conflict', 'env', 'Original identity is absent, empty or differs from the target identity');
    }
    for (const key of env_keys.slice(0, 4)) {
      if (env.keys[key].present && !env.keys[key].nonempty) block('empty_identity_env', key, 'An existing identity/base URL key is empty');
    }
    if (env.base_url.matches === false || !env.base_url.valid) block('base_url_env_conflict', 'env', 'Base URL keys disagree or contain an unsupported URL');
    if (!env.preparation_ready) block('preparation_not_ready', 'env', 'Database preparation marker must already equal the runtime version');
    if (!env.secret_present) block('auth_secret_missing', 'env', 'Existing authentication secret is absent or empty');
    if (unknown.length) block('unknown_federation_env', 'env', 'Additional Federation env keys require explicit classification');
  }
  snapshot.fingerprint = digest('identity-snapshot-v1', stable_json(snapshot));
  return snapshot;
}
