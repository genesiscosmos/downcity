/**
 * Block 工具类型定义。
 *
 * 关键点（中文）
 * - 每个 Block 对应一个模型工具，工具名即 block 名，因此不存在跨 block 的通用调用入口。
 * - 工具输入只有 `{ action, args }`；省略 action 返回该 block 的动作索引，
 *   因此不再需要单独的 metadata 读取工具。
 * - 工具闭包直接持有 Block 定义与上下文工厂，执行时不经过 Registry 二次解析。
 */

import type { AgentTool } from "@downcity/type";
import type { JsonObject } from "@downcity/type";
import type { BlockCallSite, BlockRuntimeHost } from "@/block/types/BlockCallSite.js";
import type { BlockDefinition } from "@/block/types/BlockRuntime.js";

/** 单个 block 工具的输入。 */
export interface BlockToolInput {
  /** 目标动作 id；省略时返回该 block 的动作索引。 */
  action?: string;
  /** 动作参数。 */
  args?: JsonObject;
}

/** 动作索引中的一个动作条目。 */
export interface BlockToolActionSummary {
  /** 动作 id。 */
  action: string;
  /** 动作摘要。 */
  description: string;
  /** 读写性质；未声明的动作按 read 处理。 */
  access: "read" | "write";
  /** 返回结构说明。 */
  returns: string;
}

/** block 工具返回给模型的结果。 */
export interface BlockToolResult {
  /** 调用是否成功。 */
  success: boolean;
  /** 目标 block 名。 */
  block: string;
  /** 目标动作 id；索引调用为 null。 */
  action: string | null;
  /** 人类可读消息。 */
  message: string;
  /** 错误信息。 */
  error?: string;
  /** 成功数据；索引调用时是动作列表。 */
  data?: JsonObject;
}

/** 创建单个 block 工具的依赖。 */
export interface CreateBlockToolOptions {
  /** 目标 block 定义；工具名与描述都由它派生。 */
  block: BlockDefinition;
  /** 容器运行时端口；用于组装调用环境与嵌套调用。 */
  host: BlockRuntimeHost;
}

/** 执行一次 block 工具调用的依赖。 */
export interface InvokeBlockToolOptions {
  /** 目标 block 定义。 */
  block: BlockDefinition;
  /** 容器运行时端口；用于组装调用环境与嵌套调用。 */
  host: BlockRuntimeHost;
  /** Agent 注入的工具调用环境。 */
  call_context: BlockCallSite;
  /** 模型提交的结构化输入。 */
  input: BlockToolInput;
}

/** 一组 block 工具；键为 block 名。 */
export type AgentBlockTools = Record<string, AgentTool>;
