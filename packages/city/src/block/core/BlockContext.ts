/**
 * BlockContext 构造。
 *
 * 关键点（中文）
 * - 本模块只做「把已解析的值装成一个 BlockContext」，不做反查、不分配存储。
 *   反查与分配属于容器职责，由 `BlockRuntimeHost` 实现者完成。
 * - 活值（Workspace env、Agent instruction）通过 getter 延迟读取，与快照语义区分。
 * - 嵌套 block 调用沿用本次调用的来源身份，因此组合 block 不会丢掉交互能力。
 */

import type { FileSystem } from "@/workspace/index.js";
import type {
  BlockJsonObject,
  BlockJsonValue,
  BlockNotificationPublisher,
  BlockSessionHandle,
} from "@/block/index.js";
import type { BlockAgentHandle, BlockCityHandle, BlockLogger, BlockWorkspaceHandle } from "@/block/types/BlockContext.js";
import type { BlockCall } from "@/block/types/BlockCall.js";
import type { StepSnapshot } from "@/block/types/StepSnapshot.js";
import { BlockContext } from "@/block/types/BlockContext.js";
import { redact_public_value } from "./BlockPrivateValues.js";

/** BlockContext 构造输入；全部字段都已由容器解析完成。 */
export interface CreateBlockContextInput {
  /** City 为本次调用提供的统一领域能力。 */
  readonly city: BlockCityHandle;
  /** 从 City 目录绑定的当前 Agent 句柄。 */
  readonly agent: BlockAgentHandle;
  /** 从 City 目录绑定的当前 Workspace 句柄。 */
  readonly workspace?: BlockWorkspaceHandle;
  /** 当前 Block 私有数据根路径。 */
  readonly data_path: string;
  /** 当前 Block 私有数据文件端口。 */
  readonly data_files: FileSystem;
  /** 从本次 Block 作用域投影的受限记录接口。 */
  readonly data_records?: import("@downcity/type/workspace").StorageRecords;
  /** 当前调用所属 Session 句柄；非 Session 调用时为空。 */
  readonly session?: BlockSessionHandle;
  /** 当前调用所属 Turn 句柄；非 Turn 调用时为空。 */
  readonly turn?: BlockContext["turn"];
  /** 本步冻结的事实。 */
  readonly snapshot: StepSnapshot;
  /** Downcity 用户级数据根目录。 */
  readonly data_root_path: string;
  /** 本次调用的身份与执行面。 */
  readonly call: BlockCall;
  /** 当前 Block 业务配置。 */
  readonly config: BlockJsonObject;
  /** 当前执行范围日志器。 */
  readonly logger: BlockLogger;
  /** 当前 Block 通知端口。 */
  readonly notifications?: BlockNotificationPublisher;
}

/** 把已解析的值装成一次调用的 BlockContext。 */
export function create_block_context(input: CreateBlockContextInput): BlockContext {
  return new BlockContext({
    city: input.city,
    agent: input.agent,
    ...(input.workspace ? { workspace: input.workspace } : {}),
    ...(input.session ? { session: input.session } : {}),
    ...(input.turn ? { turn: input.turn } : {}),
    snapshot: input.snapshot,
    data_root_path: input.data_root_path,
    call: input.call,
    storage: { path: input.data_path, files: input.data_files, ...(input.data_records ? { records: input.data_records } : {}) },
    config: input.config,
    // Redact before calling the Agent logger, which may persist immediately.
    logger: {
      log: (level, message, details) => input.logger.log(
        level,
        redact_public_value(message, input.call.interactions),
        redact_public_value(details, input.call.interactions),
      ),
      debug: (message, details) => input.logger.debug(
        redact_public_value(message, input.call.interactions),
        redact_public_value(details, input.call.interactions),
      ),
      info: (message, details) => input.logger.info(
        redact_public_value(message, input.call.interactions),
        redact_public_value(details, input.call.interactions),
      ),
      warn: (message, details) => input.logger.warn(
        redact_public_value(message, input.call.interactions),
        redact_public_value(details, input.call.interactions),
      ),
      error: (message, details) => input.logger.error(
        redact_public_value(message, input.call.interactions),
        redact_public_value(details, input.call.interactions),
      ),
    },
    ...(input.notifications ? { notifications: input.notifications } : {}),
  });
}

/** 深拷贝并冻结 Block 配置，避免调用方修改当前执行快照。 */
export function freeze_block_config(input: BlockJsonObject): BlockJsonObject {
  return freeze_json_value(structuredClone(input)) as BlockJsonObject;
}

/** 递归冻结一个 JSON 值。 */
function freeze_json_value(input: BlockJsonValue): BlockJsonValue {
  if (Array.isArray(input)) {
    return Object.freeze(input.map((value) => freeze_json_value(value))) as BlockJsonValue[];
  }
  if (input !== null && typeof input === "object") {
    return Object.freeze(Object.fromEntries(
      Object.entries(input).map(([key, value]) => [key, freeze_json_value(value)]),
    )) as BlockJsonObject;
  }
  return input;
}
