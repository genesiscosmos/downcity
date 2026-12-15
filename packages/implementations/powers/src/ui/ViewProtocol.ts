/** UI 正文的持久化协议。只在读取历史消息时识别原始目录，不注册第二个工具。 */
import type { SessionViewContent } from "@downcity/type";

/** 正式发布、流式预览与组件库共享的目录身份。 */
export const ui_catalog_id = "downcity.ui.openui.v1";

/** 目录和发布者必须成对匹配，宿主提交与消息渲染共用同一判定。 */
export function read_ui_content(part: unknown): string | undefined {
  if (!part || typeof part !== "object" || !("type" in part) || part.type !== "view"
    || !("schema_version" in part) || part.schema_version !== 2 || !("power_id" in part) || !("data" in part)) return;
  const data = part.data;
  if (!data || typeof data !== "object" || Array.isArray(data) || !("format" in data) || data.format !== "openui-lang"
    || !("catalog_id" in data) || !("content" in data) || typeof data.content !== "string") return;
  if (part.power_id === "ui" && data.catalog_id === ui_catalog_id) return data.content;
  if (part.power_id === "presentation" && data.catalog_id === "downcity.presentation.openui.v1") return data.content;
}

/** 仅解析已保存的视图，不重写原始来源或其他 Power 的工具名。 */
export function view_renderer_id(part: SessionViewContent): string {
  return read_ui_content(part) === undefined ? part.power_id : "ui";
}
