/**
 * @file 验证 Workspace 可装配的结构化文件工具。
 *
 * 关键点（中文）
 * - 覆盖读取分页、二进制识别、原子写入和精确编辑。
 * - 覆盖项目根目录边界、符号链接逃逸和并发 hash 保护。
 */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { Workspace, Shell, Agent } from "@downcity/city";
import { create_test_sandbox_provider } from "./PlatformSandbox.mjs";

async function create_fixture(t) {
  const root_path = await fs.mkdtemp(path.join(os.tmpdir(), "downcity-file-tools-"));
  const outside_path = await fs.mkdtemp(path.join(os.tmpdir(), "downcity-file-tools-outside-"));
  t.after(async () => {
    await fs.rm(root_path, { recursive: true, force: true });
    await fs.rm(outside_path, { recursive: true, force: true });
  });
  const workspace = new Workspace({
    id: "test_workspace",
    path: root_path,
    data_root_path: path.join(root_path, "data"),
  });
  return {
    root_path,
    outside_path,
    files: workspace.files,
    tools: workspace.tools,
  };
}

/** 构造一个已绑定持久 Sandbox 的 Workspace，用于验证沙箱内路径。 */
async function create_sandbox_fixture(t) {
  const root_path = await fs.mkdtemp(path.join(os.tmpdir(), "downcity-file-tools-sandbox-"));
  const runtime_path = path.join(root_path, "runtime");
  const workspace = new Workspace({
    id: "sandbox_workspace",
    path: root_path,
    runtime_path,
    shell: new Shell({ sandbox_provider: create_test_sandbox_provider() }),
  });
  t.after(async () => {
    await workspace.dispose();
    await fs.rm(root_path, { recursive: true, force: true });
  });
  return { root_path, workspace };
}

const observations_by_tools = new WeakMap();

async function execute_tool(tools, name, input, observed_versions) {
  return (await execute_action_tool(tools, name, input, observed_versions)).output;
}

async function execute_action_tool(tools, name, input, observed_versions) {
  if (!observed_versions) {
    if (!observations_by_tools.has(tools)) observations_by_tools.set(tools, new Map());
    observed_versions = observations_by_tools.get(tools);
  }
  const execute = tools[name]?.execute;
  assert.equal(typeof execute, "function", `${name} tool must be executable`);
  return await execute(input, {
    observed_file_versions: observed_versions,
    tool_call_id: `test-${name}`,
    messages: [],
    abort_signal: new AbortController().signal,
  });
}

test("write creates parents and read paginates text with a stable hash", async (t) => {
  const fixture = await create_fixture(t);
  const written = await execute_tool(fixture.tools, "write", {
    file_path: "nested/example.txt",
    content: "first\r\nsecond\r\nthird\r\nfourth\r\n",
  });
  assert.equal(written.success, true);
  assert.equal(written.overwritten, false);
  assert.equal(written.lines_written, 4);
  assert.equal(
    await fs.readFile(path.join(fixture.root_path, "nested/example.txt"), "utf8"),
    "first\nsecond\nthird\nfourth\n",
  );

  const first_page = await execute_tool(fixture.tools, "read", {
    file_path: "nested/example.txt",
    range: { type: "lines", limit: 2 },
  });
  assert.equal(first_page.success, true);
  assert.equal(first_page.content, "first\nsecond\n");
  assert.equal(first_page.total_lines, 4);
  assert.equal(first_page.start_line, 0);
  assert.equal(first_page.end_line, 1);
  assert.equal(first_page.truncated, true);
  assert.equal(first_page.next_offset, 2);
  assert.match(first_page.sha256, /^[a-f0-9]{64}$/);

  const second_page = await execute_tool(fixture.tools, "read", {
    file_path: "nested/example.txt",
    range: { type: "lines", offset: first_page.next_offset, limit: 2 },
  });
  assert.equal(second_page.success, true);
  assert.equal(second_page.content, "third\nfourth\n");
  assert.equal(second_page.truncated, false);
});

test("write rejects implicit overwrite and preserves file permissions", async (t) => {
  const fixture = await create_fixture(t);
  const file_path = path.join(fixture.root_path, "mode.txt");
  await fs.writeFile(file_path, "before\n", { mode: 0o640 });
  await fs.chmod(file_path, 0o640);
  await execute_tool(fixture.tools, "read", { file_path: "mode.txt" });

  const rejected = await execute_tool(fixture.tools, "write", {
    file_path: "mode.txt",
    content: "after\n",
  });
  assert.equal(rejected.success, false);
  assert.equal(rejected.error_code, "file_exists");
  assert.equal(await fs.readFile(file_path, "utf8"), "before\n");

  const replaced = await execute_tool(fixture.tools, "write", {
    file_path: "mode.txt",
    content: "after\n",
    overwrite: true,
  });
  assert.equal(replaced.success, true);
  assert.equal(replaced.overwritten, true);
  assert.equal((await fs.stat(file_path)).mode & 0o777, 0o640);
  assert.equal(await fs.readFile(file_path, "utf8"), "after\n");
});

test("read identifies binary files without returning raw bytes", async (t) => {
  const fixture = await create_fixture(t);
  await fs.writeFile(
    path.join(fixture.root_path, "image.png"),
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01, 0x02]),
  );
  const result = await execute_tool(fixture.tools, "read", {
    file_path: "image.png",
  });
  assert.equal(result.success, true);
  assert.equal(result.type, "binary");
  assert.equal(result.mime_type, "image/png");
  assert.equal(result.content, "");
  assert.equal(result.total_lines, 0);
});

test("read returns images as next-step User File Parts", async (t) => {
  const fixture = await create_fixture(t);
  const image = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x01, 0x02, 0x03,
  ]);
  await fs.writeFile(path.join(fixture.root_path, "input.bin"), image);

  const result = await execute_action_tool(fixture.tools, "read", {
    file_path: "input.bin",
  });
  assert.equal(result.output.success, true);
  assert.equal(result.output.type, "image");
  assert.equal(result.output.mime_type, "image/png");
  assert.equal(result.output.content, "");
  assert.deepEqual(result.messages, [{
    role: "user",
    parts: [{
      type: "file",
      url: result.output.file_path,
      media_type: "image/png",
      filename: "input.bin",
      media_version: result.output.file_version,
    }],
  }]);
});

test("read returns PDFs as next-step User File Parts", async (t) => {
  const fixture = await create_fixture(t);
  await fs.writeFile(
    path.join(fixture.root_path, "document.pdf"),
    Buffer.from("%PDF-1.7\n% binary\u0000content", "utf8"),
  );

  const result = await execute_action_tool(fixture.tools, "read", {
    file_path: "document.pdf",
  });
  assert.equal(result.output.success, true);
  assert.equal(result.output.type, "binary");
  assert.equal(result.output.mime_type, "application/pdf");
  assert.deepEqual(result.messages, [{
    role: "user",
    parts: [{
      type: "file",
      url: result.output.file_path,
      media_type: "application/pdf",
      filename: "document.pdf",
      media_version: result.output.file_version,
    }],
  }]);
});

test("file tools reject project escapes and symbolic-link escapes", async (t) => {
  const fixture = await create_fixture(t);
  const direct_escape = await execute_tool(fixture.tools, "write", {
    file_path: path.join(fixture.outside_path, "escape.txt"),
    content: "blocked",
  });
  assert.equal(direct_escape.success, false);
  assert.equal(direct_escape.error_code, "sandbox_denied");

  await fs.symlink(fixture.outside_path, path.join(fixture.root_path, "outside-link"));
  const symlink_escape = await execute_tool(fixture.tools, "write", {
    file_path: "outside-link/escape.txt",
    content: "blocked",
  });
  assert.equal(symlink_escape.success, false);
  assert.equal(symlink_escape.error_code, "sandbox_denied");
  await assert.rejects(fs.access(path.join(fixture.outside_path, "escape.txt")));
});

test("edit applies multiple exact replacements atomically and preserves CRLF", async (t) => {
  const fixture = await create_fixture(t);
  const file_path = path.join(fixture.root_path, "edit.txt");
  await fs.writeFile(file_path, "alpha\r\nvalue = 1\r\nomega\r\n", "utf8");
  const before = await execute_tool(fixture.tools, "read", {
    file_path: "edit.txt",
  });
  assert.equal(before.success, true);

  const edited = await execute_tool(fixture.tools, "edit", {
    file_path: "edit.txt",
    expected_version: before.file_version,
    edits: [
      { old_text: "value = 1", new_text: "value = 2" },
      { old_text: "omega", new_text: "done\nnext" },
    ],
  });
  assert.equal(edited.success, true);
  assert.equal(edited.applied, 2);
  assert.equal(edited.new_total_lines, 4);
  assert.equal(
    await fs.readFile(file_path, "utf8"),
    "alpha\r\nvalue = 2\r\ndone\r\nnext\r\n",
  );
});

test("edit rejects duplicate, overlapping, and stale operations without writes", async (t) => {
  const fixture = await create_fixture(t);
  const file_path = path.join(fixture.root_path, "guarded.txt");
  await fs.writeFile(file_path, "abc abc def\n", "utf8");

  await execute_tool(fixture.tools, "read", { file_path: "guarded.txt" });
  const duplicate = await execute_tool(fixture.tools, "edit", {
    file_path: "guarded.txt",
    edits: [{ old_text: "abc", new_text: "x" }],
  });
  assert.equal(duplicate.success, false);
  assert.equal(duplicate.error_code, "duplicate_match");
  assert.equal(await fs.readFile(file_path, "utf8"), "abc abc def\n");

  await fs.writeFile(file_path, "abcdef\n", "utf8");
  const before = await execute_tool(fixture.tools, "read", {
    file_path: "guarded.txt",
  });
  assert.equal(before.success, true);
  const overlapping = await execute_tool(fixture.tools, "edit", {
    file_path: "guarded.txt",
    edits: [
      { old_text: "abc", new_text: "x" },
      { old_text: "bcd", new_text: "y" },
    ],
  });
  assert.equal(overlapping.success, false);
  assert.equal(overlapping.error_code, "overlapping_edits");
  assert.equal(await fs.readFile(file_path, "utf8"), "abcdef\n");

  await fs.writeFile(file_path, "changed\n", "utf8");
  const stale = await execute_tool(fixture.tools, "edit", {
    file_path: "guarded.txt",
    expected_version: before.file_version,
    edits: [{ old_text: "changed", new_text: "overwritten" }],
  });
  assert.equal(stale.success, false);
  assert.equal(stale.error_code, "file_changed");
  assert.equal(await fs.readFile(file_path, "utf8"), "changed\n");
});

test("edit preserves UTF-16LE encoding and BOM", async (t) => {
  const fixture = await create_fixture(t);
  const file_path = path.join(fixture.root_path, "utf16.txt");
  const original = Buffer.concat([
    Buffer.from([0xff, 0xfe]),
    Buffer.from("hello\r\n", "utf16le"),
  ]);
  await fs.writeFile(file_path, original);

  const read_result = await execute_tool(fixture.tools, "read", {
    file_path: "utf16.txt",
  });
  assert.equal(read_result.success, true);
  assert.equal(read_result.encoding, "utf-16le");
  assert.equal(read_result.content, "hello\n");

  const edit_result = await execute_tool(fixture.tools, "edit", {
    file_path: "utf16.txt",
    expected_version: read_result.file_version,
    edits: [{ old_text: "hello", new_text: "world" }],
  });
  assert.equal(edit_result.success, true);
  const next_buffer = await fs.readFile(file_path);
  assert.deepEqual([...next_buffer.subarray(0, 2)], [0xff, 0xfe]);
  assert.equal(next_buffer.subarray(2).toString("utf16le"), "world\r\n");
});

test("write/edit 只在成功提交后返回结构化文件修改事实", async (t) => {
  const fixture = await create_fixture(t);
  const written = await execute_action_tool(fixture.tools, "write", {
    file_path: "tracked.txt",
    content: "first\n",
  });
  assert.equal(written.effects.length, 1);
  assert.equal(written.effects[0].type, "workspace.file_mutation");
  assert.equal(written.effects[0].data.before.exists, false);
  assert.equal(written.effects[0].data.after.content, "first\n");

  const edited = await execute_action_tool(fixture.tools, "edit", {
    file_path: "tracked.txt",
    expected_version: written.output.file_version,
    edits: [{ old_text: "first", new_text: "second" }],
  });
  assert.equal(edited.effects.length, 1);
  assert.equal(edited.effects[0].type, "workspace.file_mutation");
  assert.equal(edited.effects[0].data.before.content, "first\n");
  assert.equal(edited.effects[0].data.after.content, "second\n");

  const rejected = await execute_action_tool(fixture.tools, "edit", {
    file_path: "tracked.txt",
    edits: [{ old_text: "missing", new_text: "ignored" }],
  });
  assert.equal(rejected.output.success, false);
  assert.deepEqual(rejected.effects, []);
});

test("修改观察失败不会把已提交的 write 伪装成 Tool 失败", async (t) => {
  const fixture = await create_fixture(t);
  const result = await fixture.files.run_file_action({
    action: "write",
    input: {
      file_path: "observer-error.txt",
      content: "written\n",
    },
  }, {
    on_file_mutation: () => {
      throw new Error("observer failed");
    },
  });

  assert.equal(result.success, true);
  assert.equal(
    await fs.readFile(path.join(fixture.root_path, "observer-error.txt"), "utf8"),
    "written\n",
  );
});

test("文件工具把沙箱内路径映射回项目根，越界路径仍被拒绝", async (t) => {
  const fixture = await create_sandbox_fixture(t);
  await fs.mkdir(path.join(fixture.root_path, "src"), { recursive: true });
  await fs.writeFile(path.join(fixture.root_path, "src", "main.ts"), "sandbox value\n", "utf8");

  const read_result = await execute_tool(fixture.workspace.tools, "read", {
    file_path: "/workspace/src/main.ts",
  });
  assert.equal(read_result.success, true);
  assert.equal(read_result.content, "sandbox value\n");
  // 返回的仍是宿主侧真实路径，模型不会看到 guest 路径。
  assert.equal(read_result.file_path, await fs.realpath(path.join(fixture.root_path, "src", "main.ts")));

  const search_result = await execute_tool(fixture.workspace.tools, "find", {
    pattern: "**/*.ts",
    path: "/workspace/src",
  });
  assert.equal(search_result.success, true, JSON.stringify(search_result));
  assert.deepEqual(search_result.files, ["src/main.ts"]);

  // 沙箱根之外的绝对路径不属于任何挂载，不得被翻译成项目内路径。
  const escaped = await execute_tool(fixture.workspace.tools, "read", {
    file_path: "/etc/hosts",
  });
  assert.equal(escaped.success, false);
  assert.equal(escaped.error_code, "sandbox_denied");
});

// 以下检查使用独立 Map 模拟 Session 持有的观察状态，并调用真实 Workspace 工具。
test("Session 自动衔接版本，跨 Session 与外部修改必须重新读取", async (t) => {
  const fixture = await create_fixture(t);
  const session_a = new Map();
  const session_b = new Map();
  const file_path = path.join(fixture.root_path, "versions.txt");
  await fs.writeFile(file_path, "alpha=1\nbeta=1\n");
  const change = (old_text, new_text) => ({ file_path: "versions.txt", edits: [{ old_text, new_text }] });
  const unknown = await execute_tool(fixture.tools, "edit", change("alpha=1", "alpha=2"), session_a);
  assert.equal(unknown.error_code, "file_changed");
  const initial = await execute_tool(fixture.tools, "read", { file_path: "versions.txt" }, session_a);
  await execute_tool(fixture.tools, "read", { file_path: "versions.txt" }, session_b);
  const first = await execute_tool(fixture.tools, "edit", change("alpha=1", "alpha=2"), session_a);
  assert.equal(first.success, true);
  assert.notEqual(first.file_version, initial.file_version);
  assert.equal((await execute_tool(fixture.tools, "edit", change("alpha=2", "alpha=3"), session_a)).success, true);
  assert.equal((await execute_tool(fixture.tools, "edit", change("beta=1", "beta=2"), session_b)).error_code, "file_changed");
  assert.equal((await execute_tool(fixture.tools, "write", { file_path: "versions.txt", content: "bypass", overwrite: true }, session_b)).error_code, "file_changed");
  await execute_tool(fixture.tools, "read", { file_path: "versions.txt" }, session_b);
  assert.equal((await execute_tool(fixture.tools, "edit", change("beta=1", "beta=2"), session_b)).success, true);
  await fs.writeFile(file_path, "external=1\n");
  assert.equal((await execute_tool(fixture.tools, "edit", change("external=1", "external=2"), session_a)).error_code, "file_changed");
  await execute_tool(fixture.tools, "read", { file_path: "versions.txt" }, session_a);
  assert.equal((await execute_tool(fixture.tools, "edit", change("external=1", "external=2"), session_a)).success, true);
  assert.equal((await execute_tool(fixture.tools, "edit", { ...change("external=2", "external=3"), expected_version: initial.file_version }, session_a)).error_code, "file_changed");
  assert.equal(session_a.size, 0);
  assert.equal((await execute_tool(fixture.tools, "edit", change("external=2", "external=3"), session_a)).error_code, "file_changed");
  assert.equal(await fs.readFile(file_path, "utf8"), "external=2\n");
});

test("大文件窗口与路径别名共享受保护版本，附件读取不登记项目版本", async (t) => {
  const fixture = await create_fixture(t);
  const versions = new Map();
  await fs.mkdir(path.join(fixture.root_path, "actual"));
  await fs.symlink("actual", path.join(fixture.root_path, "alias"));
  const file_path = path.join(fixture.root_path, "actual", "large.txt");
  await fs.writeFile(file_path, "target=1\n" + "padding\n".repeat(20000));
  const read = await execute_tool(fixture.tools, "read", { file_path: "alias/large.txt" }, versions);
  assert.equal(read.success, true);
  assert.equal(read.sha256, undefined);
  assert.ok(read.file_version);
  const edit = await execute_tool(fixture.tools, "edit", { file_path, expected_version: read.file_version, edits: [{ old_text: "target=1", new_text: "target=2" }] }, versions);
  assert.equal(edit.success, true);
  assert.equal(versions.size, 1);
  const after = await execute_tool(fixture.tools, "read", { file_path: "actual/large.txt" }, versions);
  assert.equal(edit.file_version, after.file_version);
  const attachment_versions = new Map();
  await fixture.tools.read.execute({ file_path: "attachment.txt" }, { observed_file_versions: attachment_versions, read_attachment: async () => read });
  assert.equal(attachment_versions.size, 0);
});

test("同 Session 跨 Workspace 的并行修改串行推进，不丢失任何成功修改（20轮）", async (t) => {
  const fixture = await create_fixture(t);
  const other = new Workspace({ id: "same_directory", path: fixture.root_path });
  t.after(() => other.dispose());
  const versions = new Map();
  for (let index = 0; index < 20; index++) {
    await fs.writeFile(path.join(fixture.root_path, "parallel.txt"), "alpha=1\nbeta=1\n");
    await execute_tool(fixture.tools, "read", { file_path: "parallel.txt" }, versions);
    const results = await Promise.all([
      execute_tool(fixture.tools, "edit", { file_path: "parallel.txt", edits: [{ old_text: "alpha=1", new_text: "alpha=2" }] }, versions),
      execute_tool(other.tools, "edit", { file_path: "./parallel.txt", edits: [{ old_text: "beta=1", new_text: "beta=2" }] }, versions),
    ]);
    assert.ok(results.every(result => result.success), JSON.stringify(results));
    assert.equal(await fs.readFile(path.join(fixture.root_path, "parallel.txt"), "utf8"), "alpha=2\nbeta=2\n");
  }
});

test("同一显式版本的并发 SDK 修改只有一次成功（20轮）", async (t) => {
  const fixture = await create_fixture(t);
  const other = new Workspace({ id: "other_sdk", path: fixture.root_path });
  t.after(() => other.dispose());
  for (let index = 0; index < 20; index++) {
    await fs.writeFile(path.join(fixture.root_path, "cas.txt"), "alpha=1\nbeta=1\n");
    const read = await fixture.files.run_file_action({ action: "read", input: { file_path: "cas.txt" } });
    const results = await Promise.all([fixture.files, other.files].map((files, number) => files.run_file_action({ action: "edit", input: { file_path: "cas.txt", expected_version: read.file_version, edits: [{ old_text: number ? "beta=1" : "alpha=1", new_text: number ? "beta=2" : "alpha=2" }] } })));
    assert.equal(results.filter(result => result.success).length, 1);
    assert.equal(results.find(result => !result.success).error_code, "file_changed");
  }
});

test("Session 观察记录有界，恢复或淘汰后不能依赖历史版本跳过 read", async (t) => {
  const fixture = await create_fixture(t);
  const versions = new Map(Array.from({ length: 512 }, (_, index) => [`local:/old/${index}`, "version"]));
  const written = await execute_tool(fixture.tools, "write", { file_path: "bounded.txt", content: "one" }, versions);
  assert.equal(written.success, true);
  assert.equal(versions.size, 512);
  assert.equal(versions.has("local:/old/0"), false);
  const restored = new Map();
  const rejected = await execute_tool(fixture.tools, "edit", { file_path: "bounded.txt", expected_version: written.file_version, edits: [{ old_text: "one", new_text: "two" }] }, restored);
  assert.equal(rejected.error_code, "file_changed");
  assert.equal(restored.size, 0);
});

test("真实 Session 跨 Turn 连续 edit 使用同一份观察状态", async (t) => {
  const fixture = await create_fixture(t);
  const workspace = new Workspace({ id: "session_version_owner", path: fixture.root_path });
  await fs.writeFile(path.join(fixture.root_path, "session.txt"), "alpha=1\nbeta=1\n");
  let phase = 0;
  const stream = events => new ReadableStream({ start(controller) { events.forEach(event => controller.enqueue(event)); controller.close(); } });
  const final = () => stream([{ type: "model_start", model_id: "versions", request_id: "done" }, { type: "text_start", content_id: "text" }, { type: "text_delta", content_id: "text", delta: "done" }, { type: "text_finish", content_id: "text" }, { type: "model_usage", usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } }, { type: "model_finish", finish_reason: "stop" }]);
  const model = { id: "versions", context_window: 128000, async stream(call) {
    if (!call.tools?.length) return final();
    const step = phase++;
    if (step === 2 || step >= 4) return final();
    const tool_name = step === 0 ? "read" : "edit";
    const input = step === 0 ? { file_path: "session.txt" } : { file_path: "session.txt", edits: [{ old_text: step === 1 ? "alpha=1" : "beta=1", new_text: step === 1 ? "alpha=2" : "beta=2" }] };
    return stream([{ type: "model_start", request_id: `step-${step}`, model_id: "versions" }, { type: "tool_call_start", content_id: `tool-${step}`, tool_call_id: `call-${step}`, tool_name }, { type: "tool_call_finish", content_id: `tool-${step}`, input }, { type: "model_usage", usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } }, { type: "model_finish", finish_reason: "tool_call" }]);
  } };
  const agent = new Agent({ id: "file_versions_integration", model });
  t.after(() => agent.dispose());
  t.after(() => workspace.dispose());
  const session = await agent.sessions.create({ workspace });
  for (const query of ["first change", "second change"]) {
    const handle = await session.prompt({ actor: { kind: "user", user_id: "local" }, query });
    await handle.finished;
  }
  assert.equal(await fs.readFile(path.join(fixture.root_path, "session.txt"), "utf8"), "alpha=2\nbeta=2\n");
});
