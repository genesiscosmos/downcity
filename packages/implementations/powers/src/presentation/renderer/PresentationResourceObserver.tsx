/**
 * 界面级真实图片加载观测。img 事件包括 Markdown；CSS 背景通过同地址的一次性浏览器图片探针观测。
 * 不预取网络正文、不重试资源、不等待 GUI 来完成 show。服务端持久去重是唯一投递事实。
 */
import { useEffect, useMemo, useRef, useState, type SyntheticEvent } from "react";
import { collect_presentation_resources } from "../Resources.js";
import { resolve_presentation_resource } from "./PresentationMedia.js";
import type { PresentationResourceObserverProps } from "../types/Media.js";

/** 地址变化后旧错误不覆盖新图片；同一组件生命周期只发送一次失败，重挂载由服务端去重。 */
export function PresentationResourceObserver({ content, values, host, children }: PresentationResourceObserverProps) {
  const [failed, set_failed] = useState<string[]>([]);
  const [delivery_error, set_delivery_error] = useState("");
  const reported = useRef(new Set<string>());
  const container = useRef<HTMLDivElement>(null);
  // 预览中的 img 可能在发布前已经失败或被上游替换成占位符，保留实际事件的地址。
  const failed_urls = useRef(new Set<string>());
  const resources = useMemo(() => {
    if (host.preview) return { all: [] as string[], backgrounds: [] as string[] };
    return { all: collect_presentation_resources(content, values), backgrounds: collect_presentation_resources(content, values, true) };
  }, [content, values, host.preview]);
  function original_source(url: string): string | undefined {
    return resources.all.find((candidate) => resolve_presentation_resource(candidate, host.resolve_resource) === url);
  }
  function report_failure(source: string): void {
    if (host.preview) return;
    set_failed((previous) => previous.includes(source) ? previous : [...previous, source]);
    if (!host.resource_failure || reported.current.has(source)) return;
    reported.current.add(source);
    void host.resource_failure({ source, values }).then(() => set_delivery_error("")).catch(() => {
      set_delivery_error("图片加载失败；失败记录未获保存确认，Agent 可能尚未收到。");
    });
  }
  function on_error(event: SyntheticEvent): void {
    if (!(event.target instanceof HTMLImageElement)) return;
    const url = event.target.getAttribute("src") ?? "";
    if (url && failed_urls.current.size < 32) failed_urls.current.add(url);
    const source = original_source(url);
    if (source) report_failure(source);
  }
  function on_load(event: SyntheticEvent): void {
    if (!(event.target instanceof HTMLImageElement)) return;
    const url = event.target.getAttribute("src") ?? "";
    failed_urls.current.delete(url);
    const source = original_source(url);
    if (source) set_failed((previous) => previous.filter((value) => value !== source));
  }
  useEffect(() => {
    if (host.preview) return;
    // 不重新请求图片；补收预览阶段的实际失败，以及已完成加载但没有再次触发事件的 DOM。
    for (const image of container.current?.querySelectorAll("img") ?? []) {
      const url = image.getAttribute("src") ?? "";
      if (url && image.complete && image.naturalWidth === 0 && failed_urls.current.size < 32) failed_urls.current.add(url);
    }
    for (const url of failed_urls.current) {
      const source = original_source(url);
      if (source) report_failure(source);
    }
  }, [resources, values, host.preview, host.resource_failure, host.resolve_resource]);
  const visible_failure = failed.some((source) => resources.all.includes(source));
  return <div ref={container} className="downcity-presentation-resources" onErrorCapture={on_error} onLoadCapture={on_load}>
    {children}
    {resources.backgrounds.map((source) => <img key={source} src={resolve_presentation_resource(source, host.resolve_resource)} alt="" hidden aria-hidden="true" />)}
    {visible_failure && <p role="status" className="downcity-presentation-media-error">部分图片无法加载，文字内容仍可查看。</p>}
    {delivery_error && visible_failure && <p role="alert" className="downcity-presentation-media-error">{delivery_error}</p>}
  </div>;
}
