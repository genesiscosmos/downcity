/** UI 动作与视图的内部输入协议。 */
import type { PowerViewMessageComponentProps } from "@downcity/city/power/react";

/** 固定描述对应的一次视图实例输入。 */
export interface UIViewProps extends PowerViewMessageComponentProps {
  /** 累计 OpenUI 描述，更新不会改变视图实例身份。 */
  content: string;
  /** 生成预览尚未通过正式发布校验。 */
  streaming: boolean;
}
