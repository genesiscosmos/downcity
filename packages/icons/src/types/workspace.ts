/** 工作空间的一体几何；两条闭合路径共享单一姿态，不包含片面或折叠抽象。 */
export type WorkspacePoint = readonly [number, number];
export interface WorkspaceGeometry {
  /** 顺时针六顶点：顶、右上、右下、底、左下、左上；始终闭合。 */
  hex: readonly WorkspacePoint[];
  /** 内嵌倒三角：左上、右上、下尖；始终留在主体内。 */
  triangle: readonly WorkspacePoint[];
}
