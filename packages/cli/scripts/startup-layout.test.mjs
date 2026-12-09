/** CLI 子进程启动回归；旧布局只返回可操作提示，不初始化业务数据库或启动宿主。 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { fileURLToPath as file_url_to_path } from "node:url";

const cli = file_url_to_path(new URL("../bin/downcity.js", import.meta.url));

for (const locale of ["zh", "en"]) test(`裸 city 启动遇到旧布局时显示${locale}提示和退出码 5`, t => {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "city-startup-layout-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const task = path.join(root, "powers/task/tasks/a/task.md");
  fs.mkdirSync(path.dirname(task), { recursive: true });
  fs.writeFileSync(task, "synthetic task");
  const result = spawnSync(process.execPath, [cli], {
    encoding: "utf8", timeout: 15000, env: { ...process.env, DC_PLATFORM_ROOT: root, DC_CLI_LANG: locale },
  });
  assert.equal(result.error, undefined);
  assert.equal(result.status, 5);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /data_layout_migration_required/);
  assert.ok(result.stderr.includes(root));
  assert.match(result.stderr, /data-layout-migration/);
  assert.match(result.stderr, locale === "zh" ? /本地数据需要离线迁移/ : /Local data requires offline migration/);
  assert.doesNotMatch(result.stderr, /\n\s+at |ResourceError:|Node\.js v/);
  assert.equal(fs.readFileSync(task, "utf8"), "synthetic task");
  assert.equal(fs.existsSync(path.join(root, "downcity.db")), false);
  assert.equal(fs.existsSync(path.join(root, "runtimes")), false);
  for (const args of [["--help"], ["--version"]]) {
    const help = spawnSync(process.execPath, [cli, ...args], { encoding: "utf8", timeout: 15000, env: { ...process.env, DC_PLATFORM_ROOT: root } });
    assert.equal(help.status, 0, help.stderr);
    assert.equal(fs.existsSync(path.join(root, "downcity.db")), false);
  }
});

test("启动前置阶段的布局失败支持 JSON 输出", t => {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "city-startup-json-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, "powers/task/tasks"), { recursive: true });
  const result = spawnSync(process.execPath, [cli, "--json"], { encoding: "utf8", timeout: 15000, env: { ...process.env, DC_PLATFORM_ROOT: root } });
  assert.equal(result.status, 5);
  const payload = JSON.parse(result.stdout);
  assert.equal(payload.success, false);
  assert.equal(payload.error.code, "data_layout_migration_required");
  assert.equal(payload.error.details.root_path, root);
  assert.doesNotMatch(result.stderr, /ResourceError:|\n\s+at /);
});
