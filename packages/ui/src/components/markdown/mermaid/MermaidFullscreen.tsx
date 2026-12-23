/**
 * MarkdownView 的 Mermaid 全屏查看与局部主题隔离。
 *
 * 图表在消息流里只能按列宽展示，密集的时序图、状态图在那个宽度下基本没法读。全屏层负责
 * 滚轮缩放、拖拽平移、一键适应窗口、复制 SVG 文件和导出 PNG。弹层、焦点与进出场由 Dialog 管理。
 *
 * 这里只消费内联视图已经渲染好的 Pele SVG，不重新布局。主题通过 CSS 变量跟随，
 * 下载时从当前 SVG 读取样式快照，使独立 PNG 保留全屏中看到的颜色与字体。
 */

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { Button } from "../../button";
import { Dialog } from "../../dialog";
import { Check as TbCheck, Copy as TbCopy, Download as TbDownload, RotateCcw as TbRestore, X as TbX, ZoomIn as TbZoomIn, ZoomOut as TbZoomOut } from "lucide-react";
import { TransformComponent, TransformWrapper, type ReactZoomPanPinchContentRef } from "react-zoom-pan-pinch";
import { download_mermaid_png, read_mermaid_svg_size } from "./mermaid_image";
import { read_mermaid_overlay_style, snapshot_mermaid_svg } from "./mermaid_theme";
import { use_document_theme_revision } from "../use_document_theme_revision";
import { use_markdown_translation, use_mermaid_file_copy } from "../markdown_host_context";

/** 缩放的单步幅度与动画时长。 */
const zoom_step = 0.25;
const zoom_animation_time = 160;

export function MermaidFullscreen({ svg, theme_source_ref }: {
  /** 已渲染完成的图表 SVG。 */
  svg: string;
  /** 正文图表的画布；Portal 从真实宿主捕获局部主题和字体。 */
  theme_source_ref: RefObject<HTMLElement | null>;
}) {
  const translate = use_markdown_translation();
  const copy_svg_file = use_mermaid_file_copy();
  const theme_revision = use_document_theme_revision(theme_source_ref);
  const overlay_style = useMemo(() => read_mermaid_overlay_style(theme_source_ref.current), [svg, theme_revision, theme_source_ref]);
  const transform_ref = useRef<ReactZoomPanPinchContentRef | null>(null);
  const canvas_ref = useRef<HTMLDivElement>(null);
  const [copied, set_copied] = useState(false);
  const [copying, set_copying] = useState(false);
  const [export_error, set_export_error] = useState<"mermaid.copy_failed" | "mermaid.download_failed" | null>(null);
  // 缩放层需要一个确定尺寸的内容才能计算适配；尺寸取自 SVG 自己的 viewBox。
  const svg_size = useMemo(() => read_mermaid_svg_size(svg), [svg]);

  const zoom_in = useCallback(() => void transform_ref.current?.zoomIn(zoom_step, zoom_animation_time), []);
  const zoom_out = useCallback(() => void transform_ref.current?.zoomOut(zoom_step, zoom_animation_time), []);
  const fit_to_view = useCallback(() => void transform_ref.current?.fitToView({ mode: "contain" }), []);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => set_copied(false), 1500);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const export_diagram = async (action: "copy" | "download") => {
    if (action === "copy" && copying) return;
    set_export_error(null);
    try {
      const svg_element = canvas_ref.current?.querySelector("svg");
      if (!svg_element) throw new Error("Diagram is unavailable");
      if (action === "copy") {
        if (!copy_svg_file) return;
        set_copying(true);
        set_copied(false);
        await copy_svg_file(snapshot_mermaid_svg(svg_element));
        set_copied(true);
      } else {
        await download_mermaid_png(svg_element, "mermaid-diagram.png");
      }
    } catch {
      set_copied(false);
      set_export_error(action === "copy" ? "mermaid.copy_failed" : "mermaid.download_failed");
    } finally {
      if (action === "copy") set_copying(false);
    }
  };

  return (
    <div className="markdown-mermaid-overlay" style={overlay_style}>
      <TransformWrapper
        ref={transform_ref}
        initialScale={1}
        minScale={0.05}
        maxScale={8}
        limitToBounds={false}
        centerOnInit={false}
        fitOnInit="contain"
        doubleClick={{ disabled: true }}
        wheel={{ step: 0.08 }}
        panning={{ velocityDisabled: true }}
      >
        <TransformComponent
          wrapperStyle={{ width: "100%", height: "100%" }}
          contentStyle={svg_size ? { width: svg_size.width, height: svg_size.height } : undefined}
        >
          <div
            ref={canvas_ref}
            className="markdown-mermaid-fullscreen-canvas"
            style={svg_size ? { width: svg_size.width, height: svg_size.height } : undefined}
            dangerouslySetInnerHTML={{ __html: svg }}
          />
        </TransformComponent>
      </TransformWrapper>

      <div className="markdown-mermaid-controls is-actions">
        {copy_svg_file ? (
          <Button
            size="icon"
            title={translate(copied ? "mermaid.copied" : "mermaid.copy_svg_file")}
            aria-label={translate("mermaid.copy_svg_file")}
            disabled={copying}
            focusableWhenDisabled
            onClick={() => void export_diagram("copy")}
          >
            {copied ? <TbCheck aria-hidden /> : <TbCopy aria-hidden />}
          </Button>
        ) : null}
        <Button size="icon" title={translate("mermaid.download_png")} aria-label={translate("mermaid.download_png")} onClick={() => void export_diagram("download")}>
          <TbDownload aria-hidden />
        </Button>
        <Dialog.Close render={<Button size="icon" />} title={translate("mermaid.exit_fullscreen")} aria-label={translate("mermaid.exit_fullscreen")}>
          <TbX aria-hidden />
        </Dialog.Close>
      </div>

      <div className="markdown-mermaid-controls">
        <Button size="icon" title={translate("mermaid.zoom_in")} aria-label={translate("mermaid.zoom_in")} onClick={zoom_in}>
          <TbZoomIn aria-hidden />
        </Button>
        <Button size="icon" title={translate("mermaid.zoom_out")} aria-label={translate("mermaid.zoom_out")} onClick={zoom_out}>
          <TbZoomOut aria-hidden />
        </Button>
        <Button size="icon" title={translate("mermaid.fit")} aria-label={translate("mermaid.fit")} onClick={fit_to_view}>
          <TbRestore aria-hidden />
        </Button>
        {export_error ? (
          <p className="markdown-mermaid-export-error" role="alert">
            {translate(export_error)}
          </p>
        ) : null}
      </div>
    </div>
  );
}
