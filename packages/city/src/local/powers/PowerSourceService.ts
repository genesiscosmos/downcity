/** CLI、Desktop IPC 与本机管理通道共用的Power用例白名单，不接收任意对象方法路径。 */
import type { ResourceDispatcher } from "../resources/ManagementChannel.js";
import type { LocalPowerPlatform } from "./LocalPowerPlatform.js";
import type { PowerSourceManager } from "./PowerSourceManager.js";
import { PowerSourceFailure } from "./PowerSourceError.js";

/** Power业务输入统一在共享入口校验。 */
export class PowerSourceService implements ResourceDispatcher {
  readonly capabilities = ["power.list", "power.show", "power.add", "power.reload", "power.update", "power.configure", "power.configuration", "power.remove", "power.operation", "power.definitions", "power.connections", "power.powers"] as const;

  constructor(private readonly manager: PowerSourceManager, private readonly platform?: LocalPowerPlatform) {}

  async dispatch(method: string, input: Record<string, unknown>): Promise<unknown> {
    if (!input || typeof input !== "object" || Array.isArray(input)) throw new PowerSourceFailure("input_invalid", "PowerSource input must be an object", "source", 2);
    const operation_id = optional_string(input.operation_id);
    const id = () => {
      if (typeof input.power_id !== "string" || !input.power_id.trim()) throw new PowerSourceFailure("input_invalid", "A complete power_id is required", "source", 2);
      return input.power_id;
    };
    switch (method) {
      case "power.list": return this.manager.list();
      case "power.powers": return this.platform?.power_catalog() ?? [];
      case "power.definitions": return this.platform?.definitions().map((definition) => ({ id: definition.id, name: definition.name, description: definition.description ?? "", model_id: definition.behavior.model?.id ?? null })) ?? [];
      case "power.connections": return this.platform?.connections() ?? { items: [], unavailable: false };
      case "power.show": return this.manager.show(id());
      case "power.configuration": return await this.manager.configuration(id());
      case "power.operation": {
        if (!operation_id) throw new PowerSourceFailure("input_invalid", "operation_id is required", "source", 2);
        return this.manager.operation(operation_id);
      }
      case "power.add": {
        if (typeof input.source !== "string") throw new PowerSourceFailure("input_invalid", "An Power source is required", "source", 2);
        return await this.manager.add(input.source, optional_string(input.cwd), optional_string(input.ref), operation_id);
      }
      case "power.update": return await this.manager.update(id(), operation_id);
      case "power.reload": return await this.manager.reload(id(), operation_id);
      case "power.remove": return await this.manager.remove(id(), operation_id);
      case "power.configure": {
        const configuration = input.configuration;
        if (!configuration || typeof configuration !== "object" || Array.isArray(configuration)) throw new PowerSourceFailure("input_invalid", "configuration must be a JSON object", "source", 2);
        const secrets = input.secrets ?? {};
        if (!secrets || typeof secrets !== "object" || Array.isArray(secrets)) throw new PowerSourceFailure("input_invalid", "secrets must be an object of requested string fields", "source", 2);
        return await this.manager.configure(id(), configuration as Record<string, unknown>, operation_id, secrets as Record<string, string>);
      }
      default: throw new PowerSourceFailure("capability_missing", "Current host does not support this Power operation", "host", 5);
    }
  }
}

/** 可选参数一旦出现必须有正确类型，不静默忽略。 */
function optional_string(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !value.trim()) throw new PowerSourceFailure("input_invalid", "PowerSource string arguments must be nonempty strings", "source", 2);
  return value;
}
