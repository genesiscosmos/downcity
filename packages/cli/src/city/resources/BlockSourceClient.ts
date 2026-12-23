/**
 * 扩展命令的本机路由。已有宿主只走其管理通道，禁止失败后离线越权；
 * 无宿主时显式取得租约，只准备快照和登记，不执行入口或创建 City。
 */
import path from "node:path";
import fs from "node:fs";
import { read_city_host_state } from "@downcity/city";
import { RootLease, LocalDatabase, BlockSourceRepository, BlockSourceManager, BlockSourceService, resolve_resource_root, LocalHostClient, resolve_block_source_host_modules, normalize_block_source, BlockSourceFailure } from "@downcity/city/local";

/** 生命周期只覆盖单次 CLI 调用，在线状态由实际宿主投影。 */
export class BlockSourceClient {
  readonly root_path: string;

  constructor(root?: string) { this.root_path = resolve_resource_root(root); }

  async call(method: string, input: Record<string, unknown> = {}): Promise<unknown> {
    if (method === "block.add" && typeof input.source === "string") {
      const source = await normalize_block_source(input.source, process.cwd(), typeof input.ref === "string" ? input.ref : undefined);
      if (source.kind === "local") input = { ...input, source: source.location, cwd: process.cwd() };
    }
    const client = await LocalHostClient.connect({ root_path: this.root_path });
    if (client) {
      try { return await client.call(method, input, { timeout_ms: 360000 }); }
      finally { await client.close(); }
    }
    const readonly = ["block.list", "block.show", "block.operation", "block.configuration", "block.definitions", "block.connections", "block.blocks"].includes(method);
    if (readonly && !fs.existsSync(path.join(this.root_path, "blocks"))) {
      if (["block.list", "block.blocks"].includes(method)) return [];
      throw new BlockSourceFailure("block_not_found", "BlockSource project was not found", "source", 2);
    }
    if (["block.definitions", "block.connections", "block.select_connection"].includes(method)) throw new BlockSourceFailure("host_required", "Capability selection requires a running host; offline commands never execute entries", "host", 5);
    // 离线管理才需要检查内建 ID；先加载依赖，再取得短期租约。
    const { create_cli_builtin_block_registrations } = await import("../runtime/AgentAssembly.js");
    const lease = readonly ? RootLease.acquire_read(this.root_path) : RootLease.acquire_write(this.root_path);
    let database: LocalDatabase | undefined;
    try {
      if (await read_city_host_state(this.root_path)) throw new BlockSourceFailure("host_unreachable", "A host became active; retry through its management channel", "host", 5);
      const repository = new BlockSourceRepository(this.root_path, !readonly);
      const manager = new BlockSourceManager(repository, { root_path: this.root_path, assert_block_id: (block_id) => { if (create_cli_builtin_block_registrations().some((registration) => registration.block.name === block_id)) throw new Error(`Block ID conflict: ${block_id}`); }, host_modules: readonly ? {} : resolve_block_source_host_modules() });
      return await new BlockSourceService(manager).dispatch(method, input);
    } finally { database?.close(); lease.release(); }
  }
}
