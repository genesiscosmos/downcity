/**
 * TaskPromptAssets：task block 静态提示词资产。
 *
 * 关键点（中文）
 * - task prompt 文本真实来源是 `PROMPT.ts.txt`。
 * - 这里统一做 `trim()`，保持 block system 文本行为稳定。
 */

import taskBlockPromptText from "@/task/PROMPT.js";

/**
 * task block 固定 system prompt 文本。
 */
export const TASK_BLOCK_PROMPT = taskBlockPromptText.trim();
