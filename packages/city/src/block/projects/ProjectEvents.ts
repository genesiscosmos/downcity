/**
 * 隔离工程只从已确认且成功提交的记录生成事件，Worker 不持有发布端口。
 * 版本、工作区和 Agent 授权由宿主复核，事件只投影记录身份，不复制记录内容。
 */
import { z } from "zod";
import { create_event } from "../BlockEvent.js";
import type { ProjectBinding } from "./ProjectResources.js";
import type { WorkerModuleManifest } from "../WorkerModule.js";

const name = z.string().regex(/^(?!constructor$|prototype$)[a-z][a-z0-9_]{0,47}$/u);
export const event_declarations = z.record(name, z.strictObject({
  action: z.string().min(1).max(96), description: z.string().trim().min(1).max(512),
})).refine(value => Object.keys(value).length <= 8);

export function project_events(declarations: WorkerModuleManifest["events"], version: string,
  grants: () => ProjectBinding["grants"]) {
  const channels = Object.entries(declarations ?? {}).map(([name, { description, action }]) => ({
    name, action, ...create_event({ description,
      input: { type: "object", additionalProperties: false, required: ["version"], properties: { version: { type: "string", const: version } } },
      output: { type: "object", additionalProperties: false, required: ["action", "key", "collection", "operation_id"], properties: {
        action: { type: "string" }, key: { type: "string" }, collection: { type: "string" }, operation_id: { type: "string" },
      } },
      matches: (input, value) => input.version === version && value.fields.action === action,
    }),
  }));
  return {
    events: Object.fromEntries(channels.map(channel => [channel.name, channel.event])),
    async committed(workspace_id: string, action: string, operation_id: string, collection: string, key: string) {
      for (const channel of channels) {
        if (channel.action !== action) continue;
        await channel.publish({ id: operation_id, fields: { action, operation_id, collection, key } }, source =>
          grants().some(grant => grant.workspace_id === workspace_id && grant.actions.includes(action)
            && source.belongs_to?.(grant.agent_id, workspace_id)));
      }
    },
  };
}
