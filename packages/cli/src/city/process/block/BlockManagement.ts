/**
 * Single Block CLI management boundary. Sources, builds, configuration and runtime
 * receipts share the stable Block ID; no package/project selector or entry remapping.
 */
import { read_city_host_state } from "@downcity/city";
import type { JsonObject } from "@downcity/type";
import { BlockRepository, RootLease, resolve_resource_root, LocalHostClient, ResourceError, type BlockSourceResult, type BlockSourceConfigurationView } from "@downcity/city/local";
import { BlockSourceClient } from "../../resources/BlockSourceClient.js";

/** Safe public catalog item, without config values or secrets. */
export interface ManagedBlock {
  /** Directory, backend and management identity. */
  block_id: string;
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
  details?: Omit<BlockSourceResult, "block_id" | "source" | "name" | "status">;
  /** Saved Git ref, when applicable. */
  ref?: string;
}

/** Project only safe source metadata into the one Block identity. */
export function code_block_view(result: BlockSourceResult): ManagedBlock {
  const { block_id, source, name, status, ...details } = result;
  return { block_id, kind: "code", title: name, description: "", source: source.location, status, details, ...(source.ref ? { ref: source.ref } : {}) };
}

/** Use the running host, or prepare offline under the same product-root lease. */
export class BlockManagement {
  readonly root_path: string;
  readonly repository: BlockRepository;
  readonly code: BlockSourceClient;
  constructor(root?: string) {
    this.root_path = resolve_resource_root(root);
    this.repository = new BlockRepository(this.root_path);
    this.code = new BlockSourceClient(this.root_path);
  }

  async list(): Promise<ManagedBlock[]> {
    // 注册 Commander 命令时不加载所有内建 Block。
    const { create_cli_builtin_block_registrations } = await import("../../runtime/AgentAssembly.js");
    const builtin: ManagedBlock[] = create_cli_builtin_block_registrations().map(({ block }) => ({ block_id: block.name, kind: "builtin", title: block.title || block.name, description: block.description, source: "builtin", status: "builtin" }));
    const custom = (await this.code.call("block.list") as BlockSourceResult[]).map(code_block_view);
    const ids = new Set(builtin.map((item) => item.block_id));
    for (const item of custom) { if (ids.has(item.block_id)) throw new Error(`Block ID conflict: ${item.block_id}`); ids.add(item.block_id); }
    return [...builtin, ...custom].sort((left, right) => left.block_id.localeCompare(right.block_id));
  }

  async resolve(block_id: string): Promise<ManagedBlock> {
    return (await this.list()).find((item) => item.block_id === block_id) ?? code_block_view(await this.code.call("block.show", { block_id }) as BlockSourceResult);
  }

  async install(source: string, ref?: string, operation_id?: string): Promise<ManagedBlock> {
    return code_block_view(await this.code.call("block.add", { source, ref, cwd: process.cwd(), operation_id }) as BlockSourceResult);
  }

  async refresh(block_id: string, operation_id?: string, update_origin = false): Promise<ManagedBlock> {
    if ((await this.resolve(block_id)).kind === "builtin") throw new Error("Builtin Blocks are updated with City");
    return code_block_view(await this.code.call(update_origin ? "block.update" : "block.reload", { block_id, operation_id }) as BlockSourceResult);
  }

  async uninstall(block_id: string, operation_id?: string): Promise<ManagedBlock> {
    if ((await this.resolve(block_id)).kind === "builtin") throw new Error("Builtin Blocks cannot be uninstalled");
    return code_block_view(await this.code.call("block.remove", { block_id, operation_id }) as BlockSourceResult);
  }

  async inspect(block_id: string) { return await this.resolve(block_id); }

  async configuration(block_id: string): Promise<BlockSourceConfigurationView> {
    if ((await this.resolve(block_id)).kind === "code") return await this.code.call("block.configuration", { block_id }) as BlockSourceConfigurationView;
    return { config: await this.builtin_configuration(block_id), fields: [], configured_secrets: [], staged_version: "current", applied_version: "current" };
  }

  async configure(block_id: string, configuration: Record<string, unknown>, secrets: Record<string, string> = {}, operation_id?: string): Promise<unknown> {
    if ((await this.resolve(block_id)).kind === "code") return code_block_view(await this.code.call("block.configure", { block_id, configuration, secrets, operation_id }) as BlockSourceResult);
    if (Object.keys(secrets).length) throw new Error("Private input requires explicitly requested secret fields");
    await this.builtin_configuration(block_id, configuration as JsonObject);
    return { block_id, configured: Object.keys(configuration).length > 0, fields: Object.keys(configuration).sort() };
  }

  async action_target(block_id: string, _entry_id?: string): Promise<string> { return (await this.resolve(block_id)).block_id; }

  private async builtin_configuration(block_id: string, config?: JsonObject): Promise<JsonObject> {
    const client = await LocalHostClient.connect({ root_path: this.root_path });
    if (client) {
      try { return await client.call(config === undefined ? "config.block.get" : "config.block.set", { block_id, ...(config !== undefined ? { config } : {}) }) as JsonObject; }
      finally { await client.close(); }
    }
    const lease = config === undefined ? RootLease.acquire_read(this.root_path) : RootLease.acquire_write(this.root_path);
    try {
      if (await read_city_host_state(this.root_path)) throw new ResourceError("host_unreachable", "City became active; retry through its management channel", 5, true);
      return config === undefined ? this.repository.get_config(block_id) : this.repository.set_config(block_id, config);
    } finally { lease.release(); }
  }
}
