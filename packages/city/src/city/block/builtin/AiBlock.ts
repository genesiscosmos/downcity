/**
 * AI Block：City 自己拥有的图像与语音能力的具名 block。
 *
 * 关键点（中文）
 * - 模型侧工具名是 `ai`；动作按业务命名：
 *   `image.*`、`sound.*`。
 * - 这些动作会消耗额度或写文件，各自动作自行声明 `access` 与 `approval`。
 * - 能力由 BlockContext.city.downtown 的受限模型路由提供；路由未配置时返回 `unsupported_action`。
 */

import type { BlockDefinition } from "@/block/index.js";
import { image_actions, image_system } from "./groups/image/ImageGroup.js";
import { sound_actions, sound_system } from "./groups/sound/SoundGroup.js";

/** AI Block：通过 City 持有的模型生成图片、转写与合成语音。 */
export class AiBlock implements BlockDefinition {
  readonly name = "ai";
  readonly title = "AI";
  readonly description =
    "City-owned generation models: image generation and speech recognition/synthesis.";

  readonly actions = { ...image_actions(), ...sound_actions() };

  system(): string {
    return `${image_system}\n\n${sound_system}`;
  }
}
