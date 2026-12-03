/**
 * Isolated real-PostgreSQL acceptance tests, running PGlite in process (no service).
 * Fixture: public f968fe6c2^ packages/federation/src/federation/auth/
 * {key,admin,user-session,user-token}-schema.ts; current service/env/schema.ts pgEnv.
 * No .env, network DB, repo dependency or lockfile changes. Secrets stay in memory;
 * full payload assertions compare HMACs to avoid logging private fixture fields.
 * DOWNCITY_TEST_PGLITE_PATH must point at external PGlite ESM (file path/file: URL).
 * Run: node --test public/scripts/migrate-downtown-identity.test.mjs
 */
import assert from "node:assert/strict";
import { createHash, createHmac, generateKeyPairSync, pbkdf2Sync, randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";

const pglite_path = process.env.DOWNCITY_TEST_PGLITE_PATH;
if (!pglite_path) throw new Error("DOWNCITY_TEST_PGLITE_PATH is required: point at an externally installed @electric-sql/pglite ESM entry; PostgreSQL tests cannot be skipped.");
const { PGlite } = await import(pglite_path.startsWith("file:") ? pglite_path : pathToFileURL(resolve(pglite_path)).href);
const fingerprint_key = randomBytes(32);
const old_identity = "fed_isolated_identity_fixture";
const table_suffixes = ["auth_keys", "administrators", "admin_sessions", "user_sessions", "user_token_revocations"];
const fixture_time = "2026-01-01T00:00:00.000Z";
const valid_until = Date.now() + 30 * 24 * 60 * 60_000;

/** Adapt real PostgreSQL SQL/transactions to postgres-js's unsafe/begin contract. */
function postgres_adapter(database, transaction = false, fault = undefined) {
  return {
    async unsafe(statement, params = []) {
      if (fault) await fault(statement, params, transaction, database);
      return (await database.query(statement, params)).rows;
    },
    async begin(options_or_callback, maybe_callback) {
      const callback = typeof options_or_callback === "function" ? options_or_callback : maybe_callback;
      return await database.transaction(async (connection) => {
        const sql = postgres_adapter(connection, true, fault);
        if (typeof options_or_callback === "string" && options_or_callback.trim()) await sql.unsafe(`SET TRANSACTION ${options_or_callback}`);
        return await callback(sql);
      });
    },
  };
}

/** Compare all rows/columns without exposing secret fields in assertion output. */
function payload_hmac(value) {
  return createHmac("sha256", fingerprint_key).update(JSON.stringify(value)).digest("hex");
}

/** Legitimate Ed25519 material generated only in this process. */
function signing_key(key_id, status) {
  const pair = generateKeyPairSync("ed25519");
  return {
    key_id, algorithm: "EdDSA",
    public_jwk: JSON.stringify({ ...pair.publicKey.export({ format: "jwk" }), alg: "EdDSA", use: "sig", kid: key_id }),
    private_jwk: JSON.stringify({ ...pair.privateKey.export({ format: "jwk" }), alg: "EdDSA", use: "sig", kid: key_id }),
    status, created_at: fixture_time, retired_at: status === "active" ? "" : fixture_time,
  };
}

/** Historical PostgreSQL types/column order, PKs and declared unique indexes. */
async function create_fixture() {
  const database = new PGlite();
  const sql = postgres_adapter(database);
  await database.exec(`
    CREATE TABLE federation_auth_keys (
      key_id text PRIMARY KEY, algorithm text NOT NULL, public_jwk text NOT NULL,
      private_jwk text NOT NULL, status text NOT NULL, created_at text NOT NULL, retired_at text NOT NULL
    );
    CREATE UNIQUE INDEX federation_auth_keys_one_active ON federation_auth_keys (status) WHERE status = 'active';
    CREATE TABLE federation_administrators (
      owner_slot text PRIMARY KEY, admin_id text NOT NULL, password_hash text NOT NULL,
      status text NOT NULL, failed_attempts text NOT NULL, locked_until text NOT NULL,
      provision_id text NOT NULL, created_at text NOT NULL, updated_at text NOT NULL
    );
    CREATE UNIQUE INDEX federation_administrators_admin_id ON federation_administrators (admin_id);
    CREATE TABLE federation_admin_sessions (
      session_id text PRIMARY KEY, admin_id text NOT NULL, token_hash text NOT NULL,
      status text NOT NULL, created_at text NOT NULL, expires_at text NOT NULL,
      last_seen_at text NOT NULL, revoked_at text NOT NULL
    );
    CREATE UNIQUE INDEX federation_admin_sessions_token_hash ON federation_admin_sessions (token_hash);
    CREATE TABLE federation_user_sessions (
      session_id text PRIMARY KEY, user_id text NOT NULL, token_hash text NOT NULL,
      previous_hash text NOT NULL, refresh_id_hash text NOT NULL, expires_at bigint NOT NULL, revoked bigint NOT NULL
    );
    CREATE TABLE federation_user_token_revocations (token_id text PRIMARY KEY, expires_at bigint NOT NULL);
    CREATE TABLE env (key text PRIMARY KEY, value text NOT NULL, created_at text NOT NULL, updated_at text NOT NULL);
    CREATE TABLE business_credentials (user_id text PRIMARY KEY, password_hash text NOT NULL, session_payload jsonb NOT NULL);
  `);
  const active_key = signing_key("fixture_active_key", "active");
  for (const row of [active_key, signing_key("fixture_retired_key", "retired"), signing_key("fixture_revoked_key", "revoked")]) await insert_row(sql, "federation_auth_keys", row);
  const hash_text = (value) => createHash("sha256").update(value).digest("hex");
  const session_id = hash_text("fixture-device-session");
  const revoked_session_id = hash_text("fixture-revoked-session");
  const expired_session_id = hash_text("fixture-expired-session");
  const refresh_token = `ur_${session_id}.${randomBytes(32).toString("hex")}`;
  const revoked_refresh_token = `ur_${revoked_session_id}.${randomBytes(32).toString("hex")}`;
  const expired_refresh_token = `ur_${expired_session_id}.${randomBytes(32).toString("hex")}`;
  for (const [id, token, revoked, expires_at] of [
    [session_id, refresh_token, 0, valid_until], [revoked_session_id, revoked_refresh_token, 1, valid_until],
    [expired_session_id, expired_refresh_token, 0, Date.now() - 60_000],
  ]) await insert_row(sql, "federation_user_sessions", {
    session_id: id, user_id: "fixture_user", token_hash: hash_text(token),
    previous_hash: hash_text(`previous:${id}`), refresh_id_hash: hash_text(`previous-request:${id}`), expires_at, revoked,
  });
  const admin_password = randomBytes(24).toString("base64url");
  const admin_salt = randomBytes(24);
  const admin_hash = `pbkdf2_sha256$100000$${admin_salt.toString("base64url")}$${pbkdf2Sync(admin_password, admin_salt, 100000, 32, "sha256").toString("base64url")}`;
  const admin_session_token = `fadm_${randomBytes(32).toString("base64url")}`;
  await insert_row(sql, "federation_administrators", {
    owner_slot: "owner", admin_id: "fixture_admin", password_hash: admin_hash,
    status: "active", failed_attempts: "2", locked_until: "", provision_id: "fixture_provision", created_at: fixture_time, updated_at: fixture_time,
  });
  for (const status of ["active", "revoked"]) await insert_row(sql, "federation_admin_sessions", {
    session_id: `fixture_admin_${status}`, admin_id: "fixture_admin", token_hash: status === "active" ? createHash("sha256").update(admin_session_token).digest("base64url") : hash_text(`admin:${status}`), status,
    created_at: fixture_time, expires_at: new Date(valid_until).toISOString(), last_seen_at: new Date().toISOString(), revoked_at: status === "active" ? "" : fixture_time,
  });
  await insert_row(sql, "federation_user_token_revocations", { token_id: "fixture_revoked_access", expires_at: Math.floor(valid_until / 1000) });
  for (const [key, value] of [
    ["DOWNCITY_FEDERATION_ID", old_identity], ["DOWNCITY_FEDERATION_BASE_URL", "https://fixture.invalid"],
    ["BETTER_AUTH_SECRET", randomBytes(32).toString("hex")], ["DOWNCITY_DATABASE_PREPARATION_VERSION", "1"], ["UNRELATED_CONFIG", "untouched"],
  ]) await insert_row(sql, "env", { key, value, created_at: fixture_time, updated_at: fixture_time });
  await insert_row(sql, "business_credentials", {
    user_id: "fixture_user", password_hash: randomBytes(32).toString("hex"),
    session_payload: JSON.stringify({ session_id: "business_session", expires_at: valid_until, token_hash: hash_text("business-session") }),
  });
  return { database, sql, active_key, session_id, refresh_token, revoked_refresh_token, expired_refresh_token, admin_password, admin_session_token };
}

/** Parameterized fixture setup, never migration behavior. */
async function insert_row(sql, table_name, row) {
  const columns = Object.keys(row);
  await sql.unsafe(`INSERT INTO "${table_name}" (${columns.map((column) => `"${column}"`).join(", ")}) VALUES (${columns.map((_, index) => `$${index + 1}`).join(", ")})`, Object.values(row));
}

/** HMAC input contains every column and row, including opaque credential bytes. */
async function table_payload(sql, prefix) {
  const result = {};
  for (const suffix of table_suffixes) result[suffix] = await sql.unsafe(`SELECT * FROM "${prefix}_${suffix}" ORDER BY 1`);
  return result;
}

/** Catalog and payload snapshot proves atomic rollback of actual DDL and DML. */
async function database_snapshot(sql) {
  const tables = await sql.unsafe("SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename");
  const payload = {};
  for (const { tablename } of tables) payload[tablename] = await sql.unsafe(`SELECT * FROM "${tablename}" ORDER BY 1`);
  const columns = await sql.unsafe("SELECT table_name,column_name,data_type,is_nullable,column_default FROM information_schema.columns WHERE table_schema = 'public' ORDER BY table_name,ordinal_position");
  const indexes = await sql.unsafe("SELECT tablename,indexname,indexdef FROM pg_indexes WHERE schemaname = 'public' ORDER BY tablename,indexname");
  return { payload, columns, indexes };
}

/** Transform actual Downtown TS only; never emulate auth implementations. */
function install_source_loader() {
  const downtown_require = createRequire(new URL("../packages/downtown/package.json", import.meta.url));
  const typescript = downtown_require("typescript");
  return registerHooks({
    resolve(specifier, context, next_resolve) {
      if (specifier.endsWith(".js") && context.parentURL?.includes("/packages/downtown/src/")) {
        const source_url = new URL(specifier.replace(/\.js$/, ".ts"), context.parentURL);
        if (source_url.protocol === "file:" && existsSync(fileURLToPath(source_url))) return { url: source_url.href, shortCircuit: true };
      }
      return next_resolve(specifier, context);
    },
    load(url, context, next_load) {
      if (url.includes("/packages/downtown/src/") && url.endsWith(".ts")) return { format: "module", source: typescript.transpileModule(readFileSync(fileURLToPath(url), "utf8"), { compilerOptions: { module: typescript.ModuleKind.ESNext, target: typescript.ScriptTarget.ES2022 } }).outputText, shortCircuit: true };
      return next_load(url, context);
    },
  });
}

install_source_loader();
const { UserTokenAuthority } = await import("../packages/downtown/src/downtown/auth/user-token-authority.ts");
const { DowntownKeyStore } = await import("../packages/downtown/src/downtown/auth/downtown-key-store.ts");
const { UserSessionStore } = await import("../packages/downtown/src/downtown/auth/user-session-store.ts");
const { UserTokenRevocationStore } = await import("../packages/downtown/src/downtown/auth/user-token-revocation-store.ts");
const { DowntownAdminStore } = await import("../packages/downtown/src/downtown/auth/admin-store.ts");
const { verify_downtown_admin_password } = await import("../packages/downtown/src/downtown/auth/admin-password.ts");
const { plan_identity_migration, apply_identity_migration, verify_identity_migration, rollback_identity_migration } = await import("./lib/downtown-identity-migration.mjs");
const { inspect_identity_database } = await import("./lib/downtown-identity-inspection.mjs");
const migration_options = { schema: "public", fingerprint_key };

/** Exercise current auth source directly, using the migrated real PostgreSQL rows. */
test("old access issuer rejects; original refresh session yields new issuer; revoked/expired sessions stay dead; admin credentials survive", async () => {
  await with_fixture(async (fixture) => {
    const { sql, session_id, refresh_token, revoked_refresh_token, expired_refresh_token, admin_password, admin_session_token } = fixture;
    const old_key_store = new DowntownKeyStore(table_transport(sql, "federation_auth_keys"));
    const old_authority = new UserTokenAuthority(old_key_store, `urn:downcity:federation:${old_identity}`);
    const old_token = await old_authority.sign({ user_id: "fixture_user", metadata: { session_id } });
    const plan = await plan_identity_migration(sql, migration_options);
    await apply_identity_migration(sql, plan, execution_options(plan));
    const authority = new UserTokenAuthority(new DowntownKeyStore(table_transport(sql, "downtown_auth_keys")), `urn:downcity:downtown:${old_identity}`);
    await assert.rejects(authority.verify(old_token), /claims|token/i);
    const database = { schema_id: "postgresql", async query({ sql: statement, params }) { return { rows: await sql.unsafe(statement, params) }; } };
    const sessions = new UserSessionStore(database, authority);
    const admins = new DowntownAdminStore(table_transport(sql, "downtown_administrators"), table_transport(sql, "downtown_admin_sessions"));
    const admin_rows = await sql.unsafe("SELECT * FROM downtown_administrators");
    const admin_before = payload_hmac(admin_rows);
    const admin_sessions_before = payload_hmac(await sql.unsafe("SELECT * FROM downtown_admin_sessions ORDER BY 1"));
    const user_before = payload_hmac(await sql.unsafe("SELECT * FROM business_credentials ORDER BY 1"));
    assert.equal(await verify_downtown_admin_password(admin_password, admin_rows[0].password_hash), true);
    const resolved_admin = await admins.resolve_session(admin_session_token);
    assert.equal(resolved_admin?.admin_id, "fixture_admin");
    assert.equal(resolved_admin?.session_id, "fixture_admin_active");
    assert.equal(payload_hmac(await sql.unsafe("SELECT * FROM downtown_administrators")), admin_before);
    assert.equal(payload_hmac(await sql.unsafe("SELECT * FROM downtown_admin_sessions ORDER BY 1")), admin_sessions_before);
    assert.equal(payload_hmac(await sql.unsafe("SELECT * FROM business_credentials ORDER BY 1")), user_before);
    const refresh_id = "fixture_refresh_request_000001";
    const credentials = await sessions.refresh(refresh_token, refresh_id);
    const payload = await authority.verify(credentials.user_token);
    assert.equal(payload.iss, `urn:downcity:downtown:${old_identity}`);
    assert.equal(payload.user_id, "fixture_user");
    assert.equal(payload.metadata.session_id, session_id);
    assert.equal(credentials.session_id, session_id);
    assert.equal(payload_hmac(await sessions.refresh(refresh_token, refresh_id)), payload_hmac(credentials), "Same request recovers the original rotation response");
    await assert.rejects(sessions.refresh(refresh_token, "fixture_different_request_00002"), /credential|session/i);
    await assert.rejects(sessions.refresh(revoked_refresh_token, refresh_id), /revoked|session/i);
    await assert.rejects(sessions.refresh(expired_refresh_token, refresh_id), /revoked|session/i);
    const revocations = new UserTokenRevocationStore(table_transport(sql, "downtown_user_token_revocations"), database);
    assert.equal(await revocations.is_revoked("fixture_revoked_access"), true);
    await sessions.require_active(session_id, "fixture_user");
    await sessions.revoke(credentials.refresh_token);
    await assert.rejects(sessions.require_active(session_id, "fixture_user"), /revoked|session/i);
    await assert.rejects(sessions.refresh(credentials.refresh_token, "fixture_after_logout_00000003"), /revoked|session/i);
    await assert.rejects(sessions.refresh(refresh_token, refresh_id), /revoked|session/i);
    assert.equal((await sql.unsafe("SELECT revoked FROM downtown_user_sessions WHERE session_id = $1", [session_id]))[0].revoked, 1);
    await assert.rejects(rollback_identity_migration(sql, plan, execution_options(plan, "rollback")), /changed|rollback refused/i);
  });
});

/** Backup and maintenance remain explicit for the isolated fixture. */
function execution_options(plan, operation = "apply") {
  return { fingerprint_key, backup_reference: "fixture-backup", maintenance_confirmed: true, confirm: `${operation}:${plan.before.fingerprint}` };
}

/** Minimal SQL transport; credential decisions run in actual Downtown classes. */
function table_transport(sql, table_name) {
  return {
    async select(where = {}) {
      const columns = Object.keys(where);
      const clause = columns.length ? " WHERE " + columns.map((column, index) => `"${column}"=$${index + 1}`).join(" AND ") : "";
      return sql.unsafe(`SELECT * FROM "${table_name}"${clause}`, Object.values(where));
    },
    async update({ where, values }) {
      const value_columns = Object.keys(values);
      const where_columns = Object.keys(where);
      return sql.unsafe(`UPDATE "${table_name}" SET ${value_columns.map((column, index) => `"${column}"=$${index + 1}`).join(", ")} WHERE ${where_columns.map((column, index) => `"${column}"=$${index + 1 + value_columns.length}`).join(" AND ")}`, [...Object.values(values), ...Object.values(where)]);
    },
  };
}

/** Each case owns a fresh database and closes its WASM resources, even on failure. */
async function with_fixture(callback) {
  const fixture = await create_fixture();
  try { await callback(fixture); } finally { await fixture.database.close(); }
}

/** Confirm read-only plan, complete payload preservation and strict replay behavior. */
test("plan/apply/verify preserve complete auth payload and unrelated credentials; replay is idempotent", async () => {
  await with_fixture(async ({ sql }) => {
    const before = await database_snapshot(sql);
    const auth_before = payload_hmac(await table_payload(sql, "federation"));
    const plan = await plan_identity_migration(sql, migration_options);
    assert.equal(payload_hmac(await database_snapshot(sql)), payload_hmac(before), "Planning must be read-only");
    const serialized_plan = JSON.stringify(plan);
    for (const secret of [before.payload.federation_auth_keys[0].private_jwk, before.payload.federation_administrators[0].password_hash, before.payload.federation_user_sessions[0].token_hash]) {
      assert.equal(serialized_plan.includes(secret), false, "Plan must not expose credential payloads");
    }
    assert.equal((await apply_identity_migration(sql, plan, execution_options(plan))).status, "applied");
    assert.equal(payload_hmac(await table_payload(sql, "downtown")), auth_before, "All auth columns must survive byte-for-byte");
    assert.equal(payload_hmac(await sql.unsafe("SELECT * FROM business_credentials ORDER BY 1")), payload_hmac(before.payload.business_credentials));
    const env_after = await sql.unsafe("SELECT * FROM env ORDER BY 1");
    const expected_env = before.payload.env.map((row) => ({ ...row, key: row.key.replace(/^DOWNCITY_FEDERATION_/, "DOWNCITY_DOWNTOWN_") })).sort((left, right) => left.key.localeCompare(right.key));
    assert.equal(payload_hmac(env_after), payload_hmac(expected_env), "Env timestamps/secrets/identity must be unchanged apart from names");
    const after = payload_hmac(await database_snapshot(sql));
    assert.equal((await apply_identity_migration(sql, plan, execution_options(plan))).status, "already-applied");
    assert.equal((await verify_identity_migration(sql, plan, { fingerprint_key })).status, "verified");
    assert.equal((await verify_identity_migration(sql, plan, { fingerprint_key })).status, "verified");
    assert.equal(payload_hmac(await database_snapshot(sql)), after, "Repeated apply/verify must not write");
  });
});

/** A PostgreSQL error after real table renames must roll back all earlier DDL. */
test("mid-transaction PostgreSQL failure atomically rolls back tables/indexes/env", async () => {
  await with_fixture(async ({ database, sql }) => {
    const plan = await plan_identity_migration(sql, migration_options);
    const before = payload_hmac(await database_snapshot(sql));
    let actual_renames = 0;
    const failing_sql = postgres_adapter(database, false, async (statement, params, transaction, connection) => {
      if (transaction && /^ALTER TABLE .* RENAME TO /i.test(statement)) {
        actual_renames += 1;
        if (actual_renames === 3) await connection.query("SELECT 1 / 0");
      }
    });
    await assert.rejects(apply_identity_migration(failing_sql, plan, execution_options(plan)), /division by zero/);
    assert.equal(actual_renames, 3, "Fault must occur after two real renames");
    assert.equal(payload_hmac(await database_snapshot(sql)), before, "PostgreSQL transaction must restore exact pre-state");
    assert.equal((await apply_identity_migration(sql, plan, execution_options(plan))).status, "applied", "Failure must not leave a receipt");
  });
});

/** Every mutation below must invalidate the reviewed full-state fingerprint. */
test("source payload changes after planning refuse apply without any migration writes", async () => {
  for (const statement of [
    "UPDATE federation_auth_keys SET private_jwk = private_jwk || ' ' WHERE status = 'active'",
    "UPDATE federation_administrators SET failed_attempts = '3'",
    "UPDATE federation_user_sessions SET previous_hash = 'changed' WHERE revoked = 0",
    "UPDATE federation_user_token_revocations SET expires_at = expires_at + 1",
    "UPDATE env SET value = 'changed' WHERE key = 'BETTER_AUTH_SECRET'",
  ]) await with_fixture(async ({ sql }) => {
    const plan = await plan_identity_migration(sql, migration_options);
    await sql.unsafe(statement);
    const changed = payload_hmac(await database_snapshot(sql));
    await assert.rejects(apply_identity_migration(sql, plan, execution_options(plan)), /changed|fingerprint|blocker/i);
    assert.equal(payload_hmac(await database_snapshot(sql)), changed);
  });
});

/** Fixed mapping conflicts and unsupported catalog shapes must fail closed. */
test("plan refuses target conflicts, unknown identity env keys and unsafe catalog structures", async () => {
  for (const statement of [
    "CREATE TABLE downtown_auth_keys (key_id text PRIMARY KEY)",
    "INSERT INTO env SELECT 'DOWNCITY_DOWNTOWN_ID', value, created_at, updated_at FROM env WHERE key = 'DOWNCITY_FEDERATION_ID'",
    "INSERT INTO env VALUES ('DOWNCITY_FEDERATION_UNKNOWN', 'fixture', 'fixture', 'fixture')",
    "ALTER TABLE federation_admin_sessions ADD COLUMN extra text",
    "ALTER TABLE federation_user_sessions ALTER COLUMN expires_at TYPE text",
    [
      "ALTER TABLE federation_administrators ENABLE ROW LEVEL SECURITY",
      "CREATE POLICY fixture_policy ON federation_administrators USING (true)",
    ],
    "CREATE POLICY fixture_disabled_rls_policy ON env USING (true)",
    "ALTER TABLE env FORCE ROW LEVEL SECURITY",
    "ALTER TABLE federation_auth_keys FORCE ROW LEVEL SECURITY",
    "ALTER TABLE federation_user_sessions ADD CONSTRAINT unexpected_check CHECK (revoked IN (0,1))",
    "CREATE TRIGGER fixture_trigger BEFORE INSERT ON federation_user_sessions FOR EACH ROW EXECUTE FUNCTION suppress_redundant_updates_trigger()",
    [
      "CREATE FUNCTION fixture_ddl_delete_business() RETURNS event_trigger LANGUAGE plpgsql AS $$ BEGIN DELETE FROM public.business_credentials; END $$",
      "CREATE EVENT TRIGGER fixture_ddl_delete_business ON ddl_command_end WHEN TAG IN ('ALTER TABLE') EXECUTE FUNCTION fixture_ddl_delete_business()",
    ],
  ]) await with_fixture(async ({ sql }) => {
    for (const setup of Array.isArray(statement) ? statement : [statement]) await sql.unsafe(setup);
    const before = payload_hmac(await database_snapshot(sql));
    await assert.rejects(plan_identity_migration(sql, migration_options), /blocker|unsupported|conflict|inspection|shape/i);
    assert.equal(payload_hmac(await database_snapshot(sql)), before, "Rejected plan must preserve business credentials even with an active DDL event trigger");
    assert.equal((await sql.unsafe("SELECT count(*)::int AS count FROM business_credentials"))[0].count, 1);
  });
  // The receipt table is execution infrastructure: reject both unexpected shape
  // and a matching shape with a trigger before any auth rename or receipt write.
  for (const setup of [
    ["CREATE TABLE downcity_identity_migrations (migration_id text PRIMARY KEY, receipt text NOT NULL)"],
    [
      "CREATE TABLE downcity_identity_migrations (migration_id text PRIMARY KEY, receipt jsonb NOT NULL)",
      "CREATE FUNCTION fixture_ledger_delete_business() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN DELETE FROM public.business_credentials; RETURN NEW; END $$",
      "CREATE TRIGGER fixture_ledger_delete_business BEFORE INSERT ON downcity_identity_migrations FOR EACH ROW EXECUTE FUNCTION fixture_ledger_delete_business()",
    ],
  ]) await with_fixture(async ({ sql }) => {
    const plan = await plan_identity_migration(sql, migration_options);
    for (const statement of setup) await sql.unsafe(statement);
    const before = payload_hmac(await database_snapshot(sql));
    await assert.rejects(apply_identity_migration(sql, plan, execution_options(plan)), /ledger.*(schema|review)/i);
    assert.equal(payload_hmac(await database_snapshot(sql)), before, "Unsafe ledger must refuse apply before any data or DDL changes");
    assert.equal((await sql.unsafe("SELECT count(*)::int AS count FROM business_credentials"))[0].count, 1);
  });
});

/** Verify actual catalog result OIDs without assuming any PostgreSQL array parser. */
test("catalog key columns use JSONB OID 3802 rather than PostgreSQL array types", async () => {
  await with_fixture(async ({ database }) => {
    const seen_catalogs = new Set();
    const reader = {
      async unsafe(statement, params = []) {
        const result = await database.query(statement, params);
        const field = result.fields.find(field => field.name === "columns");
        if (field) {
          assert.equal(field.dataTypeID, 3802, "Catalog columns must use the standard JSONB result type");
          assert.ok(result.rows.every(row => Array.isArray(row.columns)));
          if (statement.includes("FROM pg_catalog.pg_index i")) seen_catalogs.add("index");
          if (statement.includes("FROM pg_catalog.pg_constraint con WHERE")) seen_catalogs.add("constraint");
        }
        return result.rows;
      },
    };
    const snapshot = await inspect_identity_database(reader, migration_options);
    assert.deepEqual([...seen_catalogs].sort(), ["constraint", "index"]);
    assert.equal(snapshot.blockers.length, 0);
    assert.deepEqual(snapshot.tables[0].source_info.constraints.find(constraint => constraint.type === "p").columns, ["key_id"]);
    assert.deepEqual(snapshot.tables[0].source_info.indexes.find(index => index.is_primary).columns, ["key_id"]);
  });
});

/** Exercise fixed unique repairs through the real migration and exact reverse fingerprint. */
test("missing declared admin unique indexes repair through apply/verify and rollback restores the prior fingerprint", async () => {
  await with_fixture(async ({ sql }) => {
    await sql.unsafe("DROP INDEX federation_administrators_admin_id");
    await sql.unsafe("DROP INDEX federation_admin_sessions_token_hash");
    await sql.unsafe("ALTER TABLE federation_administrators ENABLE ROW LEVEL SECURITY");
    await sql.unsafe("ALTER TABLE federation_admin_sessions ENABLE ROW LEVEL SECURITY");
    const before = payload_hmac(await database_snapshot(sql));
    const snapshot = await inspect_identity_database(sql, migration_options);
    assert.equal(snapshot.blockers.length, 0);
    for (const [suffix, column] of [["administrators", "admin_id"], ["admin_sessions", "token_hash"]]) {
      const info = snapshot.tables.find(entry => entry.source === `federation_${suffix}`).source_info;
      assert.equal(info.unique_duplicate_groups, "0");
      assert.deepEqual(info.required_unique_index, { name: `downtown_${suffix}_${column}`, columns: [column] });
      assert.ok(info.data_digest);
    }
    assert.equal(payload_hmac(await database_snapshot(sql)), before, "Inspector must not create the repair indexes");
    const auth_before = payload_hmac(await table_payload(sql, "federation"));
    const security_before = await security_catalog(sql);
    const plan = await plan_identity_migration(sql, migration_options);
    assert.equal(plan.before.fingerprint, snapshot.fingerprint);
    assert.equal(plan.operations.filter(operation => operation.kind === "create-unique-index").length, 2);
    assert.equal((await apply_identity_migration(sql, plan, execution_options(plan))).status, "applied");
    assert.equal((await verify_identity_migration(sql, plan, { fingerprint_key })).status, "verified");
    const applied = await inspect_identity_database(sql, migration_options);
    for (const [suffix, column] of [["administrators", "admin_id"], ["admin_sessions", "token_hash"]]) {
      const info = applied.tables.find(entry => entry.target === `downtown_${suffix}`).target_info;
      const index = info.indexes.find(index => index.name === `downtown_${suffix}_${column}`);
      assert.ok(index?.is_unique && index.is_valid && index.is_ready && index.is_live);
      assert.deepEqual(index.columns, [column]);
      assert.equal(info.required_unique_index, undefined, "Applied table must satisfy the actual declaration");
    }
    await assert.rejects(sql.unsafe("UPDATE downtown_admin_sessions SET token_hash = 'fixture_duplicate_rejected'"), error => error.code === "23505");
    assert.equal(payload_hmac(await table_payload(sql, "downtown")), auth_before);
    assert.deepEqual(await security_catalog(sql), security_before);
    assert.equal((await rollback_identity_migration(sql, plan, execution_options(plan, "rollback"))).status, "rolled-back");
    const restored = await inspect_identity_database(sql, migration_options);
    assert.equal(restored.fingerprint, snapshot.fingerprint, "Reverse must drop only repair indexes and restore the exact prior fingerprint");
    assert.deepEqual(await security_catalog(sql), security_before);
  });
});

/** No duplicate value or raw credential may escape the aggregate-only inventory. */
test("missing unique repairs refuse duplicate groups and target-name collisions", async () => {
  for (const collision of [false, true]) await with_fixture(async ({ sql }) => {
    await sql.unsafe("DROP INDEX federation_admin_sessions_token_hash");
    if (collision) await sql.unsafe("CREATE TABLE downtown_admin_sessions_token_hash (id text)");
    else await sql.unsafe("UPDATE federation_admin_sessions SET token_hash = 'fixture_duplicate_private_value'");
    const before = payload_hmac(await database_snapshot(sql));
    const snapshot = await inspect_identity_database(sql, migration_options);
    const info = snapshot.tables.find(entry => entry.source === "federation_admin_sessions").source_info;
    assert.equal(info.unique_duplicate_groups, collision ? "0" : "1");
    assert.equal(info.required_unique_index, undefined);
    assert.ok(snapshot.blockers.some(item => item.code === (collision ? "index_name_collision" : "required_unique_index_duplicates")));
    assert.equal(JSON.stringify(snapshot).includes("fixture_duplicate_private_value"), false);
    await assert.rejects(plan_identity_migration(sql, migration_options), /blocker|inspection/i);
    assert.equal(payload_hmac(await database_snapshot(sql)), before);
  });
});

/** Capture RLS and raw ACL catalogs by stable OID, independent of approved renames. */
async function security_catalog(sql) {
  const names = ["env", ...table_suffixes.flatMap(suffix => [`federation_${suffix}`, `downtown_${suffix}`])];
  return sql.unsafe(`SELECT c.oid::text AS oid, c.relowner::text AS owner_oid,
    c.relrowsecurity AS rls, c.relforcerowsecurity AS force_rls, c.relacl::text AS acl,
    row_security_active(c.oid) AS row_security_active,
    ARRAY(SELECT a.attacl::text FROM pg_attribute a WHERE a.attrelid=c.oid
      AND a.attnum>0 AND NOT a.attisdropped ORDER BY a.attnum) AS column_acls,
    ARRAY(SELECT p.oid::text FROM pg_policy p WHERE p.polrelid=c.oid ORDER BY p.oid) AS policies
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relname=ANY($1::text[]) ORDER BY c.oid`, [names]);
}

/** Full local lifecycle with enabled RLS, using real current-role catalog flags. */
test("policy-free RLS preserves flags, ACLs and every row through apply/verify/rollback for explicit bypass roles", async () => {
  for (const role_kind of ["superuser", "bypassrls"]) await with_fixture(async ({ sql }) => {
    await sql.unsafe("CREATE ROLE fixture_reader NOSUPERUSER NOBYPASSRLS");
    for (const name of ["env", ...table_suffixes.map(suffix => `federation_${suffix}`)]) {
      await sql.unsafe(`ALTER TABLE "${name}" ENABLE ROW LEVEL SECURITY`);
      await sql.unsafe(`GRANT SELECT ON "${name}" TO fixture_reader`);
    }
    await sql.unsafe("GRANT SELECT (user_id) ON federation_user_sessions TO fixture_reader");
    if (role_kind === "bypassrls") {
      await sql.unsafe("CREATE ROLE fixture_bypass NOSUPERUSER BYPASSRLS");
      await sql.unsafe("GRANT USAGE, CREATE ON SCHEMA public TO fixture_bypass");
      await sql.unsafe("GRANT SELECT ON business_credentials TO fixture_bypass");
      for (const name of ["env", ...table_suffixes.map(suffix => `federation_${suffix}`)]) {
        await sql.unsafe(`ALTER TABLE "${name}" OWNER TO fixture_bypass`);
      }
      await sql.unsafe("SET ROLE fixture_bypass");
    }
    const before = await database_snapshot(sql);
    const catalog_before = await security_catalog(sql);
    assert.ok(catalog_before.every(row => row.rls && !row.force_rls && !row.row_security_active && !row.policies.length));
    const plan = await plan_identity_migration(sql, migration_options);
    assert.equal(plan.before.database_identity.rolsuper, role_kind === "superuser");
    assert.equal(plan.before.database_identity.rolbypassrls || plan.before.database_identity.rolsuper, true);
    assert.equal(plan.before.env.table_info.row_count, "5");
    assert.ok(plan.before.env.data_digest && plan.before.env.normalized_data_digest);
    assert.equal((await apply_identity_migration(sql, plan, execution_options(plan))).status, "applied");
    assert.equal((await verify_identity_migration(sql, plan, { fingerprint_key })).status, "verified");
    assert.deepEqual(await security_catalog(sql), catalog_before, "Rename must preserve RLS, ownership and table/column ACLs");
    assert.equal(payload_hmac(await table_payload(sql, "downtown")), payload_hmac(Object.fromEntries(table_suffixes.map(suffix => [suffix, before.payload[`federation_${suffix}`]]))));
    const expected_env = before.payload.env.map(row => ({ ...row, key: row.key.replace(/^DOWNCITY_FEDERATION_/, "DOWNCITY_DOWNTOWN_") })).sort((left, right) => left.key.localeCompare(right.key));
    assert.equal(payload_hmac(await sql.unsafe("SELECT * FROM env ORDER BY 1")), payload_hmac(expected_env));
    assert.equal((await rollback_identity_migration(sql, plan, execution_options(plan, "rollback"))).status, "rolled-back");
    assert.deepEqual(await security_catalog(sql), catalog_before);
    const restored = await database_snapshot(sql);
    delete restored.payload.downcity_identity_migrations;
    restored.columns = restored.columns.filter(row => row.table_name !== "downcity_identity_migrations");
    restored.indexes = restored.indexes.filter(row => row.tablename !== "downcity_identity_migrations");
    assert.equal(payload_hmac(restored), payload_hmac(before), "Only the authenticated audit receipt may remain");
  });
});

/** Owner-only bypass and filtered reads cannot establish a complete RLS digest. */
test("RLS refuses roles without explicit bypass, including owners with inactive effective row security", async () => {
  for (const is_owner of [false, true]) await with_fixture(async ({ sql }) => {
    await sql.unsafe("CREATE ROLE fixture_restricted NOSUPERUSER NOBYPASSRLS");
    await sql.unsafe("GRANT USAGE ON SCHEMA public TO fixture_restricted");
    await sql.unsafe("GRANT SELECT ON ALL TABLES IN SCHEMA public TO fixture_restricted");
    for (const name of ["env", ...table_suffixes.map(suffix => `federation_${suffix}`)]) {
      await sql.unsafe(`ALTER TABLE "${name}" ENABLE ROW LEVEL SECURITY`);
      if (is_owner) await sql.unsafe(`ALTER TABLE "${name}" OWNER TO fixture_restricted`);
    }
    await sql.unsafe("SET ROLE fixture_restricted");
    const snapshot = await inspect_identity_database(sql, migration_options);
    assert.equal(snapshot.database_identity.rolsuper, false);
    assert.equal(snapshot.database_identity.rolbypassrls, false);
    for (const info of [snapshot.env.table_info, ...snapshot.tables.map(entry => entry.source_info)]) {
      assert.equal(info.row_security_active, !is_owner);
      assert.equal(info.data_digest, null, "No incomplete or owner-only RLS digest may be emitted");
    }
    assert.equal(snapshot.env.normalized_data_digest, null);
    assert.equal(snapshot.blockers.filter(item => item.code === "row_security").length, 6);
    await assert.rejects(plan_identity_migration(sql, migration_options), /blocker|inspection/i);
  });
});

/** Security-catalog changes must invalidate signed plans before migration writes. */
test("RLS flags, policies, ACLs and explicit role capabilities participate in the reviewed fingerprint", async () => {
  for (const statement of [
    "ALTER TABLE federation_auth_keys ENABLE ROW LEVEL SECURITY",
    "ALTER TABLE federation_auth_keys FORCE ROW LEVEL SECURITY",
    "CREATE POLICY fixture_policy ON federation_auth_keys USING (true)",
    "GRANT SELECT ON federation_auth_keys TO PUBLIC",
    "GRANT SELECT (key_id) ON federation_auth_keys TO PUBLIC",
    "ALTER ROLE postgres BYPASSRLS",
  ]) await with_fixture(async ({ sql }) => {
    // Ensure the last mutation changes a flag even on PGlite builds with BYPASSRLS.
    await sql.unsafe("ALTER ROLE postgres NOBYPASSRLS");
    const plan = await plan_identity_migration(sql, migration_options);
    await sql.unsafe(statement);
    const changed = await inspect_identity_database(sql, migration_options);
    assert.notEqual(changed.fingerprint, plan.before.fingerprint);
    const before_apply = payload_hmac(await database_snapshot(sql));
    await assert.rejects(apply_identity_migration(sql, plan, execution_options(plan)), /changed|fingerprint|blocker/i);
    assert.equal(payload_hmac(await database_snapshot(sql)), before_apply);
  });
});

/** Signed plans cannot be edited or reused with another HMAC key or consent. */
test("tampered plans, wrong keys and missing explicit execution gates refuse writes", async () => {
  await with_fixture(async ({ sql }) => {
    const plan = await plan_identity_migration(sql, migration_options);
    const before = payload_hmac(await database_snapshot(sql));
    const tampered = structuredClone(plan);
    tampered.operations[0].target = "fixture_injected_target";
    await assert.rejects(apply_identity_migration(sql, tampered, execution_options(plan)), /signature|artifact/i);
    for (const override of [
      { fingerprint_key: randomBytes(32) }, { confirm: "apply:wrong" }, { maintenance_confirmed: false }, { backup_reference: "" },
    ]) await assert.rejects(apply_identity_migration(sql, plan, { ...execution_options(plan), ...override }));
    assert.equal(payload_hmac(await database_snapshot(sql)), before);
  });
});

/** Reverse DDL must recover original data, column definitions and index names. */
test("rollback restores exact protected pre-state and refuses a repeated rollback", async () => {
  await with_fixture(async ({ sql }) => {
    const before = await database_snapshot(sql);
    const plan = await plan_identity_migration(sql, migration_options);
    await apply_identity_migration(sql, plan, execution_options(plan));
    assert.equal((await rollback_identity_migration(sql, plan, execution_options(plan, "rollback"))).status, "rolled-back");
    const restored = await database_snapshot(sql);
    delete restored.payload.downcity_identity_migrations;
    restored.columns = restored.columns.filter((row) => row.table_name !== "downcity_identity_migrations");
    restored.indexes = restored.indexes.filter((row) => row.tablename !== "downcity_identity_migrations");
    assert.equal(payload_hmac(restored), payload_hmac(before), "Only the authenticated audit receipt may remain");
    await assert.rejects(rollback_identity_migration(sql, plan, execution_options(plan, "rollback")), /receipt|applied/i);
    await assert.rejects(apply_identity_migration(sql, plan, execution_options(plan)), /rolled.back|review/i);
  });
});

/** No reverse migration may discard subsequent credential changes or revoke facts. */
test("post-migration auth/env mutations block rollback, repeated apply and verify", async () => {
  for (const statement of [
    "UPDATE downtown_user_sessions SET revoked = 1 WHERE revoked = 0",
    "UPDATE downtown_administrators SET failed_attempts = '4'",
    "UPDATE env SET value = 'changed' WHERE key = 'DOWNCITY_DOWNTOWN_ID'",
    "UPDATE env SET value = 'changed' WHERE key = 'BETTER_AUTH_SECRET'",
  ]) await with_fixture(async ({ sql }) => {
    const plan = await plan_identity_migration(sql, migration_options);
    await apply_identity_migration(sql, plan, execution_options(plan));
    await sql.unsafe(statement);
    const changed = payload_hmac(await database_snapshot(sql));
    await assert.rejects(rollback_identity_migration(sql, plan, execution_options(plan, "rollback")), /changed|rollback refused/i);
    await assert.rejects(apply_identity_migration(sql, plan, execution_options(plan)), /changed/i);
    await assert.rejects(verify_identity_migration(sql, plan, { fingerprint_key }), /changed/i);
    assert.equal(payload_hmac(await database_snapshot(sql)), changed);
  });
});
