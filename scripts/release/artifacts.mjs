/**
 * @file Pack, audit and revalidate the exact npm artifacts passed between release jobs.
 * Builds run only during preparation; publishing never rebuilds or executes package lifecycles.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, lstatSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { dependency_fields, repository_url, workspace_root } from "./plan.mjs";

/** Return every unresolved workspace dependency, including development and peer fields. */
export function find_workspace_dependencies(manifest) {
  return dependency_fields.flatMap((field_name) => Object.entries(manifest[field_name] ?? {})
    .filter(([, range]) => String(range).startsWith("workspace:"))
    .map(([name, range]) => `${field_name}.${name}=${range}`));
}

/** Validate manifest identity, provenance repository and versions of all internal dependencies. */
export function assert_publishable_manifest(manifest, item, plan) {
  assert.equal(manifest.name, item.name, "Tarball package name mismatch");
  assert.equal(manifest.version, item.version, "Tarball package version mismatch");
  assert.notEqual(manifest.private, true, "Private packages cannot be published");
  assert.deepEqual(find_workspace_dependencies(manifest), [], "发布内容仍包含 workspace 依赖");
  assert.equal(manifest.repository?.type, "git");
  assert.equal(manifest.repository?.url, repository_url, "Provenance repository mismatch");
  assert.equal(manifest.repository?.directory, item.path, "Provenance package directory mismatch");
  const versions = new Map(plan.map((entry) => [entry.name, entry.version]));
  for (const field_name of dependency_fields) {
    for (const [name, range] of Object.entries(manifest[field_name] ?? {})) {
      if (!versions.has(name)) continue;
      assert.ok(["", "^", "~"].some((prefix) => range === prefix + versions.get(name)), `${item.name}: unexpected release dependency ${name}=${range}`);
    }
  }
}

/** Flatten concrete entry point strings from nested conditional exports. */
function collect_entries(value) {
  if (typeof value === "string") return [value];
  if (!value || typeof value !== "object") return [];
  return Object.values(value).flatMap(collect_entries);
}

/** Inspect files and entry points without extracting untrusted archive paths into the filesystem. */
export function audit_tarball(tarball_path, item, plan) {
  assert.ok(lstatSync(tarball_path).isFile(), "Release tarball must be a regular file");
  const manifest = JSON.parse(execFileSync("tar", ["-xOf", tarball_path, "package/package.json"], {
    encoding: "utf8", maxBuffer: 4 * 1024 * 1024,
  }));
  assert_publishable_manifest(manifest, item, plan);
  const files = execFileSync("tar", ["-tzf", tarball_path], {
    encoding: "utf8", maxBuffer: 32 * 1024 * 1024,
  }).trim().split("\n");
  assert.ok(files.length > 1, `${item.name}: empty package`);
  for (const file_name of files) {
    assert.ok(file_name.startsWith("package/") && !file_name.split("/").includes(".."), "Unsafe archive path");
    assert.ok(!/(^|\/)(\.env(?:\..*)?|\.npmrc|package\.json\.backup|id_rsa|id_ed25519)$/.test(file_name), `${item.name}: private configuration in archive`);
  }
  if (item.name === 'downcity' && item.path === 'packages/cli') {
    assert.ok(!manifest.dependencies?.commander && !files.some(file => file === 'package/bin/city/index.js' || file.startsWith('package/bin/city/command/') || file.startsWith('package/bin/city/tui/') || file.startsWith('package/bin/shared/tui/') || file.startsWith('package/bin/city/agent/tui/')), 'Unexpected CLI command runtime');
    for (const command of ['city', 'downcity']) {
      assert.equal(manifest.bin?.[command]?.replace(/^\.\//, ''), 'bin/native.js', `Wrong CLI entry: ${command}`);
    }
    for (const command of ['town', 'downtown']) {
      assert.equal(manifest.bin?.[command]?.replace(/^\.\//, ''), 'bin/downtown.js', `Wrong Downtown entry: ${command}`);
    }
    for (const module of ['shared/LaunchNative', 'shared/OperationPipe', 'city/NativeOperations', 'city/NativeResources', 'city/NativeTownStream', 'city/process/daemon/Host', 'downtown/index', 'downtown/tui/NativeTerminal']) {
      assert.ok(files.includes(`package/bin/${module}.js`), `Missing CLI runtime: ${module}`);
    }
    const modes = new Map(execFileSync('tar', ['-tvzf', tarball_path], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })
      .trim().split('\n').map(line => [line.trim().split(/\s+/).at(-1), line.slice(0, 10)]));
    for (const os of ['darwin', 'linux', 'win32']) for (const arch of ['arm64', 'x64']) {
      const binary = `package/bin/downcity-${os}-${arch}${os === 'win32' ? '.exe' : ''}`;
      assert.ok(files.includes(binary), `Missing native CLI: ${binary}`);
      if (os !== 'win32') assert.equal(modes.get(binary)?.[3], 'x', `Native CLI cannot execute: ${binary}`);
    }
  }
  const bins = typeof manifest.bin === "string" ? [manifest.bin] : Object.values(manifest.bin ?? {});
  const entries = [manifest.main, manifest.module, manifest.types, ...bins, ...collect_entries(manifest.exports)].filter(Boolean);
  assert.ok(entries.length > 0, `${item.name}: no declared entry points`);
  for (const entry of entries) {
    const archive_path = "package/" + entry.replace(/^\.\//, "");
    const pattern = new RegExp("^" + archive_path.split("*").map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".*") + "$");
    assert.ok(files.some((file_name) => pattern.test(file_name)), `${item.name}: missing entry ${entry}`);
  }
  const bytes = readFileSync(tarball_path);
  return { manifest, integrity: "sha512-" + createHash("sha512").update(bytes).digest("base64"), bytes: bytes.length, file_count: files.length };
}

/** Pack once with pnpm workspace rewriting, preserve source formatting and retain the audited bytes. */
export function pack_package(item, plan, output_dir, root_path = workspace_root) {
  const package_dir = path.join(root_path, item.path);
  const manifest_path = path.join(package_dir, "package.json");
  const source_text = readFileSync(manifest_path, "utf8");
  const pack_dir = mkdtempSync(path.join(tmpdir(), "downcity-release-pack-"));
  try {
    // prepare 已完成构建和类型检查。只让 pnpm 在归档内解析 workspace 版本，避免 npm 钩子二次构建或改写源码。
    execFileSync("pnpm", ["--config.ignore-scripts=true", "pack", "--json", "--pack-destination", pack_dir], {
      cwd: package_dir, stdio: ["ignore", "ignore", "inherit"],
    });
    const names = readdirSync(pack_dir).filter((name) => name.endsWith(".tgz"));
    assert.equal(names.length, 1, `${item.name}: expected one tarball`);
    const tarball_path = path.join(pack_dir, names[0]);
    const audit = audit_tarball(tarball_path, item, plan);
    copyFileSync(tarball_path, path.join(output_dir, names[0]));
    return { ...item, tarball: names[0], ...audit };
  } finally {
    rmSync(pack_dir, { recursive: true, force: true });
    assert.equal(readFileSync(manifest_path, "utf8"), source_text, `${item.name}: pack did not restore the source manifest`);
  }
}

/** Re-audit every downloaded artifact before any Registry write, rejecting incomplete bundles. */
export function validate_artifacts(release, artifacts_dir) {
  assert.ok(lstatSync(artifacts_dir).isDirectory(), "Artifacts must be a regular directory");
  const expected_files = ["release.json"];
  const names = new Set();
  for (const item of release.packages) {
    assert.equal(typeof item.tarball, "string");
    assert.ok(/^[A-Za-z0-9_.-]+\.tgz$/.test(item.tarball), "Invalid tarball filename");
    assert.ok(!names.has(item.tarball), "Duplicate tarball filename");
    names.add(item.tarball);
    expected_files.push(item.tarball);
    const audit = audit_tarball(path.join(artifacts_dir, item.tarball), item, release.packages);
    assert.equal(audit.integrity, item.integrity, `${item.name}: artifact integrity mismatch`);
    assert.deepEqual(audit.manifest, item.manifest, `${item.name}: artifact manifest mismatch`);
    assert.equal(audit.bytes, item.bytes);
    assert.equal(audit.file_count, item.file_count);
  }
  assert.deepEqual(readdirSync(artifacts_dir).sort(), expected_files.sort(), "Unexpected or missing release artifacts");
}
