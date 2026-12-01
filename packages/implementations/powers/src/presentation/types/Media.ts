/** Presentation 媒体适配的内部输入与解析协议。 */
import type { ReactNode } from "react";
import type { PowerViewMessageComponentProps } from "@downcity/city/power/react";
import type { JsonObject } from "@downcity/type";

/** 整个界面的图片观测边界；包括宿主 Markdown 内的图片。 */
export interface PresentationResourceObserverProps {
  /** 当前完整声明；预览可以不完整，不正式上报。 */
  content: string;
  /** 当前界面交互状态，反馈时由服务端重新求值验证。 */
  values: JsonObject;
  /** 消息宿主绑定的能力；不提供目标选择权。 */
  host: PowerViewMessageComponentProps;
  /** 实际界面，事件在该子树捕获。 */
  children: ReactNode;
}

/** 保留 OpenUI 组件的标准渲染参数。 */
export interface PresentationMediaProps {
  /** 上游解析后的组件属性，图片字段由宿主协议适配。 */
  props: Record<string, unknown>;
  /** 渲染嵌套 OpenUI 节点的端口。 */
  renderNode: (value: unknown) => ReactNode;
  /** 稳定语句身份，增量更新不改变该值。 */
  statementId?: string;
}
