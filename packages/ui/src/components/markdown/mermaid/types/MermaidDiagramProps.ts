/** 独立图表与 Markdown 围栏共用的 Mermaid 组件参数。 */
export interface MermaidDiagramProps {
  /** 单张图表的 Mermaid 源码，不含 Markdown 代码围栏。空白源码不占用布局空间。 */
  source: string;
  /** 追加到图表根容器的样式类，用于控制外部间距、宽度等布局。 */
  class_name?: string;
}
