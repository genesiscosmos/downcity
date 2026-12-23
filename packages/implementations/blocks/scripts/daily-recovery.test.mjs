/** 进程级日报恢复：每个场景独立建库，第二个进程只接管第一次的持久化目录。 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const fixture = fileURLToPath(new URL("./fixtures/daily-recovery.mjs", import.meta.url));
for (const point of ["after-handoff", "during-model", "before-submit", "after-insert", "during-send", "after-confirm", "after-turn"]) {
  test(`日报恢复与回执核对：${point}`, async t => {
    const root = await mkdtemp(join(tmpdir(), "daily-recovery-"));
    t.after(() => rm(root, { recursive: true, force: true }));
    for (const [mode, expected] of [[point, 71], ["recover", 0]]) {
      const result = spawnSync(process.execPath, [fixture, root, mode, point], { encoding: "utf8", timeout: 20_000 });
      if (result.error) throw result.error;
      assert.equal(result.status, expected, `${mode}: ${result.stdout.slice(-300)} ${result.stderr.slice(-1200)}`);
    }
  });
}
