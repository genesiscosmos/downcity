/** 模型能力筛选，不包含宿主草稿配置策略。 */
import { same_model, type ModelReference } from "@downcity/type";
import type { ModelSummary, ModelDisplayPreferences } from "../../types/model-controls";
/** 聊天目录与宿主可共用同一文字能力判定。 */
export function is_text_model(model: Pick<ModelSummary, "modalities">): boolean {
  return model.modalities.some((modality) => ["text", "stream", "openai"].includes(modality.toLowerCase()));
}

/** 快捷区优先展示可用的默认模型、收藏和最近记录，按来源去重；当前模型单独绘制并占用一个位置。 */
export function quick_models(models: readonly ModelSummary[], preferences: ModelDisplayPreferences, default_model?: ModelReference | null, current?: ModelReference | null) {
  const items: ModelSummary[] = [];
  const refs = [default_model, ...(preferences.favorite_models ?? []), ...(preferences.recent_models?.slice(0, 5) ?? [])];
  for (const ref of refs) {
    if (!ref || same_model(ref, current) || items.some(item => same_model(item.model, ref))) continue;
    const item = models.find(candidate => same_model(candidate.model, ref));
    if (item) items.push(item);
    if (items.length === (current ? 7 : 8)) break;
  }
  return items;
}
