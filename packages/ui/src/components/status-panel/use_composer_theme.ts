/**
 * Work 输入外壳的宿主主题读取：沿真实 DOM 祖先读取 variant 与 mode。
 * Desktop 在 html 设置主题，SDK 可使用局部 ThemeContainer；只观察祖先主题属性，
 * 不读取全局 store、不写宿主主题，也不通过 key 重建编辑器或表单。
 */
import { useLayoutEffect, useState, type RefObject } from "react";
import type { DowncityThemeMode, DowncityThemeVariant } from "../../types/components";

const theme_variants: readonly string[] = ["downcity", "graph", "mono", "bauhaus", "neutral", "zinc", "slate", "stone", "blue"];

/** 调用方的稳定内容节点位于局部主题根内部；从主题根的父级开始解析，避免读到自己。 */
export function use_composer_theme(content_ref: RefObject<HTMLElement | null>, enabled: boolean) {
  const [theme, set_theme] = useState<{
    /** 最近宿主的现有主题名称，未知值回退 SDK neutral。 */
    variant: DowncityThemeVariant;
    /** 最近宿主已解析的浅深模式，输入页原样使用。 */
    mode: DowncityThemeMode;
  }>({ variant: "neutral", mode: "light" });
  useLayoutEffect(() => {
    const shell = content_ref.current?.parentElement;
    if (!enabled || !shell) return;
    const ancestors: HTMLElement[] = [];
    for (let element = shell.parentElement; element; element = element.parentElement) ancestors.push(element);
    const read_theme = () => {
      const variant_value = ancestors.find(element => element.hasAttribute("data-theme"))?.dataset.theme;
      const variant = theme_variants.includes(variant_value ?? "") ? variant_value as DowncityThemeVariant : "neutral";
      const mode_owner = ancestors.find(element => element.hasAttribute("data-mode") || element.classList.contains("dark"));
      const mode = mode_owner?.dataset.mode === "dark" || (!mode_owner?.dataset.mode && mode_owner?.classList.contains("dark")) ? "dark" : "light";
      set_theme(current => current.variant === variant && current.mode === mode ? current : { variant, mode });
    };
    read_theme();
    const observer = new MutationObserver(read_theme);
    for (const ancestor of ancestors) observer.observe(ancestor, { attributes: true, attributeFilter: ["data-theme", "data-mode", "class"] });
    return () => observer.disconnect();
  }, [content_ref, enabled]);
  return theme;
}
