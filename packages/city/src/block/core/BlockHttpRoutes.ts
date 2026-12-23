/**
 * BlockHttpRoutes：通用 block HTTP 声明装配工具。
 *
 * 关键点（中文）
 * - 这里只消费调用方传入的 block 集合，不关心 block 来源。
 * - HTTP route 与鉴权策略由 block 自己声明，宿主只负责收集和注册。
 */

import type { Hono } from "hono";
import type { BlockDefinition } from "@/block/index.js";
import type { BlockContext } from "@/block/index.js";
import type { AuthRoutePolicy } from "@downcity/type";

function dedupeAuthPolicies(policies: AuthRoutePolicy[]): AuthRoutePolicy[] {
  const records = new Map<string, AuthRoutePolicy>();
  for (const policy of policies) {
    const key = `${String(policy.method || "*").trim().toUpperCase()}:${String(policy.path || "").trim()}`;
    if (!key.endsWith(":")) records.set(key, policy);
  }
  return [...records.values()];
}

/**
 * 收集全部 block HTTP 鉴权策略。
 */
export function list_block_auth_policies(blocks: Iterable<BlockDefinition>): AuthRoutePolicy[] {
  return dedupeAuthPolicies(
    [...blocks].flatMap((block) => block.http?.server?.auth_policies || []),
  );
}

/**
 * 注册全部 block HTTP 路由。
 */
export function register_block_http_routes(params: {
  app: Hono;
  get_context: (block_name: string) => BlockContext;
  blocks: Iterable<BlockDefinition>;
}): void {
  for (const block of params.blocks) {
    block.http?.server?.register({
      app: params.app,
      get_context: () => params.get_context(block.name),
      block_name: block.name,
    });
  }
}
