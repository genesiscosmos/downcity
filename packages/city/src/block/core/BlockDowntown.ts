/** Block 的 Downtown 能力投影；运行时也只交付允许的方法，避免仅靠类型隐藏管理入口。 */
import type { BlockDowntown } from "@/block/types/BlockDowntown.js";

/** 绑定方法的真实 receiver，同时隐藏底层注册集合、模型注册和资源关闭能力。 */
export function create_block_downtown(downtown: BlockDowntown): BlockDowntown {
  return Object.freeze({
    ai: Object.freeze({
      list: downtown.ai.list.bind(downtown.ai),
      client: downtown.ai.client.bind(downtown.ai),
      decision: downtown.ai.decision.bind(downtown.ai),
      image_create: downtown.ai.image_create.bind(downtown.ai),
      image_result: downtown.ai.image_result.bind(downtown.ai),
      tts: downtown.ai.tts.bind(downtown.ai),
      asr: downtown.ai.asr.bind(downtown.ai),
    }),
    services: Object.freeze({
      list: downtown.services.list.bind(downtown.services),
      describe: downtown.services.describe.bind(downtown.services),
      call: downtown.services.call.bind(downtown.services),
    }),
  });
}
