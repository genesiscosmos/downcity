/**
 * @file 验证 ai block `image` 动作组的两步式任务协议。
 *
 * 关键点（中文）
 * - 图像能力位于 `ai` 工具的 `image.*` 动作里，按 `{ action, args }` 调用。
 * - `result` 默认只读一次；`until_done=true` 时在动作内等待终态。
 * - 成功结果只返回已保存的本地路径，不注入 Agent 消息。
 */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { registerHooks } from "node:module";
import path from "node:path";

import { ai_fixture, model_ref } from "./helpers/AiFixture.mjs";
const create_fixture = options => ai_fixture("image", options);

// 仅拦截图片存储的延迟传输模块，验证实际写盘与下载失败处理。
const transport = registerHooks({
  resolve(specifier, context, next) {
    if (specifier !== "#media-http") return next(specifier, context);
    return { shortCircuit: true, url: new URL("./helpers/ImageTransport.mjs", import.meta.url).href };
  },
});
test.after(() => transport.deregister());

/** 构造一张成功返回的远端图片消息。 */
function create_image_message(url = "https://storage.example.com/result.png") {
  return {
    id: "msg_image_test",
    role: "assistant",
    parts: [
      {
        type: "file",
        media_type: "image/png",
        filename: "image.png",
        url,
      },
    ],
  };
}

test("ai block 同时暴露 image 与 sound 动作组，image 是其中一个组", async () => {
  const fixture = await create_fixture({
    image_create: () => ({ job_id: "img_1", status: "queued" }),
    image_result: () => ({ job_id: "img_1", status: "queued" }),
  });
  try {
    assert.deepEqual(Object.keys(fixture.tools).sort(), ["agent", "ai", "context", "session", "shell"]);
    assert.equal("image_create" in fixture.tools, false);
    const index = await fixture.call({});
    assert.equal(index.success, true);
    assert.equal(index.block, "ai");
    assert.ok(
      index.data.actions.some((item) => item.action.startsWith("image.")),
      "image actions appear in the block index",
    );
    const image_actions = index.data.actions.filter((item) => item.action.startsWith("image."));
    assert.deepEqual(
      image_actions.map((item) => item.action),
      ["image.create", "image.models", "image.result"],
    );
    const create_spec = image_actions.find((item) => item.action === "image.create");
    assert.equal(create_spec.access, "write", "create declares that it consumes quota");
    assert.equal(create_spec.returns, "job_id, status, poll_after_ms");
  } finally {
    await fixture.close();
  }
});

test("image 动作组贡献一段 session system 说明", async () => {
  const fixture = await create_fixture({
    image_create: () => ({ job_id: "img_1", status: "queued" }),
    image_result: () => ({ job_id: "img_1", status: "queued" }),
  });
  try {
    // 公开入口：Agent 按当前扩展产物解析一个 Session 可见的 system messages。
    const messages = await fixture.agent.resolve_system_messages(fixture.workspace, {
      session_id: fixture.session.id,
      session_type: fixture.session.type,
      session_kind: fixture.session.kind,
    });
    const image_block = messages.find((message) =>
      String(message.content || "").includes("# Image actions")
    );
    assert.ok(image_block, "ai block should inject one system block covering its action groups");
    assert.match(image_block.content, /# Image actions/u);
    assert.match(image_block.content, /explicitly confirm/u);
    assert.match(image_block.content, /# Sound actions/u);
  } finally {
    await fixture.close();
  }
});

test("image create 返回任务并透传 prompt", async () => {
  let received;
  const fixture = await create_fixture({
    image_create: (input) => {
      received = input;
      return { job_id: "img_1", status: "queued", poll_after_ms: 1 };
    },
    image_result: () => ({ job_id: "img_1", status: "queued" }),
  });
  try {
    const result = await fixture.call({ action: "image.create",
      args: { model: model_ref("image-model-id"), prompt: "a rainy city corner", aspect_ratio: "16:9" },
    });
    assert.equal(result.success, true);
    assert.deepEqual(result.data, { job_id: "img_1", status: "queued", poll_after_ms: 1 });
    assert.equal(fixture.approvals.length, 1);
    assert.equal(received.binding_id, "test-binding");
    assert.equal(received.model.id, "image-model-id");
    assert.equal(received.input.prompt, "a rainy city corner");
    assert.equal(received.input.aspect_ratio, "16:9");
  } finally {
    await fixture.close();
  }
});

test("image models 过滤非图片模型", async () => {
  const fixture = await create_fixture({
    list_models: () => [
      { id: "img-a", name: "Image A", modalities: ["image", "text"] },
      { id: "text-only", name: "Text", modalities: ["text"] },
      { id: "img-b", modalities: ["image"] },
    ],
    image_create: () => ({ job_id: "img_1", status: "queued" }),
    image_result: () => ({ job_id: "img_1", status: "queued" }),
  });
  try {
    const result = await fixture.call({ action: "image.models" });
    assert.deepEqual(result.data.items.map((item) => item.id), ["img-a", "img-b"]);
  } finally {
    await fixture.close();
  }
});

test("image result 默认只读一次", async () => {
  let reads = 0;
  const fixture = await create_fixture({
    image_create: () => ({ job_id: "img_1", status: "queued" }),
    image_result: () => {
      reads += 1;
      return { job_id: "img_1", status: "running", poll_after_ms: 1 };
    },
  });
  try {
    const result = await fixture.call({ action: "image.result",
      args: { job_id: "img_1" },
    });
    assert.equal(result.data.status, "running");
    assert.equal(reads, 1);
  } finally {
    await fixture.close();
  }
});

test("image result 成功时只返回本地路径", async () => {
  const fixture = await create_fixture({
    image_create: () => ({ job_id: "img_1", status: "queued" }),
    image_result: () => ({
      job_id: "img_remote",
      status: "succeeded",
      result: create_image_message("https://fixture.invalid/result.png"),
    }),
  });
  try {
    const result = await fixture.call({ action: "image.result",
      args: { job_id: "img_remote" },
    });
    assert.equal(result.success, true);
    assert.equal(result.data.status, "succeeded");
    assert.deepEqual(result.data.files, [
      path.join(
        fixture.root,
        "blocks",
        "ai",
        "data",
        "agents",
        "image_agent",
        "image",
        "results",
        "img_remote",
        "image_01.png",
      ),
    ]);
    assert.equal(await fs.readFile(result.data.files[0], "utf8"), "image-bytes");
    assert.equal("messages" in result.data, false);
  } finally {
    await fixture.close();
  }
});

test("image result 下载失败时保留远端地址并报告", async () => {
  const fixture = await create_fixture({
    image_create: () => ({ job_id: "img_1", status: "queued" }),
    image_result: () => ({
      job_id: "img_remote",
      status: "succeeded",
      result: create_image_message("https://fixture.invalid/fail.png"),
    }),
  });
  try {
    const result = await fixture.call({ action: "image.result",
      args: { job_id: "img_remote" },
    });
    assert.deepEqual(result.data.files, ["https://fixture.invalid/fail.png"]);
    assert.match(result.data.warning, /could not be stored locally/u);
  } finally {
    await fixture.close();
  }
});

test("image result 把内联 data URL 落盘为本地路径", async () => {
  const inline = `data:image/png;base64,${Buffer.from("image-bytes").toString("base64")}`;
  const fixture = await create_fixture({
    image_create: () => ({ job_id: "img_1", status: "queued" }),
    image_result: () => ({
      job_id: "img_inline",
      status: "succeeded",
      result: create_image_message(inline),
    }),
  });
  try {
    const result = await fixture.call({ action: "image.result",
      args: { job_id: "img_inline" },
    });
    assert.equal(result.data.status, "succeeded");
    assert.deepEqual(result.data.files, [
      path.join(
        fixture.root,
        "blocks",
        "ai",
        "data",
        "agents",
        "image_agent",
        "image",
        "results",
        "img_inline",
        "image_01.png",
      ),
    ]);
    assert.equal(await fs.readFile(result.data.files[0], "utf8"), "image-bytes");
    assert.equal("warning" in result.data, false);
  } finally {
    await fixture.close();
  }
});

test("image result 丢弃非法 data URL 且不回填原始载荷", async () => {
  const fixture = await create_fixture({
    image_create: () => ({ job_id: "img_1", status: "queued" }),
    image_result: () => ({
      job_id: "img_inline_bad",
      status: "succeeded",
      result: create_image_message("data:image/png,%00raw-bytes"),
    }),
  });
  try {
    const result = await fixture.call({ action: "image.result",
      args: { job_id: "img_inline_bad" },
    });
    assert.equal(result.data.status, "succeeded");
    assert.deepEqual(result.data.files, []);
    assert.match(result.data.warning, /could not be stored locally/u);
    assert.match(result.data.warning, /base64/u);
  } finally {
    await fixture.close();
  }
});

test("image result 失败任务返回错误信封", async () => {
  const fixture = await create_fixture({
    image_create: () => ({ job_id: "img_1", status: "queued" }),
    image_result: () => ({
      job_id: "img_1",
      status: "failed",
      error: "provider rejected the prompt",
    }),
  });
  try {
    const result = await fixture.call({ action: "image.result",
      args: { job_id: "img_1" },
    });
    assert.equal(result.success, false);
    assert.match(result.error, /provider rejected the prompt/u);
  } finally {
    await fixture.close();
  }
});

test("image create 把本地图片转为 data URL", async () => {
  let received;
  const fixture = await create_fixture({
    image_create: ({ input }) => { received = input; return { job_id: "img_1", status: "queued" }; },
    image_result: () => ({ job_id: "img_1", status: "queued" }),
  });
  try {
    await fs.writeFile(path.join(fixture.workspace_path, "input.png"), "local-bytes");
    const result = await fixture.call({ action: "image.create",
      args: {
        model: model_ref("image-model-id"),
        content: [
          { type: "text", text: "make it white" },
          { type: "image", url: "./input.png" },
        ],
      },
    });
    assert.deepEqual(result.data, { job_id: "img_1", status: "queued" });
    const messages = received.messages;
    assert.equal(messages.length, 1);
    assert.equal(messages[0].content[0].text, "make it white");
    assert.match(messages[0].content[1].data_url, /^data:image\/png;base64,/u);
    assert.equal("prompt" in received, false);
  } finally {
    await fixture.close();
  }
});

test("image create 拒绝未声明参数与非法图片地址", async () => {
  const fixture = await create_fixture({
    image_create: () => ({ job_id: "img_1", status: "queued" }),
    image_result: () => ({ job_id: "img_1", status: "queued" }),
  });
  try {
    const unknown = await fixture.call({ action: "image.create",
      args: { model: model_ref("m"), messages: [{ role: "user" }] },
    });
    assert.equal(unknown.success, false);
    assert.match(unknown.error, /Invalid payload for ai\.image\.create/u);

    const data_url = await fixture.call({ action: "image.create",
      args: { model: model_ref("m"), content: [{ type: "image", url: "data:image/png;base64,AAAA" }] },
    });
    assert.equal(data_url.success, false);
    assert.match(data_url.error, /does not accept data URLs/u);
  } finally {
    await fixture.close();
  }
});

test("image result 在 until_done 时轮询到终态", async () => {
  let reads = 0;
  const fixture = await create_fixture({
    image_create: () => ({ job_id: "img_1", status: "queued" }),
    image_result: () => {
      reads += 1;
      if (reads < 3) return { job_id: "img_1", status: "running", poll_after_ms: 1 };
      return {
        job_id: "img_1",
        status: "succeeded",
        result: create_image_message("/tmp/result.png"),
      };
    },
  });
  try {
    const result = await fixture.call({ action: "image.result",
      args: { job_id: "img_1", until_done: true, max_wait_ms: 5_000, poll_interval_ms: 1 },
    });
    assert.equal(result.data.status, "succeeded");
    assert.equal(reads, 3);
  } finally {
    await fixture.close();
  }
});
