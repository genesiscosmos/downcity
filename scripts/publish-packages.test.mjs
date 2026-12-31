/**
 * @file Release boundary regressions: manifest topology, immutable artifacts, OIDC and Registry conflicts.
 * Tests never request an OIDC token or write to npm.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { resolve_publish_layers } from "./package-graph.mjs";
import { assert_oidc_environment, assert_publish_selection, build_publish_plan, read_package_manifest, repository_url, select_publish_packages } from "./release/plan.mjs";
import { audit_tarball, find_workspace_dependencies, validate_artifacts } from "./release/artifacts.mjs";
import { assert_existing_version_matches, preflight_existing_dependencies, preflight_publish_plan, read_registry_manifest, verify_publish_plan, verify_runtime_dependencies } from "./release/registry.mjs";

const example_item = { name: "@downcity/example", path: "packages/example", version: "1.2.3", integrity: "sha512-same", manifest: {} };

/** Return representative public metadata without invoking the Registry. */
function registry_fixture(item = example_item) {
  return { ...item.manifest, name: item.name, version: item.version, dist: { integrity: item.integrity, attestations: { provenance: {} } } };
}

/** Supply non-secret fixture context; this only exercises validation, never a publishing process. */
function oidc_fixture() {
  return {
    GITHUB_ACTIONS: "true", GITHUB_REPOSITORY: "genesiscosmos/downcity", GITHUB_REF: "refs/heads/main",
    GITHUB_EVENT_NAME: "workflow_dispatch", RUNNER_ENVIRONMENT: "github-hosted",
    GITHUB_WORKFLOW_REF: "genesiscosmos/downcity/.github/workflows/publish-packages.yml@refs/heads/main",
    GITHUB_SHA: "fixture-commit", GITHUB_RUN_ID: "1", ACTIONS_ID_TOKEN_REQUEST_URL: "https://example.invalid/oidc", ACTIONS_ID_TOKEN_REQUEST_TOKEN: "fixture",
  };
}

test("显式发布范围保持拓扑，拒绝空项、重复、未知及扩大产物范围", () => {
  const plan = [{ name: "@downcity/type" }, { name: "@downcity/downtown" }, { name: "@downcity/services" }];
  const selection = "@downcity/services, @downcity/downtown";
  const selected = [plan[1], plan[2]];
  assert.deepEqual(select_publish_packages(plan), plan);
  assert.deepEqual(select_publish_packages(plan, selection), selected);
  for (const invalid of ["@downcity/nope", "@downcity/type,", ",", "@downcity/type,@downcity/type", "all", "$(echo unsafe)"]) {
    assert.throws(() => select_publish_packages(plan, invalid));
  }
  const release = { packages: plan, publish_packages: selected.map((item) => item.name) };
  assert.deepEqual(assert_publish_selection(release, selection), selected);
  assert.throws(() => assert_publish_selection(release, ""), /scope differs/);
  assert.throws(() => assert_publish_selection({ ...release, publish_packages: [plan[1].name] }, selection), /scope differs/);
});

test("局部发布在上传前拒绝缺失范围外依赖，但不比对其重建 hash", async () => {
  const dependency = { ...example_item, name: "@downcity/type" };
  const selected = { ...example_item, manifest: { dependencies: { [dependency.name]: "^1.2.3" } } };
  const plan = [dependency, selected];
  await assert.rejects(preflight_existing_dependencies([selected], plan, async () => null), /Include unpublished dependency/);
  await assert.rejects(preflight_existing_dependencies([selected], plan, async () => ({ name: dependency.name, version: "1.2.2" })), /1.2.2/);
  await assert.rejects(preflight_existing_dependencies([selected], plan, async () => registry_fixture(dependency)), /no artifact/);
  const reads = [];
  await preflight_existing_dependencies([selected], plan, async (name, version) => {
    reads.push([name, version]);
    return { ...registry_fixture(dependency), dist: { integrity: "sha512-registry-build", tarball: "https://example.invalid/type.tgz" } };
  });
  assert.deepEqual(reads, [[dependency.name, dependency.version]]);
  await preflight_existing_dependencies(plan, plan, async () => { throw new Error("Selected dependencies must not require existing versions"); });
  // 未选依赖已在 preflight 确认；上传中只等待本批选中依赖的精确字节。
  await verify_runtime_dependencies(selected, [selected]);
});

test("Downtown 扩展包只声明宿主持有的 peer 运行时", () => {
  for (const package_path of ["packages/implementations/services", "packages/implementations/databases/d1", "packages/implementations/databases/postgresql", "packages/implementations/databases/sqlite"]) {
    const manifest = read_package_manifest(package_path);
    assert.equal(manifest.dependencies?.["@downcity/downtown"], undefined);
    assert.equal(manifest.peerDependencies?.["@downcity/downtown"], "workspace:^");
    assert.equal(manifest.devDependencies?.["@downcity/downtown"], "workspace:*");
  }
});

test("发布 manifest 会识别全部依赖字段中的 workspace 协议", () => {
  assert.deepEqual(find_workspace_dependencies({
    dependencies: { "@downcity/type": "workspace:*" }, optionalDependencies: { "@downcity/optional": "workspace:^" },
    peerDependencies: { "@downcity/peer": "^1.0.0" }, devDependencies: { "@downcity/dev": "workspace:~" },
  }), ["dependencies.@downcity/type=workspace:*", "optionalDependencies.@downcity/optional=workspace:^", "devDependencies.@downcity/dev=workspace:~"]);
});

test("发布只接受指定 main workflow 的 hosted OIDC 且拒绝 token 后备", () => {
  assert_oidc_environment(oidc_fixture());
  for (const overrides of [{ GITHUB_ACTIONS: "false" }, { GITHUB_REF: "refs/heads/feature" }, { RUNNER_ENVIRONMENT: "self-hosted" }, { GITHUB_WORKFLOW_REF: "other/workflow" }, { ACTIONS_ID_TOKEN_REQUEST_TOKEN: "" }, { NPM_TOKEN: "fixture" }, { NODE_AUTH_TOKEN: "fixture" }]) {
    assert.throws(() => assert_oidc_environment({ ...oidc_fixture(), ...overrides }));
  }
});

test("下载的 tarball 必须与审计清单匹配且不能夹带额外文件", () => {
  const directory = mkdtempSync(path.join(tmpdir(), "downcity-artifact-test-"));
  try {
    const source_dir = path.join(directory, "package");
    mkdirSync(source_dir);
    const manifest = { name: example_item.name, version: example_item.version, main: "index.js", repository: { type: "git", url: repository_url, directory: example_item.path } };
    writeFileSync(path.join(source_dir, "package.json"), JSON.stringify(manifest));
    writeFileSync(path.join(source_dir, "index.js"), "export const value = 1;\n");
    const tarball = "example.tgz";
    execFileSync("tar", ["-czf", path.join(directory, tarball), "package"], { cwd: directory });
    rmSync(source_dir, { recursive: true });
    const audit = audit_tarball(path.join(directory, tarball), example_item, [example_item]);
    const release = { packages: [{ ...example_item, tarball, ...audit }] };
    writeFileSync(path.join(directory, "release.json"), JSON.stringify(release));
    validate_artifacts(release, directory);
    writeFileSync(path.join(directory, "extra.txt"), "unexpected");
    assert.throws(() => validate_artifacts(release, directory), /Unexpected or missing/);
    rmSync(path.join(directory, "extra.txt"));
    appendFileSync(path.join(directory, tarball), "tampered");
    assert.throws(() => validate_artifacts(release, directory));
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test("完整发布图包含独立 Icons 与 SSH 且所有依赖先于使用者", () => {
  const plan = build_publish_plan();
  assert.ok(plan.some((item) => item.name === "@downcity/icons"));
  assert.ok(plan.some((item) => item.name === "@downcity/workspace-ssh"));
  const positions = new Map(plan.map((item, index) => [item.name, index]));
  for (const item of plan) {
    const manifest = read_package_manifest(item.path);
    for (const name of ["dependencies", "optionalDependencies", "peerDependencies"].flatMap((field_name) => Object.keys(manifest[field_name] ?? {}))) {
      if (positions.has(name)) assert.ok(positions.get(name) < positions.get(item.name));
    }
  }
});

test("上传前整批检查首次建包和已存在版本冲突", async () => {
  await assert.rejects(preflight_publish_plan([example_item], async () => null), /Bootstrap npm packages/);
  await assert.rejects(preflight_publish_plan([example_item], async (name, version) => version ? registry_fixture() : { "dist-tags": { latest: "1.2.2" } }), /existing version is not latest/);
  assert.deepEqual(await preflight_publish_plan([example_item], async (name, version) => version ? registry_fixture() : { "dist-tags": { latest: "1.2.3" } }), new Set([example_item.name]));
  await assert.rejects(preflight_publish_plan([example_item], async (name, version) => version ? { ...registry_fixture(), dist: { integrity: "sha512-other" } } : { "dist-tags": { latest: "1.2.2" } }), /tarball differs/);
  await assert.rejects(preflight_publish_plan([example_item], async (name, version) => version ? null : { "dist-tags": { latest: "1.2.4" } }), /latest backwards/);
  await assert.rejects(read_registry_manifest(example_item.name, example_item.version, async () => ({ status: 503, ok: false })), /HTTP 503/);
  assert.equal(await read_registry_manifest(example_item.name, example_item.version, async () => ({ status: 404, ok: false })), null);
});

test("全部 public packages 发布计划以 CLI 收尾并保留源版本", () => {
  const graph = resolve_publish_layers(process.cwd());
  const plan = build_publish_plan();
  const cli = select_publish_packages(plan, 'downcity');
  assert.equal(plan.length, graph.package_count + 7);
  assert.equal(cli.length, 7);
  assert.deepEqual(cli, plan.slice(-7));
  assert.ok(cli.slice(0, -1).every(item => item.name.startsWith('@downcity/cli-') && item.version === cli.at(-1).version));
  assert.equal(plan.at(-1).name, "downcity");
  for (const item of plan) assert.equal(item.version, read_package_manifest(item.path).version);
});

test("Registry 校验等待版本 latest 和 provenance 同时可见", async () => {
  let reads = 0;
  await verify_publish_plan([example_item], {
    attempts: 2, interval_ms: 0,
    read_manifest: async (name, version) => {
      if (version === "latest") return { version: example_item.version };
      reads += 1;
      return reads === 1 ? null : registry_fixture();
    }, wait: async () => {},
  });
  assert.equal(reads, 2);
});

test("Registry 校验拒绝 latest 或 provenance 不符合预期", async () => {
  for (const read_manifest of [
    async (name, version) => version === "latest" ? { version: "1.2.2" } : registry_fixture(),
    async (name, version) => version === "latest" ? { version: "1.2.3" } : { ...registry_fixture(), dist: { integrity: example_item.integrity } },
  ]) {
    await assert.rejects(verify_publish_plan([example_item], { attempts: 1, read_manifest }), /Registry verification timed out/);
  }
});

test("Registry 校验拒绝依赖清单被改变", async () => {
  await assert.rejects(verify_publish_plan([example_item], {
    attempts: 1,
    read_manifest: async (name, version) => version === "latest" ? { version: "1.2.3" } : { ...registry_fixture(), dependencies: { "@downcity/type": "workspace:*" } },
  }), /Registry dependencies mismatch/);
});

test("已发布版本只有在 tarball integrity 一致时才允许跳过", () => {
  assert.equal(assert_existing_version_matches(example_item, registry_fixture()), true);
  assert.equal(assert_existing_version_matches(example_item, null), false);
  assert.throws(() => assert_existing_version_matches(example_item, { ...registry_fixture(), dist: { integrity: "sha512-other" } }), /tarball differs/);
});
