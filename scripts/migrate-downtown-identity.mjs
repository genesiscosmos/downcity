#!/usr/bin/env node
/**
 * @file Explicit operator CLI for the PostgreSQL identity naming migration.
 * Defaults to read-only inspection. Database credentials come only from a named
 * environment variable; a separate owner-only key signs plans and fingerprints.
 * No automatic dotenv loading, production discovery, Worker deployment or backup occurs.
 */
import assert from 'node:assert/strict';
import { constants, lstatSync, openSync, closeSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { inspect_identity_database } from './lib/downtown-identity-inspection.mjs';
import { plan_identity_migration, apply_identity_migration, verify_identity_migration, rollback_identity_migration } from './lib/downtown-identity-migration.mjs';

const help_text = `Usage: node scripts/migrate-downtown-identity.mjs [inspect|plan|apply|verify|rollback|init-key] [options]

Read-only inspect is the default. No Worker deployment or database bootstrap is performed.
  --project <directory>       project with installed @downcity/database-postgresql (required for DB actions)
  --url-env <name>            PostgreSQL connection environment name (default DOWNCITY_DATABASE_URL)
  --schema <name>             inspected schema (default public)
  --key-file <path>           separate private fingerprint/signing key; required for every action
  --output <path>             new JSON output file; existing files are never overwritten
  --plan <path>               signed plan file for apply, verify or rollback
  --event-trigger-review <path> exact-definition inventory of separately reviewed DDL hooks
  --backup-reference <id>     non-secret reference to an already verified recoverable backup
  --maintenance-confirmed    confirms all old/new writes, queues and schedules are stopped
  --confirm <action:digest>   apply:<before fingerprint> or rollback:<before fingerprint>
  --help                     show this help without reading credentials or connecting

init-key only creates a 32-byte mode-0600 local key. Keep it separate from plans and backups.
apply and rollback require --plan, --backup-reference, --maintenance-confirmed and --confirm.
A connection URL must never be passed in command arguments. Load it privately into --url-env.
`;

/** Parse a small strict option set; URL literals and implicit environment choices are disallowed. */
function parse_arguments(args) {
  const actions = new Set(['inspect', 'plan', 'apply', 'verify', 'rollback', 'init-key']);
  const options = { action: 'inspect', schema: 'public', url_env: 'DOWNCITY_DATABASE_URL' };
  let offset = 0;
  if (args[0] && !args[0].startsWith('--')) {
    assert.ok(actions.has(args[0]), 'Unknown migration action');
    options.action = args[0];
    offset = 1;
  }
  const flags = new Map([['--project', 'project'], ['--url-env', 'url_env'], ['--schema', 'schema'], ['--key-file', 'key_file'], ['--output', 'output'], ['--plan', 'plan_path'], ['--event-trigger-review', 'event_trigger_review'], ['--backup-reference', 'backup_reference'], ['--confirm', 'confirm']]);
  const seen = new Set();
  for (let index = offset; index < args.length; index++) {
    const argument = args[index];
    assert.ok(!seen.has(argument), 'Duplicate option');
    seen.add(argument);
    if (argument === '--help') { options.help = true; continue; }
    if (argument === '--maintenance-confirmed') { options.maintenance_confirmed = true; continue; }
    assert.ok(flags.has(argument), 'Unknown migration option');
    const value = args[++index];
    assert.ok(value && !value.startsWith('--'), 'Missing option value');
    options[flags.get(argument)] = value;
  }
  return options;
}

/** Exclusively create operator artifacts with restrictive permissions. */
function write_private_file(file_path, contents) {
  const descriptor = openSync(path.resolve(file_path), constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  try { writeFileSync(descriptor, contents); } finally { closeSync(descriptor); }
}

/** Read the key without following links, and reject ownership or permission mistakes. */
function read_private_key(file_path) {
  const resolved = path.resolve(file_path);
  const metadata = lstatSync(resolved);
  assert.ok(metadata.isFile() && !metadata.isSymbolicLink(), 'Fingerprint key must be a regular file');
  assert.equal(metadata.mode & 0o077, 0, 'Fingerprint key must be owner-only');
  if (process.getuid) assert.equal(metadata.uid, process.getuid(), 'Fingerprint key must be owned by the caller');
  const descriptor = openSync(resolved, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const key = readFileSync(descriptor);
    assert.equal(key.length, 32, 'Fingerprint key must contain exactly 32 bytes');
    return key;
  } finally { closeSync(descriptor); }
}

/** Resolve the existing project's postgres-js dependency rather than adding a release dependency. */
async function connect_database(options) {
  assert.ok(options.project, '--project is required');
  assert.match(options.url_env, /^[A-Za-z_][A-Za-z0-9_]*$/, 'Invalid connection environment variable name');
  const database_url = process.env[options.url_env];
  assert.ok(database_url, 'Connection environment variable is missing');
  let parsed;
  try { parsed = new URL(database_url); } catch { throw new Error('Connection environment variable is not a valid URL'); }
  assert.ok(['postgres:', 'postgresql:'].includes(parsed.protocol), 'PostgreSQL connection required');
  const project_require = createRequire(path.join(path.resolve(options.project), 'node_modules/@downcity/database-postgresql/package.json'));
  const { default: postgres } = await import(pathToFileURL(project_require.resolve('postgres')).href);
  return postgres(database_url, { max: 1, prepare: false, connect_timeout: 10, fetch_types: false, onnotice: () => {} });
}

/** Run one explicitly selected operation and close the dedicated connection on every path. */
export async function main(args = process.argv.slice(2)) {
  const options = parse_arguments(args);
  if (options.help) { console.log(help_text); return; }
  assert.ok(options.key_file, '--key-file is required');
  if (options.action === 'init-key') {
    assert.ok(!options.project && !options.plan_path && !options.confirm, 'init-key does not accept database operations');
    write_private_file(options.key_file, randomBytes(32));
    console.log('Created private fingerprint key; keep it separate from plans.');
    return;
  }
  const fingerprint_key = read_private_key(options.key_file);
  const protected_actions = ['apply', 'verify', 'rollback'];
  const plan = protected_actions.includes(options.action)
    ? JSON.parse(readFileSync(path.resolve(options.plan_path ?? ''), 'utf8')) : undefined;
  if (plan) assert.equal(plan.schema, options.schema, 'Explicit schema must match the reviewed plan');
  if (['apply', 'rollback'].includes(options.action)) {
    assert.ok(options.backup_reference && options.maintenance_confirmed && options.confirm, 'Write action requires backup reference, maintenance acknowledgement and fingerprint confirmation');
  }
  if (options.action === 'plan') assert.ok(options.output, 'plan requires --output to preserve its exact signed artifact');
  // Reserve the output before any database effect; an existing artifact must never
  // make a committed migration look like an operation that did not run.
  const output_descriptor = options.output
    ? openSync(path.resolve(options.output), constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600) : undefined;
  let sql;
  try {
    sql = await connect_database(options);
    const reviewed_event_triggers = options.event_trigger_review
      ? JSON.parse(readFileSync(path.resolve(options.event_trigger_review), 'utf8')) : [];
    assert.ok(Array.isArray(reviewed_event_triggers), 'DDL hook review must be an array');
    const settings = { ...options, fingerprint_key, reviewed_event_triggers };
    let result;
    if (options.action === 'inspect') result = await sql.begin('isolation level repeatable read read only', async transaction => {
      await transaction.unsafe("SET LOCAL statement_timeout = '30s'");
      return inspect_identity_database(transaction, settings);
    });
    else if (options.action === 'plan') result = await plan_identity_migration(sql, settings);
    else if (options.action === 'apply') result = await apply_identity_migration(sql, plan, settings);
    else if (options.action === 'verify') result = await verify_identity_migration(sql, plan, settings);
    else result = await rollback_identity_migration(sql, plan, settings);
    const json = JSON.stringify(result, null, 2) + '\n';
    if (options.output) {
      writeFileSync(output_descriptor, json);
      console.log(JSON.stringify({ status: result.status ?? (options.action === 'plan' ? 'planned' : 'inspected'), fingerprint: result.before?.fingerprint ?? result.fingerprint, blocker_count: result.blockers?.length }));
    } else console.log(json);
  } finally {
    try { await sql?.end({ timeout: 5 }); }
    finally { if (output_descriptor !== undefined) closeSync(output_descriptor); }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    // Never echo driver messages, connection URLs, query parameters, assertion diffs or stacks.
    if (error?.code === 'ERR_ASSERTION') console.error('Migration precondition rejected: ' + String(error.message).split('\n')[0]);
    else console.error(JSON.stringify({ error: 'Migration stopped; no raw database details are printed', code: /^[A-Z0-9_]{2,24}$/.test(error?.code ?? '') ? error.code : undefined }));
    process.exitCode = 1;
  });
}
