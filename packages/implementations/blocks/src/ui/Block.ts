/** 原生 IUI 的宿主适配：校验正文、接收真人操作；不向模型注册工具。 */
import { hook, type HookInput } from "@downcity/city/block";
import { compile_iui } from "@downcity/ui/iui/compiler";
import { iui_catalog_id } from "./ViewProtocol.js";
import type { BlockDefinition, BlockSessionHooks, BlockContext, BlockLifecycleContext } from "@downcity/city/block";
import { iui_fence_source, is_closed_iui_fence, validate_session_view_content } from "@downcity/type";
import { validate_iui_images } from "./IUIImages.js";
import { activate_button } from "./ButtonAction.js";
import { button_prompt, iui_prompt } from "./IUIPrompt.js";
import { UIResourceFeedback } from "./ResourceFeedback.js";
import { submit_ui_action } from "./SubmitAction.js";

/** 正文交互界面能力；不拥有 Session、模型或用户视图状态。 */
export class UIBlock implements BlockDefinition {
  /** 宿主渲染器和消息归属。 */
  readonly name = "ui";
  /** 用户可见能力名称。 */
  readonly title = "UI";
  /** 模型与用户可见的用途说明。 */
  readonly description = "Display interactive IUI explanations, calculators and inputs directly in the reply.";
  /** 资源失败事实由 Block 私有存储持有，不存放在项目或 renderer 缓存。 */
  private resource_feedback?: UIResourceFeedback;

  /** 当前城市为正式视图提供的执行端口。 */
  private view_actions?: BlockLifecycleContext["system"]["view_actions"];

  /** 宿主专用动作不进入模型工具目录，所有反馈目标需再次验证 canonical 来源。 */
  initialize(context: BlockLifecycleContext): void {
    this.view_actions = context.system.view_actions;
    if (this.view_actions) context.block.action({ id: "activate_button", run: input => activate_button(context, input) });
    this.resource_feedback = new UIResourceFeedback(context);
    context.block.action({ id: "submit_action", run: async (input) => await submit_ui_action(context, input) });
    context.block.action({ id: "resource_feedback", run: async (input) => await this.resource_feedback!.report(input) });
  }

  /** 保留正式源码用于诊断。只检查静态声明，不执行脚本。 */
  declare readonly session_hooks: BlockSessionHooks;

  @hook("session.iui_view")
  async resolve_view({ context, value }: HookInput<"session.iui_view">) {
    if (typeof value !== "string" || !is_closed_iui_fence(value)) return value;
    const content = iui_fence_source(value);
    if (!content) return value;
    const view = {
      type: "view" as const, block_id: "ui", schema_version: 2,
      data: { format: "iui", catalog_id: iui_catalog_id, content, markdown: value },
      fallback_text: content.match(/<[A-Z]\w*\s+(?:title|label)=["']([^"'\n]{1,200})["']/)?.[1]?.trim() || "Interactional UI",
    };
    validate_session_view_content(view);
    let manifest;
    try {
      manifest = compile_iui(content);
    } catch {
      // No capabilities for a rejected document. The renderer offers a user-initiated repair.
      return { ...view, data: { ...view.data, invalid: true } };
    }
    const disabled: string[] = [];
    for (const declaration of manifest.actions) {
      try {
        if (await this.view_actions?.available(context, declaration)) continue;
      } catch { context.call.abort_signal.throwIfAborted(); }
      disabled.push(declaration.label);
    }
    const blocked = manifest.images.length ? await validate_iui_images(context, manifest.images) : [];
    if (disabled.length || blocked.length) {
      const restricted = { ...view, data: { ...view.data, disabled, blocked } };
      try { validate_session_view_content(restricted); return restricted; }
      catch { return { ...view, data: { ...view.data, invalid: true } }; }
    }
    return view;
  }

  /** 新界面仅使用 IUI；保留历史消息已记录的资源反馈。 */
  async system(context: BlockContext): Promise<string> {
    const buttons = this.view_actions && context.workspace && context.session ? button_prompt : "";
    return iui_prompt + buttons + (await this.resource_feedback?.system(context) ?? "");
  }
}
