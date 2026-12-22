/**
 * SystemPromptAssets：system 域静态提示词资产。
 *
 * 关键点（中文）
 * - prompt 文本真实来源是 `*.ts.txt`，build 时自动生成对应 TS 模块。
 * - 这里负责统一做 `trim()`，保证运行时行为稳定。
 */

import core_text from "@/model/prompts/assets/core.prompt.js";
import document from "@/model/prompts/assets/document.prompt.js";

/** SDK 通用行为始终生效，交付方式允许宿主按会话指定。 */
export const core_system_prompt = core_text.trim();
export const default_delivery_prompt = document.trim();
