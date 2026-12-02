/** 检查器仅属于预览；不向图标包引入界面状态。 */
import type { IconDefinition, IconPart, IconVariant, MotionSpec } from "@downcity/icons";
import type { use_studio_timeline } from "./use_studio_timeline";
import type { ComponentType } from "react";
import type { IconProps } from "@downcity/icons/react";
export interface StaticPilotItem {
  /** 公开包的静态定义。 */
  definition: IconDefinition;
  /** 同定义的公开React组件。 */
  Component: ComponentType<IconProps>;
  /** 最短结构说明，不为造型补故事。 */
  description: string;
}
export interface CoreDemoProps {
  /** 母版定义，与静态和检查器同源。 */
  definition: IconDefinition;
  /** 公开React组件，不使用预览私有替身。 */
  Component: ComponentType<IconProps>;
  /** 系统减少动态时改为手动前后帧。 */
  reduced: boolean;
  /** 单句动作意图，不冒充业务状态。 */
  caption: string;
}
export interface FrameProps {
  /** 同源的纯图形定义。 */
  definition: IconDefinition;
  /** 归一化线性时间，默认静止。 */
  time?: number;
  /** 显式外观，默认outline。 */
  variant?: IconVariant;
  /** 展示像素尺寸，不影响父控件面积。 */
  size?: number;
  /** 调校力度，由私有几何解释。 */
  amplitude?: number;
}
export interface IconTestProps {
  /** 点击测试使用的同源定义。 */
  definition: IconDefinition;
}
export interface LifecycleSampleProps {
  /** 待验证卸载清理的真实React组件。 */
  Component: ComponentType<IconProps>;
  /** 父按钮的可访问名称。 */
  name: string;
}
export interface AnatomyChoice {
  /** 真实图标定义，来自编译后的包入口。 */
  definition: IconDefinition;
  /** 构建时读取的同源定义源码，不是手写伪示例。 */
  source: string;
}
export interface MotionControlsProps {
  /** 本地图标运动草稿，编辑不会写回生产定义。 */
  spec: MotionSpec;
  /** 显式替换草稿；调用方先暂停正在播放的时钟。 */
  on_change: (spec: MotionSpec) => void;
  /** 唯一的线性时间与播放器状态。 */
  timeline: ReturnType<typeof use_studio_timeline>;
  /** 当前图标实际存在的视觉部件。 */
  parts: IconPart[];
  /** 停止、回到零帧并恢复图标的建议参数。 */
  on_reset: () => void;
}
