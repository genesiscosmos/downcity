/** geometry 领域类型；不依赖浏览器和 React。 */
/** 画布上的二维坐标，原点位于左上角，向右与向下为正。 */
export type Pt = [
    /** 横坐标，使用画布单位。 */
    x: number,
    /** 纵坐标，使用画布单位。 */
    y: number
];
/** 创作画布用途。icon 指圆角作品，功能图标沿用独立 24 网格。 */
export type Mode = "avatar" | "icon";
