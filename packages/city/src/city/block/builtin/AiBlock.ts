/**
 * AI Block：City 自己拥有的图像与语音能力的具名 block。
 *
 * 关键点（中文）
 * - 模型侧工具名是 `ai`；动作 id 由组名拼成，与拆分前完全一致：
 *   `image.*`、`sound.*`。
 * - 这些动作会消耗额度或写文件，各自动作自行声明 `access` 与 `approval`。
 * - 能力由 BlockContext.city.town 的受限模型路由提供；路由未配置时返回 `unsupported_action`。
 */

import type { CityActionGroup } from "@/city/block/builtin/CityActionGroup.js";
import { CityGroupBlock } from "@/city/block/builtin/CityGroupBlock.js";
import { ImageGroup } from "@/city/block/builtin/groups/image/ImageGroup.js";
import { SoundGroup } from "@/city/block/builtin/groups/sound/SoundGroup.js";

/** AI Block：通过 City 持有的模型生成图片、转写与合成语音。 */
export class AiBlock extends CityGroupBlock {
  readonly name = "ai";
  readonly title = "AI";
  readonly description =
    "City-owned generation models: image generation and speech recognition/synthesis.";

  constructor() {
    super(create_ai_action_groups());
  }
}

/** 创建 AI Block 的动作组；顺序即模型侧索引顺序。 */
function create_ai_action_groups(): CityActionGroup[] {
  return [new ImageGroup(), new SoundGroup()];
}
