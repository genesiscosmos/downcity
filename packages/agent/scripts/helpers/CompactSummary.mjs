/** 模拟摘要模型的有效最小输出，普通聊天继续使用各用例原始响应。 */
export const compact_summary = ["Goal", "Constraints", "Progress", "Key Decisions", "Next Steps", "Critical Context"]
  .map(heading => `## ${heading}\nNone`).join("\n\n");
