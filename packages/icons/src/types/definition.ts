/** 图标的纯数据协议；不依赖 React、DOM 或业务状态。 */
import type { IconMotionFrame, MotionSpec } from "./motion";
export type IconVariant = "outline" | "layered";
export type IconState = "rest" | "open";
/** 材质角色只从 currentColor 派生；不允许定义注入任意 CSS。 */
export type IconPaint = "currentColor" | "none" | "back" | "front" | "paper" | "edge" | "ink" | "highlight";
/** 视觉部件，不等于 path 数量；预览按该字段拆解真实图层。 */
export type IconPart = "back" | "content" | "front" | "detail";
export interface IconNode {
  /** 稳定节点标识，用于 React key 与静态输出的一致性。 */
  key: string;
  /** 一期只开放路径，避免任意 SVG/HTML 注入。 */
  tag: "path";
  /** SVG 路径，由原创纯几何函数生成。 */
  d: string;
  /** 视觉角色；缺省为独立线条。 */
  part?: IconPart;
  /** 只允许继承色、无填充或有限的色彩角色。 */
  fill?: IconPaint;
  /** 可选独立描边角色；未指定时继承根。 */
  stroke?: IconPaint;
  /** 语义线重；轮廓1.75/1.5，材质细边/内容/亮边见icon_tokens。 */
  stroke_width?: number;
  /** 有限纵向材质渐变；仅接受三种表面，不能传入任意URL。 */
  surface?: "back" | "front" | "paper";
  /** 本节点使用共享接触软影；不允许任意filter表达式。 */
  shadow?: boolean;
  /** 可选弱面透明度，不承载唯一语义。 */
  opacity?: number;
  /** 是否关闭本节点描边；默认继承根描边。 */
  no_stroke?: boolean;
}
export interface IconFrame extends IconMotionFrame {
  /** 零到一的动作进度；loader 可使用连续相位。 */
  progress: number;
  /** 外观，只有明确声明的图标支持 layered。 */
  variant: IconVariant;
}
export interface IconDefinition {
  /** 唯一 kebab-case 标识。 */
  id: string;
  /** 人类可读名称，供独立 registry/预览使用。 */
  label: string;
  /** 是否确实提供第二种绘制。 */
  layered: boolean;
  /** true保留历史研究材质；core使用Downcity哑光框架材质，未指定沿用纯色。 */
  materials?: boolean | "core";
  /** 含运动和阴影padding的视窗[x,y,width,height]；缺省24网格。 */
  view_box?: readonly [number, number, number, number];
  /** 是否有持续运行相位；目前只有 loader。 */
  continuous?: boolean;
  /** true表示draw的0→1本身包含交接与归位，事件只前进一次，不再倒放一遍。 */
  motion_cycle?: boolean;
  /** false为明确静态定义：React不分配动画时钟；未指定保留历史图行为。 */
  motion_enabled?: boolean;
  /** 图标建议节奏；缺省使用 default_motion。 */
  motion?: MotionSpec;
  /** 纯函数：同一帧在静态与 React 输出同一几何。 */
  draw: (frame: IconFrame) => readonly IconNode[];
}
export interface StaticIconOptions {
  /** 默认 24；必须是 1–4096 的有限数。 */
  size?: number;
  /** 缺省 outline。 */
  variant?: IconVariant;
  /** folder 的持续展开姿态；其他图标不接受 open。 */
  state?: IconState;
  /** 显式线性时间 0–1；缺省由 state 决定。 */
  progress?: number;
  /** 完整运动覆盖，与 React 和调校台共用求值。 */
  motion_spec?: MotionSpec;
  /** 材质资源的文档唯一前缀；合并多段静态SVG时必须分别提供。缺省为本模块安全递增前缀。 */
  id_prefix?: string;
  /** 可访问名称；缺省为装饰性 SVG。 */
  title?: string;
}
