/** 技能检索与读取回执。 */
import { action_sentences, preparing_sentence } from "./SkillCopy.js";
import { with_activity_error } from "@downcity/city/block/react";
import type { BlockActivityDescription, BlockActivityProps, BlockActivityRenderer } from "@downcity/city/block/react";
import { action_of, args_of, call_tone, chinese, data_of, preview } from "@/builtin/renderer/ActivityContent.js";


/** 列表仅展示技能数量。 */
function describe(props: BlockActivityProps): BlockActivityDescription {
  const action = action_of(props);
  const data = data_of(props);
  const args = args_of(props);
  const tone = props.tool.state === "completed" && (data.success === false || data.isError === true) ? "failed" : call_tone(props);
  let sentence = (action_sentences[action] ?? action_sentences.unknown)![tone];
  if (tone === "complete" && action === "list" && Array.isArray(data.skills)) {
    const count = data.skills.length;
    sentence = [`已列出 ${count} 个可用技能`, `Listed ${count} available ${count === 1 ? "skill" : "skills"}`];
  }
  if (props.tool.state === "input-streaming") sentence = preparing_sentence;
  return { title: sentence[chinese(props.locale) ? 0 : 1]!, tone, summary: preview(args.name),
    has_detail: false };
}
/** Skill 自有插槽。 */
export const SKILL_ACTIVITY_RENDERER: BlockActivityRenderer = with_activity_error({ describe });
