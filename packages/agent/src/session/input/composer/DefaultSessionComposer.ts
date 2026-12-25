/**
 * 默认 Session Composer。
 *
 * 负责组装当前 Step 的 system、messages 与 tools，并在上下文压力出现时把较旧的稳定
 * Part 折叠进累计摘要 checkpoint。
 *
 * 关键点（中文）
 * - canonical history 由调用方传入，本模块只读取它，从不改写。
 * - 压缩结果只写自己的 checkpoint 派生表；下一次 compose 才会读到新边界。
 * - 自定义压缩算法可以继承本类并只覆盖 `advance_context()`。
 */

import { project_context } from "@/session/context/projection/ContextProjection.js";
import { compact_context } from "@/session/context/compact/CompactExecutor.js";
import type {
  SessionComposer,
  SessionComposeInput,
  SessionContextAdvanceInput,
  SessionContextDiagnostics,
  SessionStepInput,
} from "@/types/session/SessionComposer.js";
import type { ContextCheckpointRow } from "@/types/session/ContextCheckpoint.js";
import { build_composer_system_blocks } from "@/session/input/composer/ComposerAssembly.js";
import { to_system_messages } from "@/session/context/projection/ModelProjection.js";
import {
  initialize_checkpoint_schema,
  read_latest_checkpoint,
} from "@/session/context/compact/CompactCheckpoint.js";

/** 基于 Part 级 checkpoint 的默认 Composer。 */
export class DefaultSessionComposer implements SessionComposer {
  /** Composer 名称，同时作为派生表命名空间。 */
  readonly name = "adaptive_part";

  /** 在上下文管理器中准备发布 Checkpoint 所需的请求快照与写入版本。 */
  readonly uses_checkpoint: boolean = true;

  /** 创建累计摘要 checkpoint 派生表。 */
  async initialize(
    input: Parameters<SessionComposer["initialize"]>[0],
  ): Promise<void> {
    await initialize_checkpoint_schema(input.derived);
  }

  /** 返回显式摘要 system block 与 checkpoint 边界后的 canonical 历史。 */
  async compose(input: SessionComposeInput): Promise<SessionStepInput> {
    const system_blocks = await build_composer_system_blocks(input);
    // 基础 system 不依赖消息；冻结时不读取历史或转换模型消息。
    if (input.purpose === "system") return { system: to_system_messages(system_blocks), system_blocks, messages: [], tools: { ...input.state.tools } };
    const checkpoint = await read_latest_checkpoint(input.derived);
    // 包含 checkpoint 所在 Message，随后按 Part 精确截取，保留同 Message 后续内容。
    const history = await input.read_history(checkpoint?.through_message_sequence);
    const { trailing_block_context, ...context } = await project_context(history, checkpoint, input.session.project_root,
      input.attachment_root, input.state.block_context_fragments);
    return {
      system: to_system_messages(system_blocks),
      system_blocks,
      ...context,
      tools: { ...input.state.tools },
      context_diagnostics: { ...build_diagnostics(this.name, history, checkpoint), trailing_block_context },
    };
  }

  /** 按模型可见语义选择历史，一次生成摘要并提交完整单元边界。 */
  advance_context(input: SessionContextAdvanceInput): ReturnType<SessionComposer["advance_context"]> {
    return compact_context(input);
  }
}

/** 组装当前上下文的只读诊断。 */
function build_diagnostics(
  composer_name: string,
  history: readonly import("@downcity/type").SessionMessage[],
  checkpoint: ContextCheckpointRow | null,
): SessionContextDiagnostics {
  const latest_sequence = history.at(-1)?.sequence;
  return {
    composer_name,
    ...(latest_sequence !== undefined ? { through_sequence: latest_sequence } : {}),
    ...(checkpoint ? { through_part_sequence: checkpoint.through_part_sequence } : {}),
    derived: Boolean(checkpoint),
    ...(checkpoint ? { derivation_id: checkpoint.checkpoint_id } : {}),
  };
}
