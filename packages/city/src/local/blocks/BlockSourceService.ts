/** CLI、Desktop IPC 与本机管理通道共用的Block用例白名单，不接收任意对象方法路径。 */
import type { ResourceDispatcher } from "../resources/ManagementChannel.js";
import type { LocalBlockPlatform } from "./LocalBlockPlatform.js";
import type { BlockSourceManager } from "./BlockSourceManager.js";
import { BlockSourceFailure } from "./BlockSourceError.js";

/** One capability list for the local client and dispatcher. */
const source_methods = ["block.list", "block.show", "block.add", "block.reload", "block.update", "block.configure", "block.configuration", "block.remove", "block.operation", "block.definitions", "block.connections", "block.blocks"] as const;

/** Bind only the registered source operations; no dynamic host property lookup. */
export function source_client(call: (method: string, input: Record<string, unknown>) => Promise<unknown>) {
  return Object.fromEntries(source_methods.map(method => [method.slice(6),
    (input: Record<string, unknown> = {}) => call(method, input)])) as {
      /** Each action accepts the corresponding BlockSourceService request object. */
      readonly [K in typeof source_methods[number] as K extends `block.${infer Name}` ? Name : never]: (input?: Record<string, unknown>) => Promise<unknown>;
    };
}

/** Block业务输入统一在共享入口校验。 */
export class BlockSourceService implements ResourceDispatcher {
  readonly capabilities = source_methods;

  constructor(private readonly manager: BlockSourceManager, private readonly platform?: LocalBlockPlatform) {}

  async dispatch(method: string, input: Record<string, unknown>): Promise<unknown> {
    if (!input || typeof input !== "object" || Array.isArray(input)) throw new BlockSourceFailure("input_invalid", "BlockSource input must be an object", "source", 2);
    const operation_id = optional_string(input.operation_id);
    const id = () => {
      if (typeof input.block_id !== "string" || !input.block_id.trim()) throw new BlockSourceFailure("input_invalid", "A complete block_id is required", "source", 2);
      return input.block_id;
    };
    switch (method) {
      case "block.list": return this.manager.list();
      case "block.blocks": return this.platform?.block_catalog() ?? [];
      case "block.definitions": return this.platform?.definitions().map((definition) => ({ id: definition.id, name: definition.name, description: definition.description ?? "", model_id: definition.behavior.model?.id ?? null })) ?? [];
      case "block.connections": return this.platform?.connections() ?? { items: [], unavailable: false };
      case "block.show": return this.manager.show(id());
      case "block.configuration": return await this.manager.configuration(id());
      case "block.operation": {
        if (!operation_id) throw new BlockSourceFailure("input_invalid", "operation_id is required", "source", 2);
        return this.manager.operation(operation_id);
      }
      case "block.add": {
        if (typeof input.source !== "string") throw new BlockSourceFailure("input_invalid", "An Block source is required", "source", 2);
        return await this.manager.add(input.source, optional_string(input.cwd), optional_string(input.ref), operation_id);
      }
      case "block.update": return await this.manager.update(id(), operation_id);
      case "block.reload": return await this.manager.reload(id(), operation_id);
      case "block.remove": return await this.manager.remove(id(), operation_id);
      case "block.configure": {
        const configuration = input.configuration;
        if (!configuration || typeof configuration !== "object" || Array.isArray(configuration)) throw new BlockSourceFailure("input_invalid", "configuration must be a JSON object", "source", 2);
        const secrets = input.secrets ?? {};
        if (!secrets || typeof secrets !== "object" || Array.isArray(secrets)) throw new BlockSourceFailure("input_invalid", "secrets must be an object of requested string fields", "source", 2);
        return await this.manager.configure(id(), configuration as Record<string, unknown>, operation_id, secrets as Record<string, string>);
      }
      default: throw new BlockSourceFailure("capability_missing", "Current host does not support this Block operation", "host", 5);
    }
  }
}

/** 可选参数一旦出现必须有正确类型，不静默忽略。 */
function optional_string(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !value.trim()) throw new BlockSourceFailure("input_invalid", "BlockSource string arguments must be nonempty strings", "source", 2);
  return value;
}
