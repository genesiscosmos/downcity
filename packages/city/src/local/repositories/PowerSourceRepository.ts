/**
 * Power-owned runtime state. Each powers/<id>/.runtime/state.json is the sole durable
 * source/build/operation record. Product databases hold no duplicate installation state.
 * The product's root lease coordinates writers; reads never create or migrate files.
 */
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { PowerSourceRecord, PowerSourceOperation } from "../types/PowerSource.js";
import { normalize_power_id } from "./AgentRepository.js";

/** Atomic state envelope; operations and target build commit together. */
interface PowerSourceState {
  /** Durable source and target, never used as proof of a running instance. */
  record: PowerSourceRecord;
  /** Idempotent operation receipts keyed by their original operation ID. */
  operations: Record<string, PowerSourceOperation>;
}

/** File repository; callers explicitly supply the product data root. */
export class PowerSourceRepository {
  constructor(private readonly root_path: string, private readonly writable = false) {}

  private filename(power_id: string): string {
    return path.join(this.root_path, "powers", normalize_power_id(power_id), ".runtime", "state.json");
  }

  private state(power_id: string): PowerSourceState | null {
    const filename = this.filename(power_id);
    if (!fs.existsSync(filename)) return null;
    const state = JSON.parse(fs.readFileSync(filename, "utf8")) as PowerSourceState;
    if (state.record?.power_id !== power_id) throw new Error(`Power runtime identity mismatch: ${power_id}`);
    return state;
  }

  /** Query a stable identity, including a previously removed Power. */
  get(power_id: string): PowerSourceRecord | null { return this.state(power_id)?.record ?? null; }

  /** Locate the saved origin without importing author code. */
  find_source(identity: string): PowerSourceRecord | null {
    return this.list(true).find((record) => record.source.identity === identity) ?? null;
  }

  /** Enumerate only runtime records; builtin data-only directories remain untouched. */
  list(include_removed = false): PowerSourceRecord[] {
    const directory = path.join(this.root_path, "powers");
    if (!fs.existsSync(directory)) return [];
    return fs.readdirSync(directory, { withFileTypes: true }).filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
      .map((entry) => this.get(entry.name)).filter((record): record is PowerSourceRecord => Boolean(record && (include_removed || record.status !== "removed")))
      .sort((left, right) => left.power_id.localeCompare(right.power_id));
  }

  /** Persist the target without modifying any editable source or business data. */
  save(record: PowerSourceRecord): void {
    this.write({ record, operations: this.state(record.power_id)?.operations ?? {} });
  }

  /** Recover an accepted receipt across a disconnected management client. */
  get_operation(operation_id: string): PowerSourceOperation | null {
    for (const record of this.list(true)) {
      const operation = this.state(record.power_id)?.operations[operation_id];
      if (operation) return operation;
    }
    return null;
  }

  /** Commit the operation and startup target in one same-filesystem rename. */
  commit(record: PowerSourceRecord, operation: PowerSourceOperation): void {
    this.write({ record, operations: { ...this.state(record.power_id)?.operations, [operation.operation_id]: operation } });
  }

  private write(state: PowerSourceState): void {
    if (!this.writable) throw new Error("Power runtime repository is read-only");
    const filename = this.filename(state.record.power_id);
    fs.mkdirSync(path.dirname(filename), { recursive: true, mode: 0o700 });
    const temporary = `${filename}.${randomUUID()}.tmp`;
    try {
      fs.writeFileSync(temporary, JSON.stringify(state), { mode: 0o600, flag: "wx" });
      fs.renameSync(temporary, filename);
    } finally { fs.rmSync(temporary, { force: true }); }
  }
}
