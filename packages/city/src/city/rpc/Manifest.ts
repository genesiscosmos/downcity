/** 由 scripts/generate-rpc.mjs 从资源和 SDK 声明生成，请勿手改。 */
import { z } from 'zod';
export const manifest = {
  directory: {
    create_agent: z.strictObject({ id: z.string(), name: z.string(), description: z.string() }),
    list_blocks: z.strictObject({  }),
    list_agents: z.strictObject({  }),
    get_agent: z.strictObject({ id: z.string() }),
    list_workspaces: z.strictObject({  }),
  },
  project: {
    create_work: z.strictObject({ agent_id: z.string(), kind: z.string() }),
  },
  records: {
    get: z.strictObject({ table: z.string(), id: z.string() }),
    list: z.strictObject({ table: z.string(), after: z.string().optional(), limit: z.number().optional() }),
  },
} as const;

export const sdk_methods = [
  ["sessions","prompt","/api/sdk/sessions/:session_id/prompt","POST"],
  ["sessions","stop","/api/sdk/sessions/:session_id/stop","POST"],
  ["sessions","system","/api/sdk/sessions/:session_id/system","GET"],
  ["sessions","fork","/api/sdk/sessions/:session_id/fork","POST"],
  ["sessions","archive","/api/sdk/sessions/:session_id/archive","POST"],
  ["sessions","interactions","/api/sdk/sessions/:session_id/interactions","GET"],
  ["sessions","status","/api/sdk/sessions/:session_id/status","GET"],
  ["sessions","retry_model_step","/api/sdk/sessions/:session_id/retry-model-step","POST"],
  ["sessions","respond","/api/sdk/sessions/:session_id/respond","POST"],
  ["archives","list","/api/sdk/archived-sessions","GET"],
  ["archives","clear","/api/sdk/archived-sessions","DELETE"],
  ["interactions","list","/api/sdk/interactions","GET"],
  ["interactions","events","/api/sdk/interactions/events","GET"],
  ["interactions","respond","/api/sdk/interactions/respond","POST"],
  ["interactions","submit_private","/api/sdk/interactions/submit-private","POST"],
  ["channels","events","/api/sdk/sessions/:session_id/block-executions/events","GET"],
  ["channels","results","/api/sdk/sessions/:session_id/block-executions/:channel_id/results","POST"],
  ["channels","close","/api/sdk/sessions/:session_id/block-executions/:channel_id/close","POST"],
  ["archives","remove","/api/sdk/archived-sessions/:session_id","DELETE"],
] as const;
