/**
 * @file Publish source-bound npm artifacts exclusively through GitHub Actions OIDC.
 * All artifacts and Registry conflicts are checked before writes; uploads use provenance and no lifecycle scripts.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { assert_oidc_environment, assert_publish_selection, assert_release_identity, workspace_root } from "./release/plan.mjs";
import { validate_artifacts } from "./release/artifacts.mjs";
import { preflight_existing_dependencies, preflight_publish_plan, verify_publish_plan, verify_runtime_dependencies } from "./release/registry.mjs";

/** Upload a fully prepared bundle and persist partial outcomes before each irreversible request. */
export async function publish_packages(artifacts_dir) {
  assert_oidc_environment();
  artifacts_dir = path.resolve(artifacts_dir);
  const release = JSON.parse(readFileSync(path.join(artifacts_dir, "release.json"), "utf8"));
  assert_release_identity(release);
  validate_artifacts(release, artifacts_dir);
  const selected = assert_publish_selection(release, process.env.NPM_RELEASE_PACKAGES ?? "");
  const temporary = mkdtempSync(path.join(tmpdir(), "downcity-oidc-publish-"));
  const results = { source_sha: release.source_sha, publish_packages: release.publish_packages, status: "preflight", packages: [] };
  const result_path = path.join(process.env.RUNNER_TEMP ?? tmpdir(), "npm-publish-results.json");
  const save_results = () => writeFileSync(result_path, JSON.stringify(results, null, 2) + "\n");
  save_results();
  try {
    const project_config = path.join(workspace_root, ".npmrc");
    if (existsSync(project_config)) {
      assert.ok(!/^\s*[^#;\n=]*(?:_auth(?:Token)?|_password|username)\s*=/im.test(readFileSync(project_config, "utf8")), "Project npm credentials are not allowed");
    }
    const user_config = path.join(temporary, "user.npmrc");
    const global_config = path.join(temporary, "global.npmrc");
    writeFileSync(user_config, "registry=https://registry.npmjs.org/\n", { mode: 0o600 });
    writeFileSync(global_config, "", { mode: 0o600 });
    const npm_env = {
      ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^npm_config_/i.test(key))),
      NPM_CONFIG_USERCONFIG: user_config,
      NPM_CONFIG_GLOBALCONFIG: global_config,
      NPM_CONFIG_CACHE: path.join(temporary, "cache"),
    };
    const existing_names = await preflight_publish_plan(selected);
    await preflight_existing_dependencies(selected, release.packages);
    results.status = "publishing";
    save_results();
    for (const item of selected) {
      const record = { name: item.name, version: item.version, integrity: item.integrity, status: existing_names.has(item.name) ? "existing-identical" : "waiting-dependencies" };
      results.packages.push(record);
      save_results();
      if (existing_names.has(item.name)) continue;
      await verify_runtime_dependencies(item, selected);
      record.status = "uploading";
      save_results();
      console.log(`PUBLISH ${item.name}@${item.version}`);
      execFileSync("npm", ["publish", path.join(artifacts_dir, item.tarball), "--access", "public", "--tag", "latest", "--provenance", "--ignore-scripts", "--registry", "https://registry.npmjs.org/", "--loglevel", "error"], {
        cwd: workspace_root, env: npm_env, stdio: "inherit",
      });
      record.status = "uploaded-awaiting-registry";
      save_results();
    }
    await verify_publish_plan(selected);
    for (const record of results.packages) record.status = "verified";
    results.status = "verified";
    console.log(`Verified ${results.packages.length} npm versions, latest tags, dependencies, hashes and provenance records`);
  } catch (error) {
    results.status = "failed";
    results.error = error.message;
    throw error;
  } finally {
    save_results();
    rmSync(temporary, { recursive: true, force: true });
    if (process.env.GITHUB_STEP_SUMMARY) {
      const rows = results.packages.map((item) => `| ${item.name} | ${item.version} | ${item.status} |`).join("\n");
      appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## npm release: ${results.status}\n\nCommit: ${release.source_sha}\n\n| Package | Version | State |\n| --- | --- | --- |\n${rows}\n`);
    }
  }
}

/** The only publication entry point requires both an explicit artifact bundle and GitHub OIDC. */
async function main() {
  assert_oidc_environment();
  const args = process.argv.slice(2).filter((value) => value !== "--");
  assert.ok(args.length === 2 && args[0] === "--artifacts-dir" && args[1], "Usage: pnpm packages:publish -- --artifacts-dir <prepared-directory>");
  await publish_packages(args[1]);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1; });
}
