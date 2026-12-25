/**
 * 上下文 checkpoint 的派生表读写。
 *
 * checkpoint 将摘要、有限的历史原文和覆盖边界一起提交。它属于 Composer 自己的派生
 * 数据：按 namespace 与协议版本读取，不匹配时返回空，从 canonical history 重新累积。
 * schema 由存储拥有者管理，Composer 不执行 DDL 或删除历史表。
 */

import { generate_id } from "@/utils/Id.js";
import { z } from "zod";
import type { AdaptiveContextCheckpoint, RetainedContextInput } from "@/types/session/ContextCheckpoint.js";
import type { SessionDerivedStore } from "@/types/store/SessionStorage.js";

/** checkpoint 派生协议版本；读取只匹配该版本，不修改其他版本记录。 */
export const CHECKPOINT_SCHEMA_VERSION = 3;

/** 派生表的 summary 列由 Composer 独占编解码；原文绝不拼进 system 摘要。 */
const checkpoint_body = z.object({
  summary: z.string().min(1),
  retained: z.array(z.object({
    kind: z.enum(["user", "runtime"]), id: z.string(), turn_id: z.string().optional(), text: z.string(),
  }).strict()),
}).strict();

/** 验证当前命名空间的派生读取能力，不创建或重建表。 */
export async function initialize_checkpoint_schema(
  derived: SessionDerivedStore,
): Promise<void> {
  await derived.read_checkpoint(CHECKPOINT_SCHEMA_VERSION);
}

/** 读取当前版本位置最靠后的累计 checkpoint。 */
export async function read_latest_checkpoint(
  derived: SessionDerivedStore,
): Promise<AdaptiveContextCheckpoint | null> {
  const row = await derived.read_checkpoint(CHECKPOINT_SCHEMA_VERSION);
  return row ? { ...row, ...checkpoint_body.parse(JSON.parse(row.summary)) } : null;
}

export type CheckpointGuard = import("@/types/store/AgentSessionConfiguration.js").CheckpointGuard;

/** 在读取 canonical history 前调用；传入本次压缩将新增的 running Action ID。 */
export async function read_checkpoint_guard(derived: SessionDerivedStore, action_id?: string): Promise<CheckpointGuard> {
  return derived.read_checkpoint_guard(action_id);
}

/** 仅在历史与前驱均未过期时追加，冲突由存储层抛出。 */
export async function insert_checkpoint(
  derived: SessionDerivedStore,
  input: {
    /** 边界所属 Message 标识。 */
    through_message_id: string;
    /** 边界所属 Message sequence。 */
    through_message_sequence: number;
    /** 边界 Part sequence。 */
    through_part_sequence: number;
    /** 截至边界的累计摘要正文。 */
    summary: string;
    /** 从本次成功选区的实际边界之前选出的输入原文。 */
    retained: RetainedContextInput[];
  },
  guard: CheckpointGuard,
  previous_checkpoint_id: string | null,
): Promise<void> {
  const { summary, retained, ...boundary } = input;
  await derived.insert_checkpoint({
    ...boundary, summary: JSON.stringify({ summary, retained }), checkpoint_id: `checkpoint:${generate_id()}`,
    schema_version: CHECKPOINT_SCHEMA_VERSION, created_at: Date.now(),
  }, guard, previous_checkpoint_id);
}
