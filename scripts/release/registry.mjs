/**
 * @file Read-only npm Registry preflight and propagation checks for immutable release artifacts.
 * A missing version is distinct from a transport/authorization error; failed uploads are never retried here.
 */
import assert from "node:assert/strict";
import { dependency_fields } from "./plan.mjs";

const registry_url = "https://registry.npmjs.org/";

/** Fetch public metadata without credentials; only HTTP 404 means the package/version is absent. */
export async function read_registry_manifest(package_name, version, fetch_impl = fetch) {
  const url = registry_url + encodeURIComponent(package_name) + (version ? "/" + encodeURIComponent(version) : "");
  const response = await fetch_impl(url, {
    headers: { "cache-control": "no-cache" }, signal: AbortSignal.timeout(30_000),
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Registry ${package_name}${version ? "@" + version : ""}: HTTP ${response.status}`);
  return response.json();
}

/** An existing immutable version may be skipped only when its bytes and dependency metadata match. */
export function assert_existing_version_matches(item, remote) {
  if (!remote) return false;
  assert.equal(remote.name, item.name);
  assert.equal(remote.version, item.version);
  assert.equal(remote.dist?.integrity, item.integrity, `${item.name}@${item.version}: current tarball differs; choose an unpublished version`);
  for (const field_name of dependency_fields) {
    assert.deepEqual(remote[field_name] ?? {}, item.manifest[field_name] ?? {}, `${item.name}: Registry ${field_name} mismatch`);
  }
  return true;
}

/** Return whether a stable latest tag is newer than the intended stable release. */
function is_newer_version(latest, target) {
  if (!/^\d+\.\d+\.\d+$/.test(latest ?? "")) return false;
  const latest_parts = latest.split(".").map(Number);
  const target_parts = target.split(".").map(Number);
  for (let index = 0; index < 3; index += 1) {
    if (latest_parts[index] !== target_parts[index]) return latest_parts[index] > target_parts[index];
  }
  return false;
}

/** Preflight the entire batch before any write, including first-package bootstrap and all version conflicts. */
export async function preflight_publish_plan(plan, read_manifest = read_registry_manifest) {
  const states = await Promise.all(plan.map(async (item) => ({
    item,
    package_metadata: await read_manifest(item.name),
    existing: await read_manifest(item.name, item.version),
  })));
  const missing = states.filter((state) => !state.package_metadata).map((state) => state.item.name);
  assert.equal(missing.length, 0, `Bootstrap npm packages before configuring Trusted Publishing: ${missing.join(", ")}. See docs/npm-publishing.md`);
  const existing_names = new Set();
  for (const { item, package_metadata, existing } of states) {
    assert.ok(!is_newer_version(package_metadata["dist-tags"]?.latest, item.version), `${item.name}: refusing to move latest backwards`);
    if (assert_existing_version_matches(item, existing)) {
      assert.equal(package_metadata["dist-tags"]?.latest, item.version, `${item.name}@${item.version}: existing version is not latest; inspect Registry propagation and tags before retrying`);
      assert.ok(existing.dist?.attestations?.provenance, `${item.name}@${item.version}: existing version lacks npm provenance`);
      existing_names.add(item.name);
    }
  }
  return existing_names;
}

/** Poll exact versions, hashes and optional latest/provenance; never publish while waiting for propagation. */
export async function verify_publish_plan(plan, options = {}) {
  if (plan.length === 0) return;
  const attempts = options.attempts ?? 120;
  const interval_ms = options.interval_ms ?? 5_000;
  const require_latest = options.require_latest ?? true;
  const require_provenance = options.require_provenance ?? true;
  const read_manifest = options.read_manifest ?? read_registry_manifest;
  const wait = options.wait ?? ((duration_ms) => new Promise((resolve) => setTimeout(resolve, duration_ms)));
  let pending = [...plan];
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const states = await Promise.all(pending.map(async (item) => ({
      item,
      remote: await read_manifest(item.name, item.version),
      latest: require_latest ? await read_manifest(item.name, "latest") : null,
    })));
    pending = states.flatMap(({ item, remote, latest }) => {
      if (!remote) return [item];
      assert_existing_version_matches(item, remote);
      if (require_latest && latest?.version !== item.version) return [item];
      if (require_provenance && !remote.dist?.attestations?.provenance) return [item];
      return [];
    });
    if (pending.length === 0) return;
    if (attempt < attempts) {
      console.log(`Waiting for npm Registry (${attempt}/${attempts}): ${pending.map((item) => `${item.name}@${item.version}`).join(", ")}`);
      await wait(interval_ms);
    }
  }
  throw new Error(`Registry verification timed out; inspect existing uploads before retrying: ${pending.map((item) => `${item.name}@${item.version}`).join(", ")}`);
}

/** 上传前确认范围外的内部运行依赖已存在；它们使用 Registry 产物，不与本轮重建字节比较。 */
export async function preflight_existing_dependencies(selected, plan, read_manifest = read_registry_manifest) {
  const selected_names = new Set(selected.map((item) => item.name));
  const dependency_names = new Set(selected.flatMap((item) => runtime_dependency_names(item)));
  const dependencies = plan.filter((item) => dependency_names.has(item.name) && !selected_names.has(item.name));
  await Promise.all(dependencies.map(async (item) => {
    const remote = await read_manifest(item.name, item.version);
    assert.ok(remote, `Include unpublished dependency in release scope: ${item.name}@${item.version}`);
    assert.equal(remote.name, item.name);
    assert.equal(remote.version, item.version);
    assert.ok(remote.dist?.integrity && remote.dist?.tarball, `Registry dependency has no artifact: ${item.name}@${item.version}`);
  }));
}

/** 读取产物的直接内部运行依赖名称，不把开发依赖作为上传顺序。 */
function runtime_dependency_names(item) {
  return ["dependencies", "optionalDependencies", "peerDependencies"]
    .flatMap((field_name) => Object.keys(item.manifest[field_name] ?? {}));
}

/** Wait for this artifact's selected internal runtime dependencies before exposing a dependent release. */
export async function verify_runtime_dependencies(item, plan) {
  const names = new Set(runtime_dependency_names(item));
  const dependencies = plan.filter((entry) => names.has(entry.name));
  await verify_publish_plan(dependencies, { require_latest: false, require_provenance: false });
}
