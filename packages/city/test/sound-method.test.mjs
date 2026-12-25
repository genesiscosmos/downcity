/**
 * @file 验证 ai block `sound` 动作组的模型发现、ASR/TTS 调用与程序化调用入口。
 */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";

import {
  add_test_block,
  create_test_block,
} from "./helpers/CityBlockTestBinding.mjs";

import { ai_fixture, model_ref } from "./helpers/AiFixture.mjs";
const create_fixture = options => ai_fixture("sound", options);

test("ai block 同时承载 image 与 sound 两个动作组", async () => {
  const fixture = await create_fixture({ asr: () => ({ text: "hi" }), tts: () => ({}) });
  try {
    assert.deepEqual(Object.keys(fixture.tools).sort(), ["agent", "ai", "context", "session", "shell"]);
    const index = await fixture.call({});
    assert.equal(index.block, "ai");
    const action_ids = index.data.actions.map((item) => item.action);
    assert.ok(action_ids.includes("sound.asr"));
    assert.ok(action_ids.includes("image.create"));
    const sound_actions = index.data.actions.filter((item) => item.action.startsWith("sound."));
    assert.deepEqual(
      sound_actions.map((item) => item.action),
      ["sound.asr", "sound.models", "sound.tts"],
    );
  } finally {
    await fixture.close();
  }
});

test("sound models 按能力筛选", async () => {
  const fixture = await create_fixture({
    list_models: () => [
      { id: "asr-1", name: "ASR", modalities: ["asr"] },
      { id: "tts-1", name: "TTS", modalities: ["tts"] },
      { id: "vision", name: "Vision", modalities: ["image"] },
    ],
    asr: () => ({ text: "hi" }),
    tts: () => ({}),
  });
  try {
    const all = await fixture.call({ action: "sound.models" });
    assert.deepEqual(all.data.items.map((item) => item.id), ["asr-1", "tts-1"]);
    const only_tts = await fixture.call({ action: "sound.models",
      args: { capability: "tts" },
    });
    assert.deepEqual(only_tts.data.items.map((item) => item.id), ["tts-1"]);
    const invalid = await fixture.call({ action: "sound.models",
      args: { capability: "image" },
    });
    assert.equal(invalid.success, false);
    assert.match(invalid.error, /Invalid payload for ai\.sound\.models/u);
  } finally {
    await fixture.close();
  }
});

test("sound asr 把本地音频转成 data URL", async () => {
  let received;
  const fixture = await create_fixture({
    asr: (input) => {
      received = input;
      return { text: "hello world", language: "en" };
    },
    tts: () => ({}),
  });
  try {
    await fs.writeFile(path.join(fixture.workspace_path, "input.mp3"), "audio-bytes");
    const result = await fixture.call({ action: "sound.asr",
      args: { model: model_ref("asr-1"), audio_path: "./input.mp3", language: "en" },
    });
    assert.equal(result.data.text, "hello world");
    assert.match(received.input.data_url, /^data:audio\/mpeg;base64,/u);
    assert.equal(received.input.filename, "input.mp3");
    assert.equal("audio_path" in received.input, false);
  } finally {
    await fixture.close();
  }
});

test("sound asr 要求且只接受一个音频来源", async () => {
  const fixture = await create_fixture({ asr: () => ({ text: "hi" }), tts: () => ({}) });
  try {
    const none = await fixture.call({ action: "sound.asr" });
    assert.equal(none.success, false);
    assert.match(none.error, /exactly one of/u);
    const both = await fixture.call({ action: "sound.asr",
      args: { url: "https://a/b.mp3", data_url: "data:audio/mpeg;base64,AA" },
    });
    assert.equal(both.success, false);
    assert.match(both.error, /exactly one of/u);
  } finally {
    await fixture.close();
  }
});

test("sound asr 未指定模型时选择完整目录中唯一可用 ASR 模型", async () => {
  let received;
  const fixture = await create_fixture({
    list_models: () => [
      { id: "tts-1", modalities: ["tts"] },
      { id: "asr-1", modalities: ["asr"] },
    ],
    asr: (input) => {
      received = input;
      return { text: "hi" };
    },
    tts: () => ({}),
  });
  try {
    await fixture.call({ action: "sound.asr",
      args: { url: "https://example.com/a.mp3" },
    });
    assert.equal(received.model.id, "asr-1");
  } finally {
    await fixture.close();
  }
});

test("sound 没有可用模型时明确失败", async () => {
  const fixture = await create_fixture({
    list_models: () => [],
    asr: () => ({ text: "hi" }),
    tts: () => ({}),
  });
  try {
    const result = await fixture.call({ action: "sound.asr",
      args: { url: "https://example.com/a.mp3" },
    });
    assert.equal(result.success, false);
    assert.match(result.error, /no asr model is available/u);
  } finally {
    await fixture.close();
  }
});

test("sound tts 要求音频已落盘并只返回本地路径", async () => {
  const fixture = await create_fixture({
    asr: () => ({ text: "hi" }),
    tts: () => ({
      role: "assistant",
      parts: [{ type: "file", media_type: "audio/mpeg", url: "data:audio/mpeg;base64,Zml4dHVyZQ==" }],
    }),
  });
  try {
    const result = await fixture.call({ action: "sound.tts",
      args: { model: model_ref("tts-1"), text: "hello", voice: "alloy" },
    });
    assert.equal(result.success, true, result.error);
    const [file] = result.data.files;
    assert.deepEqual(result.data, { files: [file] });
    assert.equal(path.dirname(file), path.join(fixture.root, "blocks", "ai", "data", "agents", "sound_agent", "sound", "results"));
    assert.match(path.basename(file), /^[a-f0-9]{64}\.mp3$/u);
    assert.equal(await fs.readFile(file, "utf8"), "fixture");
  } finally {
    await fixture.close();
  }
});

test("sound tts 拒绝服务端指定的本地音频路径", async () => {
  const fixture = await create_fixture({
    asr: () => ({ text: "hi" }),
    tts: () => ({
      role: "assistant",
      parts: [{ type: "file", media_type: "audio/mpeg", url: "/tmp/out.mp3" }],
    }),
  });
  try {
    const result = await fixture.call({ action: "sound.tts",
      args: { model: model_ref("tts-1"), text: "hello" },
    });
    assert.equal(result.success, false);
    assert.match(result.error, /must provide an HTTP\(S\) or data URL/u);
  } finally {
    await fixture.close();
  }
});

test("sound tts 缺少音频 part 时失败", async () => {
  const fixture = await create_fixture({
    asr: () => ({ text: "hi" }),
    tts: () => ({ role: "assistant", parts: [{ type: "text", text: "no audio" }] }),
  });
  try {
    const result = await fixture.call({ action: "sound.tts",
      args: { model: model_ref("tts-1"), text: "hello" },
    });
    assert.equal(result.success, false);
    assert.match(result.error, /must contain an audio file part/u);
  } finally {
    await fixture.close();
  }
});

test("无 Session 的程序化调用被拒绝式审批端口拦下", async () => {
  const fixture = await create_fixture({
    list_models: () => [{ id: "asr-1", modalities: ["asr"] }],
    asr: () => ({ text: "transcribed", durationInSeconds: 1.5 }),
    tts: () => ({}),
  });
  try {
    await add_test_block(fixture.city, create_test_block({
      name: "voice-probe",
      title: "Voice Probe",
      description: "test",
      actions: {
        run: {
          description: "invoke sound asr",
          execute: async ({ context, input }) => {
            const result = await context.city.blocks.run_action({
              block: "ai",
              action: "sound.asr",
              payload: input,
            });
            return {
              success: result.success,
              ...(result.data === undefined ? {} : { data: result.data }),
              ...(result.error ? { error: result.error } : {}),
            };
          },
        },
      },
    }));
    const run = async (payload) =>
      await fixture.city.blocks
        .scope({ agent_id: fixture.agent.id, workspace_id: fixture.workspace.id })
        .run_action({ block: "voice-probe", action: "run", payload });

    // `sound.asr` 声明了审批，而这条程序化入口没有 Session，
    // 因此审批不可用，调用被拦下，而不是默默消耗额度。
    const denied = await run({ url: "https://example.com/a.mp3" });
    assert.equal(denied.success, false);
    assert.match(String(denied.error), /no approval port|no Turn\/Tool Call identity/u);
  } finally {
    await fixture.close();
  }
});
