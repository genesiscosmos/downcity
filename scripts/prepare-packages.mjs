/**
 * @file Build and audit the full public npm release without changing versions or publishing.
 * The output bundle contains exact tarballs and a source-bound release.json for the OIDC job.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build_publish_plan, read_package_manifest, read_source_identity, repository_name, select_publish_packages, workspace_root } from "./release/plan.mjs";
import { verify_cli } from './release/verify-cli.mjs';
import { pack_package, validate_artifacts } from "./release/artifacts.mjs";

/** Prepare all packages in manifest order, checking types before any tarball becomes publishable. */
export function prepare_packages(output_dir) {
  output_dir = path.resolve(output_dir);
  assert.ok(!existsSync(output_dir) || readdirSync(output_dir).length === 0, "Release output directory must be empty");
  const source = read_source_identity();
  if (process.env.GITHUB_ACTIONS === "true") assert.equal(source.source_dirty, false, "CI release source must be clean");
  const plan = build_publish_plan();
  const selected = select_publish_packages(plan, process.env.NPM_RELEASE_PACKAGES ?? "");
  console.log(`PUBLICATION SCOPE: ${selected.map((item) => item.name).join(", ")}`);
  // 平台包由同一份 CLI build 交叉编译，仍逐包独立审计。
  for (const item of plan) {
    if (item.path === 'packages/cli' && item.name !== 'downcity') continue;
    const manifest = read_package_manifest(item.path);
    assert.match(item.version, /^\d+\.\d+\.\d+$/, "latest releases require stable package versions");
    assert.ok(manifest.scripts?.build && manifest.scripts?.typecheck, `${item.name}: build and typecheck scripts are required`);
    console.log(`BUILD ${item.name}@${item.version}`);
    execFileSync("pnpm", ["run", "build"], { cwd: path.join(workspace_root, item.path), stdio: "inherit" });
    execFileSync("pnpm", ["run", "typecheck"], { cwd: path.join(workspace_root, item.path), stdio: "inherit" });
  }
  mkdirSync(output_dir, { recursive: true });
  const release = {
    format_version: 1,
    repository: repository_name,
    ...source,
    github_run_id: process.env.GITHUB_RUN_ID ?? null,
    prepared_at: new Date().toISOString(),
    publish_packages: selected.map((item) => item.name),
    packages: [],
  };
  for (const item of plan) {
    console.log(`AUDIT ${item.name}@${item.version}`);
    release.packages.push(pack_package(item, plan, output_dir));
  }
  assert.deepEqual(build_publish_plan(), plan, "Package versions changed during preparation");
  if (process.env.GITHUB_ACTIONS === "true") assert.deepEqual(read_source_identity(), source, "Source changed during preparation");
  writeFileSync(path.join(output_dir, "release.json"), JSON.stringify(release, null, 2) + "\n");
  validate_artifacts(release, output_dir);
  verify_cli(release.packages, output_dir);
  console.log(`Prepared ${release.packages.length} audited packages in ${output_dir}`);
  return release;
}

/** Require an explicit output location so release artifacts cannot silently pollute package contents. */
function main() {
  const args = process.argv.slice(2).filter((value) => value !== "--");
  assert.ok(args.length === 2 && args[0] === "--output-dir" && args[1], "Usage: pnpm packages:prepare -- --output-dir <empty-directory>");
  prepare_packages(args[1]);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
