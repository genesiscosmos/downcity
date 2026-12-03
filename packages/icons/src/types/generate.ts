/** generate 领域类型；不依赖浏览器和 React。 */
import type {Shape} from "./shapes";
export type Rng = () => number;
export type Spec = {
    /** 原始语句，用于确定性生成。 */
    raw: string;
    /** 是否在现有场景上局部调整。 */
    relative: boolean;
    /** 是否请求钩形。 */
    hook: boolean;
    /** 是否请求弧形。 */
    arc: boolean;
    /** 是否向下移动。 */
    down: boolean;
    /** 是否向上移动。 */
    up: boolean;
    /** 是否缩窄主体。 */
    narrow: boolean;
    /** 是否加宽主体。 */
    wide: boolean;
    /** 是否放大主体。 */
    big: boolean;
    /** 是否缩小主体。 */
    small: boolean;
    /** 装饰数量；省略时自动决定。 */
    count?: number;
    /** 背景分割布局。 */
    layout?: "horizon" | "diagonal" | "vertical" | "band" | "corner" | "plain";
    /** 主体几何模板。 */
    figure?: "ghost" | "pillar" | "arch" | "mound" | "twin" | "mask" | "shard";
    /** 眼睛数量。 */
    eyes?: number;
    /** 具象主体模板。 */
    subject?: "boat" | "key" | "rain" | "lamp";
    /** 语句识别出的颜色列表。 */
    colors: string[];
};
