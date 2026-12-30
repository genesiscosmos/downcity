/** Block 自有模型配置管理：严格核对 Downtown 引用、文本能力及身份，保存不触发执行。 */
import { z } from "zod";
import { is_model_reference, same_model } from "@downcity/type";
import type { BlockJsonValue, BlockLifecycleContext } from "@downcity/city/block";
import type { BlockModelSnapshot } from "../types/BlockModelConfig.js";

const reference_text = z.string().min(1).refine((value) => value === value.trim(), "模型引用不允许首尾空白");
const reference_schema = z.union([
  z.object({ downtown: reference_text, id: reference_text }).strict(),
  z.object({ client: reference_text, id: reference_text }).strict(),
]);
const save_schema = z.union([
  z.object({ model: z.null() }).strict(),
  z.object({ model: reference_schema, binding_id: z.string().min(1) }).strict(),
]);

/** 两个 Block 使用相同的稳定 action ID，网关已绑定所属 Block。 */
export function register_block_model_config_actions(context: BlockLifecycleContext): void {
  async function snapshot(refresh = false): Promise<BlockModelSnapshot> {
    const config = context.config.get();
    const catalog = await context.downtown?.ai.list({ modality: "text", refresh, signal: context.abort_signal });
    const models = (catalog?.items ?? []).filter((item) => item.modalities.includes("text")).map((item) => ({
      model: item.model, id: item.id, name: item.name, description: item.description, modalities: item.modalities,
      tags: item.tags, source_name: item.source_name, binding_id: item.binding_id,
    }));
    const model = is_model_reference(config.model) ? config.model : undefined;
    const binding_id = typeof config.binding_id === "string" ? config.binding_id : undefined;
    return { ...(model ? { model } : {}), ...(binding_id ? { binding_id } : {}), models,
      available: (config.model === undefined && config.binding_id === undefined) || Boolean(model && binding_id && models.some((item) => same_model(item.model, model) && item.binding_id === binding_id)) };
  }
  const read = async () => await snapshot() as unknown as BlockJsonValue;
  const save = async (raw: BlockJsonValue | undefined): Promise<BlockJsonValue> => {
    const input = save_schema.parse(raw);
    // 保存时重新读取目录，拒绝来源失效、能力变化或身份切换，不静默重绑定。
    if (input.model) {
      const current = await snapshot(true);
      if (!current.models.some((item) => same_model(item.model, input.model) && item.binding_id === input.binding_id)) {
        throw new Error("模型不可用、缺少文本能力或来源身份已变化，请重新选择。");
      }
    }
    const next = { ...context.config.get() };
    delete next.model;
    delete next.binding_id;
    if (input.model) { next.model = { ...input.model }; next.binding_id = input.binding_id; }
    await context.config.set(next);
    return await read();
  };
  for (const action of [{ id: "model.config.read", run: read }, { id: "model.config.save", run: save }]) {
    context.block.action(action);
    context.block.config_action({ ...action, id: `settings.${action.id}` });
  }
}
