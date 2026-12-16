/** Theme 唯一的通用颜色键表。组件不根据 Surface 名称选色；局部配色只能取这里的子集。 */
export type NeutralColorKey =
  | "--background" | "--foreground" | "--muted-foreground" | "--subtle-foreground"
  | "--placeholder-foreground" | "--disabled-foreground"
  | "--border" | "--subtle-border" | "--divider"
  | "--fill" | "--fill-hover" | "--fill-pressed" | "--fill-focus"
  | "--action-hover" | "--action-pressed"
  | "--selected-fill" | "--selected-fill-hover" | "--selected-fill-pressed"
  | "--selected-foreground" | "--disabled-fill";

/** 实心操作与浅底提示分开配对，不能混用前景。 */
export type SemanticColorKey =
  | "--primary-fill" | "--primary-fill-hover" | "--primary-fill-pressed" | "--primary-foreground"
  | "--danger-fill" | "--danger-fill-hover" | "--danger-fill-pressed" | "--danger-foreground"
  | "--danger-muted-fill" | "--danger-muted-fill-hover" | "--danger-muted-fill-pressed" | "--danger-muted-foreground"
  | "--info-fill" | "--info-foreground" | "--success-fill" | "--success-foreground"
  | "--warning-fill" | "--warning-foreground";

/** 一份完整的通用主题；图表、高亮等领域配置由其独立模块维护。 */
export type ThemeColors = Record<NeutralColorKey | SemanticColorKey, string>;
/** 用户命名的局部配色。缺失项必须沿 DOM 继承，不能回到根主题重新解析。 */
export type SurfaceColors = Partial<ThemeColors>;
