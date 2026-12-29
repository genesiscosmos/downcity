"use client";

/** 组件默认值沿 React 树传递，包括 Portal；颜色本身始终由 CSS 和实际 DOM 解析。 */
import { createContext, useContext, useMemo } from "react";
import type { SurfaceDefaults, SurfaceProviderProps } from "../types/surface";

// 没有应用配置时，SDK 不输出任何区域名，组件直接使用宿主 Theme。
const surface_context = createContext<Readonly<SurfaceDefaults>>({});

/** 嵌套时只改指定组件。undefined 不覆盖父级；null 明确取消默认名称。 */
export function SurfaceProvider({ surfaces, children }: SurfaceProviderProps) {
  const parent = useContext(surface_context);
  const value = useMemo(() => {
    const next = { ...parent };
    for (const key of Object.keys(surfaces) as (keyof SurfaceDefaults)[]) {
      if (surfaces[key] !== undefined) next[key] = surfaces[key];
    }
    return next;
  }, [parent, surfaces]);
  return <surface_context.Provider value={value}>{children}</surface_context.Provider>;
}

/** 显式名称优先，null 避开默认配置，省略时采用最近的组件默认值。 */
export function use_surface(component: keyof SurfaceDefaults, override?: string | null) {
  const defaults = useContext(surface_context);
  return (override === undefined ? defaults[component] : override) ?? undefined;
}

/** Shared Downcity shell roles. Import @downcity/ui/surfaces.css to resolve them for the active theme. */
export const downcity_surfaces = {
  Sidebar: "bar", BayBar: "bar", MainView: "main", Detail: "inset",
  ListPanel: "panel", Card: "panel", Accordion: "panel",
  Menu: "floating", Popover: "floating", Dialog: "floating",
} as const satisfies SurfaceDefaults;
