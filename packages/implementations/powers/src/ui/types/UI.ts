/** UI 动作与视图的内部输入协议。 */
import type { PowerViewMessageComponentProps } from "@downcity/city/power/react";

/** 完整描述发布输入，在 Schema 校验后由 Action 读取。 */
export interface UIShowInput {
  /** 文本渠道、复制及历史上下文使用的摘要。 */
  fallback_text: string;
  /** 待编译校验的完整 IUI 源码。 */
  content: string;
}

/** 固定描述对应的一次视图实例输入。 */
export interface UIViewProps extends PowerViewMessageComponentProps {
  /** 累计 OpenUI 描述，更新不会改变视图实例身份。 */
  content: string;
  /** 生成预览尚未通过 Action 完整校验。 */
  streaming: boolean;
}
