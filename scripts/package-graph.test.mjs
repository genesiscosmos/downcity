/**
 * @file manifest 驱动 package graph 测试。
 */

import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";

import {
  resolve_package_build_order,
  resolve_package_path,
} from "./package-graph.mjs";

const workspace_root = path.resolve(import.meta.dirname, "..");

test("City 构建会自动补齐 Type、Downtown、Agent 与 SSH Workspace", () => {
  assert.deepEqual(
    resolve_package_build_order(workspace_root, ["city"]),
    ["type", "agent", "downtown", "workspace-ssh", "city"],
  );
});

test("CLI 构建闭包完全来自 manifest 运行时依赖", () => {
  assert.deepEqual(
    resolve_package_build_order(workspace_root, ["cli"]),
    [
      "type",
      "agent",
      "downtown",
      "sandbox-native",
      "ui",
      "workspace-ssh",
      "city",
      "powers",
      "cli",
    ],
  );
});

test("分组 package 与应用 package 都按 manifest 身份解析真实目录", () => {
  assert.equal(resolve_package_path(workspace_root, "database-d1"), "packages/implementations/databases/d1");
  assert.equal(resolve_package_path(workspace_root, "powers"), "packages/implementations/powers");
  assert.equal(resolve_package_path(workspace_root, "sandbox-microsandbox"), "packages/implementations/sandboxes/microsandbox");
  assert.equal(resolve_package_path(workspace_root, "services"), "packages/implementations/services");
  assert.equal(resolve_package_path(workspace_root, "workspace-cloudflare-computer"), "packages/implementations/workspaces/cloudflare-computer");
  assert.equal(resolve_package_path(workspace_root, "cli"), "packages/cli");
});
