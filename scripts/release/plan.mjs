/**
 * @file npm release identity, manifest topology and GitHub OIDC execution boundary.
 * Package manifests define the entire release; no version mutation or token fallback is allowed.
 */
import { platform_package, platforms } from '../../go/targets.mjs';
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolve_publish_layers } from "../package-graph.mjs";

export const workspace_root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const repository_name = "genesiscosmos/downcity";
export const repository_url = `git+https://github.com/${repository_name}.git`;
export const dependency_fields = ["dependencies", "optionalDependencies", "peerDependencies", "devDependencies"];

/** Read one source package manifest relative to the standalone public repository. */
export function read_package_manifest(package_path, root_path = workspace_root) {
  return JSON.parse(readFileSync(path.join(root_path, package_path, "package.json"), "utf8"));
}

/** Resolve every public scoped package in dependency order, followed by the CLI. */
export function build_publish_plan(root_path = workspace_root) {
  const graph = resolve_publish_layers(root_path);
  const cli_path = "packages/cli";
  const cli = read_package_manifest(cli_path, root_path);
  assert.equal(cli.name, "downcity");
  assert.notEqual(cli.private, true);
  // 六个二进制归档与主包共用源码目录和版本；无需在工作区安装尚未发布的包。
  const binaries = platforms.map(target => ({ name: platform_package(target), path: cli_path, version: cli.version }));
  return [...graph.layers.flat(), ...binaries, { name: cli.name, path: cli_path, version: cli.version }];
}

/** 显式包名按依赖拓扑筛选；空输入发布全部，拒绝拼写错误、重复和空项。 */
export function select_publish_packages(plan, selection = "") {
  assert.equal(typeof selection, "string", "Release package selection must be a string");
  if (!selection.trim()) return plan;
  const names = selection.split(",").map((name) => name.trim());
  assert.ok(names.every(Boolean), "Release package selection contains an empty name");
  assert.equal(new Set(names).size, names.length, "Release package selection contains duplicates");
  for (const name of names) assert.ok(plan.some((item) => item.name === name), `Unknown release package: ${name}`);
  const selected = new Set(names);
  if (selected.has('downcity')) {
    for (const target of platforms) selected.add(platform_package(target));
  }
  return plan.filter(item => selected.has(item.name));
}

/** 将产物中的发布范围绑定到 workflow 输入；不能在 publish 阶段扩大范围。 */
export function assert_publish_selection(release, selection = "") {
  const selected = select_publish_packages(release.packages, selection);
  assert.deepEqual(release.publish_packages, selected.map((item) => item.name), "Artifact publication scope differs from workflow input");
  return selected;
}

/** Return immutable source identity and whether the release inputs differ from that commit. */
export function read_source_identity(root_path = workspace_root) {
  const source_sha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root_path, encoding: "utf8" }).trim();
  const status = execFileSync("git", ["status", "--porcelain", "--", "."], {
    cwd: root_path, encoding: "utf8",
  }).trim();
  return { source_sha, source_dirty: status !== "" };
}

/** Enforce the configured repository, main workflow and actual OIDC-capable hosted runner. */
export function assert_oidc_environment(env = process.env) {
  assert.equal(env.GITHUB_ACTIONS, "true", "Publishing requires GitHub Actions OIDC");
  assert.equal(env.GITHUB_REPOSITORY, repository_name, "Unexpected publishing repository");
  assert.equal(env.GITHUB_REF, "refs/heads/main", "Only main can publish");
  assert.equal(env.GITHUB_EVENT_NAME, "workflow_dispatch", "Publishing requires manual workflow dispatch");
  assert.equal(env.RUNNER_ENVIRONMENT, "github-hosted", "Publishing requires a GitHub-hosted runner");
  assert.equal(env.GITHUB_WORKFLOW_REF, `${repository_name}/.github/workflows/publish-packages.yml@refs/heads/main`, "Unexpected publishing workflow");
  for (const key of ["ACTIONS_ID_TOKEN_REQUEST_URL", "ACTIONS_ID_TOKEN_REQUEST_TOKEN", "GITHUB_RUN_ID", "GITHUB_SHA"]) {
    assert.ok(env[key], `Missing GitHub OIDC context: ${key}`);
  }
  for (const key of Object.keys(env)) {
    if (/^(?:node_auth_token|npm_token|npm_config_.*(?:token|auth|password))$/i.test(key)) {
      assert.ok(!env[key], "Publishing must not receive npm token credentials");
    }
  }
}

/** Bind downloaded artifacts to the same workflow run, clean source commit and manifest identities. */
export function assert_release_identity(release, env = process.env, root_path = workspace_root) {
  assert.equal(release.format_version, 1, "Unsupported release artifact format");
  assert.equal(release.repository, repository_name);
  assert.equal(release.source_dirty, false, "Dirty-source artifacts cannot be published");
  assert.equal(release.source_sha, env.GITHUB_SHA, "Artifact commit differs from workflow commit");
  assert.equal(release.github_run_id, env.GITHUB_RUN_ID, "Artifact belongs to another workflow run");
  const source = read_source_identity(root_path);
  assert.equal(source.source_sha, release.source_sha);
  assert.equal(source.source_dirty, false, "Publishing source must be clean");
  assert.deepEqual(release.packages.map(({ name, path: package_path, version }) => ({ name, path: package_path, version })), build_publish_plan(root_path), "Artifact plan differs from source manifests");
  assert_publish_selection(release, env.NPM_RELEASE_PACKAGES ?? "");
}
