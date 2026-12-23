/**
 * Block-owned runtime state. Each blocks/<id>/.runtime/state.json is the sole durable
 * source/build/operation record. Product databases hold no duplicate installation state.
 * The product's root lease coordinates writers; reads never create or migrate files.
 */
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { BlockSourceRecord, BlockSourceOperation } from "../types/BlockSource.js";
import { normalize_block_id } from "./AgentRepository.js";

/** Atomic state envelope; operations and target build commit together. */
interface BlockSourceState {
  /** Durable source and target, never used as proof of a running instance. */
  record: BlockSourceRecord;
  /** Idempotent operation receipts keyed by their original operation ID. */
  operations: Record<string, BlockSourceOperation>;
}

/** File repository; callers explicitly supply the product data root. */
export class BlockSourceRepository {
  constructor(private readonly root_path: string, private readonly writable = false) {}

  private filename(block_id: string): string {
    return path.join(this.root_path, "blocks", normalize_block_id(block_id), ".runtime", "state.json");
  }

  private state(block_id: string): BlockSourceState | null {
    const filename = this.filename(block_id);
    if (!fs.existsSync(filename)) return null;
    const state = JSON.parse(fs.readFileSync(filename, "utf8")) as BlockSourceState;
    if (state.record?.block_id !== block_id) throw new Error(`Block runtime identity mismatch: ${block_id}`);
    return state;
  }

  /** Query a stable identity, including a previously removed Block. */
  get(block_id: string): BlockSourceRecord | null { return this.state(block_id)?.record ?? null; }

  /** Locate the saved origin without importing author code. */
  find_source(identity: string): BlockSourceRecord | null {
    return this.list(true).find((record) => record.source.identity === identity) ?? null;
  }

  /** Enumerate only runtime records; builtin data-only directories remain untouched. */
  list(include_removed = false): BlockSourceRecord[] {
    const directory = path.join(this.root_path, "blocks");
    if (!fs.existsSync(directory)) return [];
    return fs.readdirSync(directory, { withFileTypes: true }).filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
      .map((entry) => this.get(entry.name)).filter((record): record is BlockSourceRecord => Boolean(record && (include_removed || record.status !== "removed")))
      .sort((left, right) => left.block_id.localeCompare(right.block_id));
  }

  /** Persist the target without modifying any editable source or business data. */
  save(record: BlockSourceRecord): void {
    this.write({ record, operations: this.state(record.block_id)?.operations ?? {} });
  }

  /** Recover an accepted receipt across a disconnected management client. */
  get_operation(operation_id: string): BlockSourceOperation | null {
    for (const record of this.list(true)) {
      const operation = this.state(record.block_id)?.operations[operation_id];
      if (operation) return operation;
    }
    return null;
  }

  /** Commit the operation and startup target in one same-filesystem rename. */
  commit(record: BlockSourceRecord, operation: BlockSourceOperation): void {
    this.write({ record, operations: { ...this.state(record.block_id)?.operations, [operation.operation_id]: operation } });
  }

  private write(state: BlockSourceState): void {
    if (!this.writable) throw new Error("Block runtime repository is read-only");
    const filename = this.filename(state.record.block_id);
    fs.mkdirSync(path.dirname(filename), { recursive: true, mode: 0o700 });
    const temporary = `${filename}.${randomUUID()}.tmp`;
    try {
      fs.writeFileSync(temporary, JSON.stringify(state), { mode: 0o600, flag: "wx" });
      fs.renameSync(temporary, filename);
    } finally { fs.rmSync(temporary, { force: true }); }
  }
}
