/** shapes 领域类型；不依赖浏览器和 React。 */
import type {Mode, Pt} from "./geometry";
export type Role = "field" | "figure" | "eye" | "hook" | "arc" | "mark" | "user";
export type Tune = {
    /** 几何模板名称，决定参数如何重建路径。 */
    kind: string;
    /** 参考点横坐标。 */
    x?: number;
    /** 参考点纵坐标。 */
    y?: number;
    /** 图形宽度，使用画布单位。 */
    w?: number;
    /** 图形高度，使用画布单位。 */
    h?: number;
    /** 圆或圆角半径。 */
    r?: number;
    /** 钩形主体长度。 */
    len?: number;
    /** 钩形弯曲幅度。 */
    curl?: number;
    /** 线条宽度，使用画布单位。 */
    width?: number;
    /** 底部波瓣数。 */
    scallops?: number;
    /** 图形颜色。 */
    color?: string;
    /** 路径起点横坐标。 */
    x1?: number;
    /** 路径起点纵坐标。 */
    y1?: number;
    /** 路径终点横坐标。 */
    x2?: number;
    /** 路径终点纵坐标。 */
    y2?: number;
    /** 中心或控制点横坐标。 */
    cx?: number;
    /** 中心或控制点纵坐标。 */
    cy?: number;
};
export type Shape = {
    /** 场景内唯一图形标识，用于命中和局部替换。 */
    id: string;
    /** 图形语义职责，用于选择局部编辑的层。 */
    role: Role;
    /** SVG path 路径，使用 422 × 422 画布坐标。 */
    d: string;
    /** 填充颜色；省略时不填充。 */
    fill?: string;
    /** 描边颜色；省略时不描边。 */
    stroke?: string;
    /** 描边宽度，使用画布单位。 */
    stroke_width?: number;
    /** 描边端点形状，默认 round。 */
    cap?: "round" | "butt" | "square";
    /** 复合路径填充规则，默认 nonzero。 */
    fill_rule?: "evenodd" | "nonzero";
    /** 几何参数；省略时仅保留原始路径。 */
    tune?: Tune;
};
