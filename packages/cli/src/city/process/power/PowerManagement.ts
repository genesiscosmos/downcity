/**
 * Single Power CLI management boundary. Sources, builds, configuration and runtime
 * receipts share the stable Power ID; no package/project selector or entry remapping.
 */
import { read_city_host_state } from "@downcity/city";
import type { JsonObject } from "@downcity/type";
import { PowerRepository, RootLease, resolve_resource_root, LocalHostClient, ResourceError, type PowerSourceResult, type PowerSourceConfigurationView } from "@downcity/city/local";
import { PowerSourceClient } from "../../resources/PowerSourceClient.js";

/** Safe public catalog item, without config values or secrets. */
export interface ManagedPower {
  /** Directory, backend and management identity. */
  power_id: string;
  /** Publishing origin; never a separate lifecycle protocol. */
  kind: "builtin" | "code";
  /** Human-readable name. */
  title: string;
  /** Capability description. */
  description: string;
  /** Saved source location or builtin marker. */
  source: string;
  /** Observed runtime state; prepared artifacts are not active instances. */
  status: string;
  /** Source/build/operation diagnostics, excluding private configuration. */
  details?: Omit<PowerSourceResult, "power_id" | "source" | "name" | "status">;
  /** Saved Git ref, when applicable. */
  ref?: string;
}

/** Project only safe source metadata into the one Power identity. */
export function code_power_view(result: PowerSourceResult): ManagedPower {
  const { power_id, source, name, status, ...details } = result;
  return { power_id, kind: "code", title: name, description: "", source: source.location, status, details, ...(source.ref ? { ref: source.ref } : {}) };
}

/** Use the running host, or prepare offline under the same product-root lease. */
export class PowerManagement {
  readonly root_path: string;
  readonly repository: PowerRepository;
  readonly code: PowerSourceClient;
  constructor(root?: string) {
    this.root_path = resolve_resource_root(root);
    this.repository = new PowerRepository(this.root_path);
    this.code = new PowerSourceClient(this.root_path);
  }

  async list(): Promise<ManagedPower[]> {
    // 注册 Commander 命令时不加载所有内建 Power。
    const { create_cli_builtin_power_registrations } = await import("../../runtime/AgentAssembly.js");
    const builtin: ManagedPower[] = create_cli_builtin_power_registrations().map(({ power }) => ({ power_id: power.name, kind: "builtin", title: power.title || power.name, description: power.description, source: "builtin", status: "builtin" }));
    const custom = (await this.code.call("power.list") as PowerSourceResult[]).map(code_power_view);
    const ids = new Set(builtin.map((item) => item.power_id));
    for (const item of custom) { if (ids.has(item.power_id)) throw new Error(`Power ID conflict: ${item.power_id}`); ids.add(item.power_id); }
    return [...builtin, ...custom].sort((left, right) => left.power_id.localeCompare(right.power_id));
  }

  async resolve(power_id: string): Promise<ManagedPower> {
    return (await this.list()).find((item) => item.power_id === power_id) ?? code_power_view(await this.code.call("power.show", { power_id }) as PowerSourceResult);
  }

  async install(source: string, ref?: string, operation_id?: string): Promise<ManagedPower> {
    return code_power_view(await this.code.call("power.add", { source, ref, cwd: process.cwd(), operation_id }) as PowerSourceResult);
  }

  async refresh(power_id: string, operation_id?: string, update_origin = false): Promise<ManagedPower> {
    if ((await this.resolve(power_id)).kind === "builtin") throw new Error("Builtin Powers are updated with City");
    return code_power_view(await this.code.call(update_origin ? "power.update" : "power.reload", { power_id, operation_id }) as PowerSourceResult);
  }

  async uninstall(power_id: string, operation_id?: string): Promise<ManagedPower> {
    if ((await this.resolve(power_id)).kind === "builtin") throw new Error("Builtin Powers cannot be uninstalled");
    return code_power_view(await this.code.call("power.remove", { power_id, operation_id }) as PowerSourceResult);
  }

  async inspect(power_id: string) { return await this.resolve(power_id); }

  async configuration(power_id: string): Promise<PowerSourceConfigurationView> {
    if ((await this.resolve(power_id)).kind === "code") return await this.code.call("power.configuration", { power_id }) as PowerSourceConfigurationView;
    return { config: await this.builtin_configuration(power_id), fields: [], configured_secrets: [], staged_version: "current", applied_version: "current" };
  }

  async configure(power_id: string, configuration: Record<string, unknown>, secrets: Record<string, string> = {}, operation_id?: string): Promise<unknown> {
    if ((await this.resolve(power_id)).kind === "code") return code_power_view(await this.code.call("power.configure", { power_id, configuration, secrets, operation_id }) as PowerSourceResult);
    if (Object.keys(secrets).length) throw new Error("Private input requires explicitly requested secret fields");
    await this.builtin_configuration(power_id, configuration as JsonObject);
    return { power_id, configured: Object.keys(configuration).length > 0, fields: Object.keys(configuration).sort() };
  }

  async action_target(power_id: string, _entry_id?: string): Promise<string> { return (await this.resolve(power_id)).power_id; }

  private async builtin_configuration(power_id: string, config?: JsonObject): Promise<JsonObject> {
    const client = await LocalHostClient.connect({ root_path: this.root_path });
    if (client) {
      try { return await client.call(config === undefined ? "config.power.get" : "config.power.set", { power_id, ...(config !== undefined ? { config } : {}) }) as JsonObject; }
      finally { await client.close(); }
    }
    const lease = config === undefined ? RootLease.acquire_read(this.root_path) : RootLease.acquire_write(this.root_path);
    try {
      if (await read_city_host_state(this.root_path)) throw new ResourceError("host_unreachable", "City became active; retry through its management channel", 5, true);
      return config === undefined ? this.repository.get_config(power_id) : this.repository.set_config(power_id, config);
    } finally { lease.release(); }
  }
}
