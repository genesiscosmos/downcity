/** 配置需求使用专用异常，普通Block错误不会被误当成待配置请求。 */
import type { BlockSourceConfigurationField } from "../types/BlockModule.js";
import { BlockSourceFailure } from "./BlockSourceError.js";

/** 宿主识别的结构化请求；不携带字段值或秘密。 */
export class BlockSourceConfigurationRequest extends BlockSourceFailure {
  constructor(readonly fields: readonly BlockSourceConfigurationField[]) {
    super("configuration_required", "BlockSource requires configuration", "load", 3, { fields: fields.map((field) => ({ name: field.name, description: field.description, secret: field.secret === true })) });
    const names = new Set<string>();
    for (const field of fields) {
      if (!/^[a-z][a-z0-9_]*$/u.test(field.name) || !field.description?.trim() || names.has(field.name)) throw new BlockSourceFailure("configuration_invalid", "Configuration fields require unique snake_case names and descriptions", "load", 2);
      names.add(field.name);
    }
  }
}
