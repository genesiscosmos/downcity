/** 内置 AI 动作的选模边界。只把公开目录投影交给模型，授权绑定始终留在 Town 请求中。 */
import { parse_model_source, same_model, type DowntownModelReference } from "@downcity/type";
import type { BlockContext } from "@/block/types/BlockContext.js";
import type { TownModelEntry } from "@/town/types/TownModels.js";
import { CityActionError } from "./CityAction.js";

/** 先检查禁用，再应用显式选择。仅同一来源、同一模型可沿用原授权和默认参数。 */
export function select_ai_model<P extends "image" | "asr" | "tts">(
  context: BlockContext, purpose: P, explicit?: DowntownModelReference,
) {
  const config = context.city.resolve_ai_model?.(purpose);
  if (config === null) {
    throw new CityActionError({ code: "unsupported_action", message: `${purpose} is disabled.` });
  }
  const configured = config && parse_model_source(config.source);
  if (explicit && !same_model(explicit, configured)) return { model: explicit, config: undefined };
  if (configured && !("downtown" in configured)) {
    throw new CityActionError({ code: "unsupported_action", message: `The configured ${purpose} model is unavailable.` });
  }
  return { model: configured, config };
}

/** 按目录项投影，避免跨来源同名模型混淆；不透传来源状态、授权或服务自定义元数据。 */
export function public_ai_models(entries: TownModelEntry[]) {
  return {
    items: entries.flatMap(({ model, name, description, modalities, tags, source_name }) => {
      if (!("downtown" in model)) return [];
      return [{
        id: model.id, model: { downtown: model.downtown, id: model.id },
        source_id: model.downtown, source_name,
        name: name?.trim() || model.id, description, modalities, tags,
      }];
    }),
  };
}
