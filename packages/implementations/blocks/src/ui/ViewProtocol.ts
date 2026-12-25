/** UI 正文的持久化协议。只在读取历史消息时识别原始目录，不注册第二个工具。 */
import type { SessionViewContent } from "@downcity/type";

/** 当前 IUI 目录；预览和正式发布均保存原始源码。 */
export const iui_catalog_id = "downcity.ui.iui.v1";
/** 仅用于读取既有的 OpenUI 消息。 */
export const ui_catalog_id = "downcity.ui.openui.v1";

/** 目录、格式和发布者必须成组匹配，宿主提交与消息渲染共用同一判定。 */
function read_content(part: unknown, format: "iui" | "openui-lang"): string | undefined {
  if (!part || typeof part !== "object" || !("type" in part) || part.type !== "view"
    || !("schema_version" in part) || part.schema_version !== 2 || !("block_id" in part) || !("data" in part)) return;
  const data = part.data;
  if (!data || typeof data !== "object" || Array.isArray(data) || !("format" in data) || data.format !== format
    || !("catalog_id" in data) || !("content" in data) || typeof data.content !== "string") return;
  if (part.block_id === "ui" && data.catalog_id === (format === "iui" ? iui_catalog_id : ui_catalog_id)) return data.content;
  if (format !== "openui-lang") return;
  if (part.block_id === "presentation" && data.catalog_id === "downcity.presentation.openui.v1") return data.content;
}

/** 仅显式 IUI 视图可进入 IUI 编译器。 */
export function read_iui_content(part: unknown): string | undefined {
  return read_content(part, "iui");
}

/** 历史 OpenUI 仍交给其原有渲染器处理。 */
export function read_ui_content(part: unknown): string | undefined {
  return read_content(part, "openui-lang");
}

/** 仅解析已保存的视图，不重写原始来源或其他 Block 的工具名。 */
export function view_renderer_id(part: SessionViewContent): string {
  return read_ui_content(part) === undefined ? part.block_id : "ui";
}

/** Fixed host recovery intents; no guest values or executable parameters. */
export const repair_labels = { zh: "请 Agent 重新生成", en: "Ask Agent to regenerate" };
