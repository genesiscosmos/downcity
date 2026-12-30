/** Offline GitHub patrol: exercise the default registration, REST projection and the published module in City's isolated engine. */
import { fixture_downtown } from "../../../city/test/helpers/FixtureDowntown.mjs";
import { run_action } from "./run-action.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { Agent, City, LocalStorageProvider, Workspace } from "@downcity/city";
import { MockModelClient } from "../../../agent/scripts/ModelClientMock.mjs";
import { runInNewContext } from "node:vm";
import { create_builtin_block_registrations, GitHubBlock } from "../bin/index.js";
import { compile_worker_module } from "../../../city/bin/block/WorkerModule.js";
import { WorkerRuntime } from "../../../city/bin/block/projects/WorkerRuntime.js";
import { assert_readable } from "../../../city/bin/block/projects/BlockProjects.js";
import { project_actions } from "../../../city/bin/block/projects/ProjectActions.js";
import { hook_rule } from "../../../city/bin/hooks/HookStore.js";

const registration = create_builtin_block_registrations({ platform_root_path: process.cwd() })
  .find(entry => entry.block.name === "github");
const repo = "genesiscosmos/downcity";
const sha = "b".repeat(40);
const next = { link: '<https://api.github.com/repositories/42/pulls?page=2>; rel="next"' };
const pull = number => ({ number, state: "open", title: `PR ${number}`, body: "omit body",
  updated_at: new Date().toISOString(), requested_reviewers: [], head: { sha } });
const json = (body, headers = {}) => Response.json(body, { headers });

/** Every request must be supplied explicitly; never fall back to a network fetch. */
function mock_http(t, ...responses) {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push({ url, options });
    const response = responses.shift();
    if (!response) throw new Error("unexpected request");
    return response;
  });
  return calls;
}
async function list(input = { repo }, abort_signal = new AbortController().signal) {
  const result = await run_action(registration.block, "list_open_prs", { input, context: { abort_signal } });
  assert.equal(result.success, true);
  return result.data;
}

test("default Block, declared read and anonymous paginated REST request", async t => {
  assert.ok(registration.block instanceof GitHubBlock);
  assert_readable(registration.block, "list_open_prs");
  const calls = mock_http(t, json([pull(1)], next), json([pull(2)]));
  const result = await list();
  assert.equal(result.status, "complete");
  assert.equal(result.pages, 2);
  assert.deepEqual(result.prs.map(pr => pr.number), [1, 2]);
  assert.equal(result.prs[0].ci_failed, null);
  assert.equal(result.prs[0].url, `https://github.com/${repo}/pull/1`);
  assert.ok(!JSON.stringify(result).includes("omit body"));
  assert.equal(calls.length, 2);
  for (const [index, { url, options }] of calls.entries()) {
    assert.equal(url.origin + url.pathname, `https://api.github.com/repos/${repo}/pulls`);
    assert.equal(url.searchParams.get("state"), "open");
    assert.equal(url.searchParams.get("page"), String(index + 1));
    assert.equal(url.searchParams.get("per_page"), "100");
    assert.equal(options.method, "GET");
    assert.equal(options.redirect, "manual");
    assert.equal(options.credentials, "omit");
    assert.equal(new Headers(options.headers).has("authorization"), false);
  }
});

test("reject invalid repositories and extra options, propagate caller cancellation", async t => {
  const calls = mock_http(t);
  const root = await mkdtemp(join(tmpdir(), "github-input-"));
  const city = new City({ downtown: fixture_downtown(), name: "input", storage: new LocalStorageProvider(root), blocks: [new GitHubBlock()] }).host;
  t.after(async () => { await city.close(); await rm(root, { recursive: true, force: true }); });
  await city.blocks.settled();
  for (const input of [{ repo: "a/.." }, { repo: "a/%2f" }, { repo: "https://github.com/a/b" }, { repo, url: "other" }]) {
    const result = await city.block_runtime.run_action({
      block: "github", action: "list_open_prs", payload: input, site: { agent_id: "owner" },
    });
    assert.equal(result.success, false);
    assert.match(JSON.stringify(result), /Invalid payload for github\.list_open_prs/);
  }
  const cancelled = await run_action(registration.block, "list_open_prs", {
    input: { repo }, context: { abort_signal: AbortSignal.abort() },
  });
  assert.equal(cancelled.success, false);
  assert.match(cancelled.error, /abort|cancel/i);
  assert.equal(calls.length, 0);
});

test("failure, empty, missing page and invalid pagination cannot masquerade as one another", async t => {
  const calls = mock_http(t, new Response("private error", { status: 404 }), json([]),
    json([pull(1)], next), new Response(null, { status: 403, headers: { "x-ratelimit-remaining": "0" } }),
    json([pull(1)], { link: '<https://example.invalid/pulls?page=2>; rel="next"' }),
    json([pull(1)], next), json([pull(1)]), json([{}]));
  const failure = await list();
  assert.equal(failure.status, "failed");
  assert.deepEqual(failure.gap, { stage: "pulls", page: 1, reason: "http_error", http_status: 404 });
  assert.equal((await list()).status, "complete");
  const partial = await list();
  assert.equal(partial.status, "incomplete");
  assert.equal(partial.prs.length, 1);
  assert.deepEqual(partial.gap, { stage: "pulls", page: 2, reason: "rate_limited", http_status: 403 });
  assert.equal((await list()).gap.reason, "invalid_pagination");
  assert.equal((await list()).gap.reason, "duplicate_pr");
  assert.equal((await list()).gap.reason, "invalid_response");
  assert.equal(calls.length, 8);
});

test("CI uses distinct heads, latest checks across pages and reports missing check data", async t => {
  const calls = mock_http(t, json([pull(1), pull(2)]), json({ state: "success" }),
    json({ total_count: 2, check_runs: [{ id: 1, conclusion: "success" }] }, next),
    json({ total_count: 2, check_runs: [{ id: 2, conclusion: "failure" }] }),
    json([pull(1)]), json({ state: "pending" }), json({ total_count: 1, check_runs: [] }));
  const complete = await list({ repo, include_ci: true });
  assert.deepEqual(complete.prs.map(pr => pr.ci_failed), [true, true]);
  assert.equal(calls.length, 4);
  assert.equal(calls[1].url.pathname, `/repos/${repo}/commits/${sha}/status`);
  assert.equal(calls[3].url.searchParams.get("filter"), "latest");
  const partial = await list({ repo, include_ci: true });
  assert.equal(partial.status, "incomplete");
  assert.equal(partial.prs[0].ci_failed, null);
  assert.deepEqual(partial.gap, { stage: "ci", number: 1, reason: "missing_checks" });
});

test("published preview, installation and Hook: done for empty and gap; ask only with minimal candidates", async t => {
  const doc = readFileSync(registration.readme, "utf8");
  const snippet = doc.split("```js\n")[1].split("```")[0];
  const args = structuredClone(runInNewContext(`${snippet}\n({ preview, install, hook: save_hook({ block: project.name, version: 'a'.repeat(64) }) })`));
  const actions = project_actions({}, () => { throw new Error("no live owner"); });
  const preview = actions["blocks.preview"].input_schema.zod.parse(args.preview);
  const install = actions["blocks.install"].input_schema.zod.parse(args.install);
  assert.deepEqual(preview.project, install.project);
  hook_rule.parse(args.hook.rule);
  const engine = new WorkerRuntime();
  t.after(() => engine.close());
  const signal = new AbortController().signal;
  const { body, actions: [manifest] } = compile_worker_module(preview.project.files);
  const run = read => engine.action(preview.project, body, "check", preview.inputs.check, read, signal, manifest);
  const empty = await run(async request => preview.samples[`${request.block}.${request.action}`]);
  assert.equal(empty.handoff, undefined);
  assert.equal(empty.data.candidates, 0);
  const calls = mock_http(t, json([pull(1)]), json({ state: "pending" }), json({ total_count: 0, check_runs: [] }),
    json([pull(1)], next), new Response(null, { status: 502 }),
    json([{ ...pull(2), updated_at: "2020-01-01T00:00:00Z", requested_reviewers: [{ login: "OctoCat" }] },
      { ...pull(3), head: { sha: "a".repeat(40) } }]), json({ state: "failure" }), json({ state: "success" }),
    json({ total_count: 0, check_runs: [] }));
  const read = async ({ block, action, payload }, abort_signal) => {
    assert.equal(block, registration.block.name);
    assert_readable(registration.block, action);
    return list(payload, abort_signal);
  };
  const none = await run(read);
  assert.equal(none.handoff, undefined);
  assert.equal(none.data.checked, 1);
  assert.equal(none.data.candidates, 0);
  const gap = await run(read);
  assert.equal(gap.handoff, undefined);
  assert.equal(gap.data.gap.http_status, 502);
  assert.ok(!("candidates" in gap.data));
  const handoff = await run(read);
  assert.equal(handoff.handoff, "ask");
  assert.equal(handoff.instruction, undefined);
  const [candidate] = handoff.data.candidates;
  assert.deepEqual(handoff.data, { candidates: [{ title: "PR 2", url: `https://github.com/${repo}/pull/2`,
    reasons: ["review_requested", "ci_failed", candidate.reasons[2]] }] });
  assert.match(candidate.reasons[2], /^inactive_days=\d+$/u);
  assert.equal(calls.length, 9);
});

/** 验证真实的程序注册、Hook 路由和模型交接。仅使用临时 City，HTTP 与模型是本地替身。 */
test("PR 巡查进入 Work Session，无候选和查询失败均不调用模型", async t => {
  const snippet = readFileSync(registration.readme, "utf8").split("```js\n")[1].split("```")[0];
  const { preview, install, save_hook } = runInNewContext(`${snippet}\n({ preview, install, save_hook })`);
  const calls = mock_http(t, json([]), new Response(null, { status: 502 }),
    json([pull(7)]), json({ state: "failure" }));
  const root = await mkdtemp(join(tmpdir(), "github-hook-"));
  const prompts = [];
  const model = new MockModelClient({ id: "local", generate: async ({ prompt }) => {
    prompts.push(JSON.stringify(prompt));
    return { text: "Check CI" };
  } });
  const agent = new Agent({ id: "owner", model });
  const city = new City({ downtown: fixture_downtown(), name: "review", agents: [agent], workspaces: [new Workspace({ id: "project", path: root })],
    storage: new LocalStorageProvider(root), blocks: [new GitHubBlock()] }).host;
  t.after(async () => { await city.close(); await rm(root, { recursive: true, force: true }); });
  await city.blocks.settled();
  let clock;
  city.blocks.get("clock").events.daily.start = source => { clock = source; return () => {}; };
  const check = () => {};
  const project = structuredClone(preview.project);
  await city.projects.preview(project, structuredClone(preview.inputs), structuredClone(preview.samples), agent.id, new AbortController().signal, check);
  const ref = await city.projects.install(structuredClone(install.project), check);
  await agent.hooks.save(structuredClone(save_hook(ref).rule));
  for (const day of [11, 12, 13]) {
    const date = `2026-12-${day}`;
    await clock.emit({ id: `Asia/Shanghai/${date}`, occurred_at: Date.parse(`${date}T09:00:00+08:00`),
      fields: { time: "09:00", date, timezone: "Asia/Shanghai", weekday: day - 6 } });
    let view;
    for (let i = 0; i < 500; i++) {
      [view] = await agent.hooks.list();
      if (["done", "failed"].includes(view.runs[0]?.status)) break;
      await delay(10);
    }
    assert.equal(view.runs[0]?.status, "done", JSON.stringify(view.runs));
    assert.equal(view.activity.model_turns, day === 13 ? 1 : 0);
    assert.equal(prompts.length, day === 13 ? 1 : 0);
  }
  // 三次列表和一次明确失败的提交状态，无需再取 check-runs。
  assert.equal(calls.length, 4);
  assert.match(prompts[0], /ci_failed/);
  assert.doesNotMatch(prompts[0], /omit body/);
});
