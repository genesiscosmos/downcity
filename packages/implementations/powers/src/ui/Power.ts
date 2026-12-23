/** 原生 IUI 的宿主适配：校验正文、接收真人操作；不向模型注册工具。 */
import { compile_iui } from "@downcity/ui/iui/compiler";
import { iui_catalog_id } from "./ViewProtocol.js";
import type { PowerDefinition, PowerSessionHooks, PowerContext, PowerLifecycleContext } from "@downcity/city/power";
import { SESSION_HOOK_POINTS, iui_fence_source, is_closed_iui_fence, validate_session_view_content } from "@downcity/type";
import { validate_iui_images } from "./IUIImages.js";
import { activate_button, supports_button } from "./ButtonAction.js";
import { button_prompt, iui_prompt } from "./IUIPrompt.js";
import { UIResourceFeedback } from "./ResourceFeedback.js";
import { submit_ui_action } from "./SubmitAction.js";

/** 正文交互界面能力；不拥有 Session、模型或用户视图状态。 */
export class UIPower implements PowerDefinition {
  /** 宿主渲染器和消息归属。 */
  readonly name = "ui";
  /** 用户可见能力名称。 */
  readonly title = "UI";
  /** 模型与用户可见的用途说明。 */
  readonly description = "Display interactive IUI explanations, calculators and inputs directly in the reply.";
  /** 资源失败事实由 Power 私有存储持有，不存放在项目或 renderer 缓存。 */
  private resource_feedback?: UIResourceFeedback;

  /** 当前城市为正式视图提供的执行端口。 */
  private view_actions?: PowerLifecycleContext["system"]["view_actions"];

  private buttons_available(context: PowerContext) {
    return !!context.workspace && !!this.view_actions?.available(context.agent.id, context.workspace.id);
  }

  /** 宿主专用动作不进入模型工具目录，所有反馈目标需再次验证 canonical 来源。 */
  initialize(context: PowerLifecycleContext): void {
    this.view_actions = context.system.view_actions;
    if (this.view_actions) context.power.action({ id: "activate_button", run: input => activate_button(context, input) });
    this.resource_feedback = new UIResourceFeedback(context);
    context.power.action({ id: "submit_action", run: async (input) => await submit_ui_action(context, input) });
    context.power.action({ id: "resource_feedback", run: async (input) => await this.resource_feedback!.report(input) });
  }

  /** 发布只编译声明，不执行脚本。校验异常由 Session 隔离，保留原始 Markdown。 */
  readonly session_hooks: PowerSessionHooks = {
    pipeline: {
      [SESSION_HOOK_POINTS.iui_view]: [async ({ context, value }) => {
        if (typeof value !== "string" || !is_closed_iui_fence(value)) return value;
        const content = iui_fence_source(value);
        if (!content) return value;
        const view = {
          type: "view" as const, power_id: "ui", schema_version: 2,
          data: { format: "iui", catalog_id: iui_catalog_id, content, markdown: value },
          fallback_text: content.match(/<[A-Z]\w*\s+(?:title|label)=["']([^"'\n]{1,200})["']/)?.[1]?.trim() || "Interactional UI",
        };
        validate_session_view_content(view);
        const { submissions, images, actions } = compile_iui(content);
        if (actions.length && (!this.buttons_available(context) || !actions.every(supports_button))) return value;
        if (submissions.some(label => !label.trim() || label.length > 512)) return value;
        if (images.length && await validate_iui_images(context, images)) return value;
        return view;
      }],
    },
  };

  /** 新界面仅使用 IUI；保留历史消息已记录的资源反馈。 */
  async system(context: PowerContext): Promise<string> { return iui_prompt + (this.buttons_available(context) ? button_prompt : "") + (await this.resource_feedback?.system(context) ?? ""); }
}
