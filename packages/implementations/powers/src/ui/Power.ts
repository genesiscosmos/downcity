/** UI Power：校验完整声明式界面，并通过标准 Action 消息输出发布。 */
import { compile_iui } from "@downcity/ui/iui/compiler";
import { create_iui_view } from "./ViewProtocol.js";
import { type PowerDefinition, create_action, type PowerActions, type PowerActionResult, type PowerContext, type PowerLifecycleContext } from "@downcity/city/power";
import { validate_session_view_content } from "@downcity/type";
import { z } from "zod";
import { validate_iui_images } from "./IUIImages.js";
import { iui_prompt } from "./IUIPrompt.js";
import { UIResourceFeedback } from "./ResourceFeedback.js";
import { submit_ui_action } from "./SubmitAction.js";
import type { UIShowInput } from "./types/UI.js";

/** 正文交互界面能力；不拥有 Session、模型或用户视图状态。 */
export class UIPower implements PowerDefinition {
  /** 稳定工具身份与消息归属。 */
  readonly name = "ui";
  /** 用户可见能力名称。 */
  readonly title = "UI";
  /** 模型与用户可见的用途说明。 */
  readonly description = "Display interactive IUI explanations, calculators and inputs directly in the reply.";
  /** 资源失败事实由 Power 私有存储持有，不存放在项目或 renderer 缓存。 */
  private resource_feedback?: UIResourceFeedback;

  /** 宿主专用动作不进入模型工具目录，所有反馈目标需再次验证 canonical 来源。 */
  initialize(context: PowerLifecycleContext): void {
    this.resource_feedback = new UIResourceFeedback(context);
    context.power.action({ id: "submit_action", run: async (input) => await submit_ui_action(context, input) });
    context.power.action({ id: "resource_feedback", run: async (input) => await this.resource_feedback!.report(input) });
  }

  /** 完整描述的唯一发布动作。 */
  readonly actions: PowerActions = {
    show: create_action({
      description: "Publish one complete interface in the current reply. On success it is already delivered; do not regenerate it for confirmation. Only call again for a distinct remaining deliverable or an explicit user revision.",
      returns: "published, summary, next_step. A successful publication needs no further rendering call; finish the reply when the user's requested content is complete.",
      access: "read",
      input_schema: {
        zod: z.object({ content: z.string().min(1), fallback_text: z.string().trim().min(1) }).strict(),
        json_schema: { type: "object", properties: { content: { type: "string", description: "IUI source: Markdown paragraphs, standalone iui-js fences and registered JSX components separated by blank lines. Write content first." }, fallback_text: { type: "string" } }, required: ["content", "fallback_text"], additionalProperties: false },
      },
      execute: async ({ context, input }): Promise<PowerActionResult> => {
        const payload = input as unknown as UIShowInput;
        const part = create_iui_view(payload.content, payload.fallback_text);
        validate_session_view_content(part);
        if (!payload.content.trim()) throw new Error("IUI content must not be blank");
        // 发布时只编译校验，不执行模型代码；标签必须能通过 ui_action 的接收限制。
        const { submissions, images } = compile_iui(payload.content);
        if (submissions.some(label => !label.trim() || label.length > 512)) throw new Error("Submit label must contain 1–512 characters");
        if (images.length) {
          const error = await validate_iui_images(context, images);
          if (error) return { success: false, data: { published: false }, message: `${error}. Correct the image before calling show again. No interface was published.` };
          if (context.session && context.turn && context.call.tool_call_id && !this.resource_feedback) throw new Error("UI resource feedback is not initialized");
          await this.resource_feedback?.register(context, payload.content);
        }
        return {
          success: true,
          data: {
            published: true,
            summary: payload.fallback_text,
            next_step: "This interface has been published to the reply. Do not regenerate or re-send the same content. If the user's requested content is complete, finish with a brief text response; otherwise produce only the distinct remaining content. User interaction does not require keeping this turn running.",
          },
          message: "Interface published. No additional show call is needed for this interface.",
          messages: [{ role: "agent", parts: [part] }],
        };
      },
    }),
  };

  /** 新界面仅使用 IUI；保留历史消息已记录的资源反馈。 */
  async system(context: PowerContext): Promise<string> { return iui_prompt + (await this.resource_feedback?.system(context) ?? ""); }
}
