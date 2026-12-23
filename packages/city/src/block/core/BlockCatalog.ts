/**
 * BlockCatalog：通用 block 目录视图工具。
 *
 * 关键点（中文）
 * - 每次查询读取宿主当前标记，目录不根据来源选择执行路径。
 * - 调用方只需要传入当前已注册或准备展示的 block 实例集合。
 * - Agent 的视角只有“传入的 block”，目录视图和可用性检查都从这些实例推导。
 */

import { block_origin } from "../BlockOrigin.js";
import type { BlockDefinition } from "@/block/index.js";
import type { BlockAvailability, BlockView } from "@/block/index.js";
import type { BlockContext } from "@/block/index.js";

/**
 * 按名称查找 block。
 */
export function find_block_by_name<T extends BlockDefinition>(
  blocks: Iterable<T>,
  block_name: string,
): T | null {
  const key = String(block_name || "").trim();
  if (!key) return null;
  return [...blocks].find((block) => block.name === key) || null;
}

/**
 * 生命周期和能力目录共享运行身份及可寻址的能力名。
 */
export function block_manifest(block: BlockDefinition) {
  return {
    ...block_origin(block),
    name: block.name,
    title: String(block.title || block.name || "").trim(),
    description: String(block.description || "").trim(),
    actions: Object.keys(block.actions || {}).sort((left, right) =>
      left.localeCompare(right),
    ),
    watches: Object.keys(block.watches ?? {}).sort(),
  };
}

/** 完整目录还包括 Session 组合点。 */
export function to_block_view(block: BlockDefinition): BlockView {
  return {
    ...block_manifest(block),
    pipelines: Object.keys(block.session_hooks?.pipeline || {}).sort((left, right) =>
      left.localeCompare(right),
    ),
    guards: Object.keys(block.session_hooks?.guard || {}).sort((left, right) =>
      left.localeCompare(right),
    ),
    effects: Object.keys(block.session_hooks?.effect || {}).sort((left, right) =>
      left.localeCompare(right),
    ),
    resolves: Object.keys(block.resolves || {}).sort((left, right) =>
      left.localeCompare(right),
    ),
    has_system: typeof block.system === "function",
    has_availability: typeof block.availability === "function",
  };
}

/**
 * 列出 block 目录视图。
 */
export function list_block_views(blocks: Iterable<BlockDefinition>): BlockView[] {
  return [...blocks]
    .map((block) => to_block_view(block))
    .sort((left, right) => left.name.localeCompare(right.name));
}

/**
 * 构建 block 可用性视图。
 *
 * 关键点（中文）
 * - 传入 context 时会调用 block 自己的 availability。
 * - 未传 context 时只返回静态目录说明，适合 Console 或 CLI 的目录回退展示。
 */
export async function resolve_block_availability(params: {
  blocks: Iterable<BlockDefinition>;
  block_name: string;
  context?: BlockContext;
  agentError?: string;
}): Promise<BlockAvailability> {
  const block = find_block_by_name(params.blocks, params.block_name);
  if (!block) {
    return {
      enabled: false,
      available: false,
      reasons: [`Unknown block: ${params.block_name}`],
    };
  }

  if (params.context && block.availability) {
    return await block.availability(params.context);
  }

  const agentReason = String(params.agentError || "").trim();
  if (agentReason || !params.context) {
    return {
      enabled: true,
      available: false,
      reasons: agentReason
        ? [`Agent runtime unavailable: ${agentReason}`]
        : ["Static catalog view only. Agent-side availability is not loaded."],
    };
  }

  return {
    enabled: true,
    available: true,
    reasons: [],
  };
}

/**
 * 同步构建静态 block 可用性视图。
 */
export function build_static_block_availability(params: {
  blocks: Iterable<BlockDefinition>;
  block_name: string;
  agentError?: string;
}): BlockAvailability {
  const block = find_block_by_name(params.blocks, params.block_name);
  if (!block) {
    return {
      enabled: false,
      available: false,
      reasons: [`Unknown block: ${params.block_name}`],
    };
  }

  const agentReason = String(params.agentError || "").trim();
  return {
    enabled: true,
    available: false,
    reasons: agentReason
      ? [`Agent runtime unavailable: ${agentReason}`]
      : ["Static catalog view only. Agent-side availability is not loaded."],
  };
}
