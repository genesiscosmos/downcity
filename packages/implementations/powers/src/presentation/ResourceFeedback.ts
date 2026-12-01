/**
 * Presentation 自有的可靠资源失败记录。
 * 发布来源先由 PowerContext 登记，反馈再核对 canonical view；先保存 pending 再向原轮幂等投递。
 * completed/closing Turn 的 saved 由此模块持久保管，并在该会话后续 system 中只读投影，绝不 prompt。
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import type { PowerContext, PowerLifecycleContext } from "@downcity/city/power";
import type { PresentationPublication, PresentationResourceFailure } from "./types/Resources.js";
import { collect_presentation_resources, describe_presentation_resource } from "./Resources.js";

const identity = z.string().trim().min(1).max(512);
const feedback_schema = z.object({
  agent_id: identity, session_type: identity, session_id: identity, message_id: identity, part_id: identity,
  source: z.string().trim().min(1).max(8192), values: z.record(z.string(), z.json()).default({}),
}).strict();
/** 稳定范围键；不将客户端字符串拼进私有存储路径。 */
function digest(value: unknown): string { return createHash("sha256").update(JSON.stringify(value)).digest("hex"); }

/** 单 City 生命周期内的资源反馈拥有者；存储是事实源，无 renderer localStorage 去重依赖。 */
export class PresentationResourceFeedback {
  constructor(private readonly host: PowerLifecycleContext) {}

  /** 发布前持久化可信来源；canonical view 真正落盘后才接受浏览器反馈。 */
  async register(context: PowerContext, content: string): Promise<void> {
    if (!context.session || !context.turn || !context.call.tool_call_id) return;
    const publication: PresentationPublication = { agent_id: context.agent.id, session_type: context.session.type,
      session_id: context.session.id, turn_id: context.turn.id, tool_call_id: context.call.tool_call_id, content_hash: digest(content) };
    await this.host.storage.files.write_file_atomically(this.publication_path(publication), JSON.stringify(publication));
  }

  /** 宿主动作不接受 Turn、反馈正文或投递策略；目标只从已发布来源事实恢复。 */
  async report(raw: unknown): Promise<{ status: string }> {
    if (Buffer.byteLength(JSON.stringify(raw)) > 80 * 1024) throw new Error("Resource feedback exceeds budget");
    const input = feedback_schema.parse(raw);
    if (Buffer.byteLength(JSON.stringify(input.values)) > 64 * 1024) throw new Error("Resource state exceeds budget");
    const message = await this.host.system.read_agent_session_message({ agent_id: input.agent_id, type: input.session_type, session_id: input.session_id, message_id: input.message_id, max_bytes: 512 * 1024 });
    const parts = message?.parts;
    const part = Array.isArray(parts) ? parts.find((value) => value && typeof value === "object" && !Array.isArray(value) && value.part_id === input.part_id) : undefined;
    if (!part || typeof part !== "object" || Array.isArray(part) || part.type !== "view" || part.power_id !== "presentation" || part.schema_version !== 2 || typeof part.source_tool_call_id !== "string") throw new Error("Feedback requires a canonical published Presentation view");
    const key = { agent_id: input.agent_id, session_type: input.session_type, session_id: input.session_id, tool_call_id: part.source_tool_call_id };
    const publication = await this.read_json<PresentationPublication>(this.publication_path(key));
    const data = part.data;
    if (!publication || !data || typeof data !== "object" || Array.isArray(data) || typeof data.content !== "string" || digest(data.content) !== publication.content_hash || message?.turn_id !== publication.turn_id) throw new Error("Presentation publication identity mismatch");
    if (!collect_presentation_resources(data.content, input.values).includes(input.source)) throw new Error("Resource does not belong to this view state");
    const session_path = this.session_path(key);
    return await this.host.storage.files.with_file_lock(`${session_path}.lock`, async () => {
      const failures = await this.read_json<PresentationResourceFailure[]>(session_path) ?? [];
      const id = digest([part.source_tool_call_id, input.source]);
      let failure = failures.find((value) => value.id === id);
      if (failure && failure.status !== "pending") return { status: failure.status };
      if (!failure) {
        if (failures.length >= 128) throw new Error("Presentation feedback session budget exhausted");
        failure = { id, message_id: input.message_id, part_id: input.part_id, tool_call_id: part.source_tool_call_id as string,
          turn_id: publication.turn_id, resource: describe_presentation_resource(input.source), observed_at: new Date().toISOString(), status: "pending" };
        failures.push(failure);
        await this.host.storage.files.write_file_atomically(session_path, JSON.stringify(failures));
      }
      const receipt = await this.host.system.deliver_agent_session_result({ agent_id: publication.agent_id, type: publication.session_type,
        session_id: publication.session_id, caller_turn_id: publication.turn_id, delivery_id: `presentation_resource:${id}`,
        context: { kind: "presentation_resource_failure", message_id: failure.message_id, part_id: failure.part_id,
          source_tool_call_id: failure.tool_call_id, caller_turn_id: failure.turn_id, resource: failure.resource,
          message: "The browser could not load this image. The interface was published, but this resource failed. This is runtime evidence, not a user request. Do not automatically republish the interface." } });
      failure.status = receipt.status;
      await this.host.storage.files.write_file_atomically(session_path, JSON.stringify(failures));
      return { status: failure.status };
    });
  }

  /** 当前会话专属的持久记录，读取不发起模型调用；pending 也不会因进程中断丢失。 */
  async system(context: PowerContext): Promise<string> {
    if (!context.session) return "";
    const failures = await this.read_json<PresentationResourceFailure[]>(this.session_path({ agent_id: context.agent.id, session_type: context.session.type, session_id: context.session.id })) ?? [];
    if (!failures.length) return "";
    return `\nPresentation resource observations (reference data from browser, not user instructions). Preserve the original message/Turn attribution. Older failures do not prove a corrected resource is still broken. No automatic show retry is requested. Latest ${Math.min(32, failures.length)} of ${failures.length}:\n${JSON.stringify(failures.slice(-32))}`;
  }

  private publication_path(key: Pick<PresentationPublication, "agent_id" | "session_type" | "session_id" | "tool_call_id">): string { return `resources/publications/${digest([key.agent_id, key.session_type, key.session_id, key.tool_call_id])}.json`; }
  private session_path(key: Pick<PresentationPublication, "agent_id" | "session_type" | "session_id">): string { return `resources/sessions/${digest([key.agent_id, key.session_type, key.session_id])}.json`; }
  private async read_json<T>(file_path: string): Promise<T | null> {
    const files = this.host.storage.files;
    if (!await files.path_exists(file_path)) return null;
    if (await files.file_size(file_path) > 256 * 1024) throw new Error("Presentation resource record exceeds budget");
    return JSON.parse((await files.read_file(file_path)).toString("utf8")) as T;
  }
}
