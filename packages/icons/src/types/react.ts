/** React 公开属性：标准 SVG 命名遵循 React，自有字段使用 snake_case。 */
import type { SVGProps } from "react";
import type { MotionSpec } from "./motion";
export interface IconProps extends Omit<SVGProps<SVGSVGElement>, "children" | "dangerouslySetInnerHTML" | "title" | "tabIndex"> {
  /** 首批12图共用轮廓/材质外观，默认outline。 */
  variant?: "outline" | "layered";
  /** 无 title 时为装饰图标；父按钮需有自己的可访问名称。 */
  title?: string;
  /** 覆盖图标建议的完整节奏；不拥有时钟。 */
  motion_spec?: MotionSpec;
  /** 默认关闭；auto 永远尊重系统 reduced-motion。 */
  motion?: "off" | "auto";
  /** 父按钮/行传入 hover 或 focus-visible；控制目标姿态，不创建焦点。 */
  active?: boolean;
  /** 标识改变后单次播放；初次挂载不播放。active 显式存在时优先。 */
  play_key?: string | number;
}
export interface FolderIconProps extends IconProps {
  /** 持续业务姿态，不由 hover 写回。 */
  state?: "rest" | "open";
}
export interface LoaderIconProps extends IconProps {
  /** 只有真实 pending 时才设 true；仍需 motion=auto 才运动。 */
  running?: boolean;
}
export interface MotionOptions {
  /** 完整动作循环在定义内完成，事件只播放0→1一次。 */
  cycle?: boolean;
  /** 已验证的单程时长；控制线性时间，不在 hook 内重复缓动。 */
  duration: number;
  /** 禁用所有运动时仍应立即对齐受控姿态。 */
  motion: "off" | "auto";
  /** 由父级拥有的交互目标。 */
  active?: boolean;
  /** 单次事件修订标识。 */
  play_key?: string | number;
  /** 持续展开的基础姿态。 */
  base_progress: number;
  /** 是否为需要持续相位的真实运行状态。 */
  running: boolean;
}
