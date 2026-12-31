/** 由 scripts/generate-rpc.mjs 从 Client 协议生成，请勿手改。 */
export const max_bytes = 262144;
export const max_pending = 64;
export const protocol_header = 'x-downcity-contracts';
export const rpc_operation = 'sdk.rpc';
export const contracts = Object.freeze({"protocol":2,"session":1,"interaction":2});
export const city_token_permissions = ["agents.create","blocks.list","workspaces.list","groups.list","town.services.catalog"] as const;
