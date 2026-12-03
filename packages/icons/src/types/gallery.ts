/** gallery 领域类型；不依赖浏览器和 React。 */
import type {Mode, Pt} from "./geometry";
import type {Shape} from "./shapes";
export type Rng = () => number;
export type FigureDraw = {
    /** 种子随机函数，返回 [0, 1)。 */
    rng: Rng;
    /** 中心或控制点横坐标。 */
    cx: number;
    /** 主体顶部纵坐标。 */
    top: number;
    /** 图形宽度，使用画布单位。 */
    w: number;
    /** 图形高度，使用画布单位。 */
    h: number;
    /** 图形颜色。 */
    color: string;
};
export type MarkDraw = {
    /** 种子随机函数，返回 [0, 1)。 */
    rng: Rng;
    /** 中心或控制点横坐标。 */
    cx: number;
    /** 主体顶部纵坐标。 */
    top: number;
    /** 图形宽度，使用画布单位。 */
    w: number;
    /** 图形高度，使用画布单位。 */
    h: number;
    /** 图形颜色。 */
    color: string;
};
export type GalleryShape = {
    /** 目录内唯一非空名称。 */
    readonly name: string;
    /** 把布局参数转换为可编辑图形。 */
    draw(fig: FigureDraw): Shape[];
};
export type GalleryMark = {
    /** 目录内唯一非空名称。 */
    readonly name: string;
    /** 把布局参数转换为可编辑图形。 */
    draw(mark: MarkDraw): Shape[];
};
export type GalleryPalette = {
    /** 目录内唯一非空名称。 */
    readonly name: string;
    /** 背景填充颜色。 */
    readonly back: string;
    /** 主体填充颜色。 */
    readonly front: string;
};
export type GalleryParams = {
    /** 固定主体名称；省略时按种子选择。 */
    shape?: string;
    /** 固定装饰名称；省略时按种子选择。 */
    mark?: string;
    /** 固定配色名称；省略时按种子选择。 */
    palette?: string;
};
export type Composition = {
    /** 种子随机函数，返回 [0, 1)。 */
    rng: Rng;
    /** 本次生成选择的主体模板，由构图器调用其 draw。 */
    shape: GalleryShape;
    /** 本次生成选择的装饰模板，由构图器决定其位置。 */
    mark: GalleryMark;
    /** 本次生成选择的背景与主体配色。 */
    palette: GalleryPalette;
    /** 画布用途：头像或创作图标。 */
    mode: Mode;
};
export type Composer = (input: Composition) => Shape[];
export type Named = {
    /** 目录内唯一非空名称。 */
    readonly name: string;
};
export type Layout = "plain" | "horizon" | "diagonal" | "vertical" | "corner" | "band";
export type Head = {
    /** 参考点横坐标。 */
    x: number;
    /** 参考点纵坐标。 */
    y: number;
    /** 相对中心的横向间距。 */
    spread: number;
};
export type FieldPlan = {
    /** 背景分割布局。 */
    layout: Layout;
    /** 背景底色。 */
    ground: string;
    /** 背景分割区域的强调色。 */
    accent: string;
    /** 主体填充颜色。 */
    figure: string;
};
export type Corner = {
    /** 是否使用右侧角落。 */
    right: boolean;
    /** 是否使用底部角落。 */
    bottom: boolean;
};
