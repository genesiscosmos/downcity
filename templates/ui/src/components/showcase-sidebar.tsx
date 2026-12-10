/**
 * UI 展示页组件目录 Sidebar。
 *
 * Sidebar 只负责发出组件选择意图，不拥有右侧预览状态。
 */

import { Select } from "@downcity/ui";
import { theme_options } from "../lib/theme.js";
import { component_groups } from "../data/component-catalog.js";
import type { ShowcaseColorMode, ShowcaseSidebarProps, ShowcaseThemeId } from "../types/components.js";

/** 主题色板选择器。 */
export function ThemeSelector({ theme_id, on_theme_change, color_mode, on_color_mode_change }: { theme_id: ShowcaseThemeId; on_theme_change: (theme_id: ShowcaseThemeId) => void; color_mode: ShowcaseColorMode; on_color_mode_change: (color_mode: ShowcaseColorMode) => void }) {
  return (
    <div className="mt-3 flex flex-col gap-2">
      <Select
        aria-label="Color theme" control_size="compact" className="w-full" value={theme_id}
        options={theme_options.map(option => ({ value: option.id, label: option.label, icon: <span className={`size-2.5 rounded-full ${option.swatch_class_name}`} /> }))}
        on_value_change={value => { const choice = theme_options.find(option => option.id === value); if (choice) on_theme_change(choice.id); }}
      />
      <Select
        aria-label="Appearance" control_size="compact" className="w-full" value={color_mode}
        options={[{ value: "system", label: "System" }, { value: "light", label: "Light" }, { value: "dark", label: "Dark" }]}
        on_value_change={value => { if (value === "system" || value === "light" || value === "dark") on_color_mode_change(value); }}
      />
    </div>
  );
}

/** 桌面端固定组件目录。 */
export function ShowcaseSidebar({
  selected_component_id,
  on_select_component,
  theme_id,
  on_theme_change,
  color_mode,
  on_color_mode_change,
}: ShowcaseSidebarProps) {
  return (
    <aside className="showcase-chrome hidden w-64 shrink-0 border-r border-sidebar-border bg-sidebar lg:block">
      <div className="sticky top-0 flex h-screen flex-col overflow-y-auto px-2 py-3">
        <div className="border-b border-divider px-2 pb-3">
          <p className="text-xs font-medium text-muted-foreground">
            @downcity/ui
          </p>
          <h1 className="mt-1 text-base font-medium text-foreground">Components</h1>
          <p className="mt-1 text-xs leading-4 text-muted-foreground">
            React + Vite component showcase
          </p>
          <ThemeSelector theme_id={theme_id} on_theme_change={on_theme_change} color_mode={color_mode} on_color_mode_change={on_color_mode_change} />
        </div>

        <nav className="flex flex-col gap-4 py-3" aria-label="组件目录">
          {component_groups.map((group) => (
            <div key={group.label} className="flex flex-col gap-1">
              <p className="mb-1 px-2 text-[11px] font-medium text-muted-foreground/60">
                {group.label}
              </p>
              {group.items.map((item) => {
                const is_selected = item.id === selected_component_id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-current={is_selected ? "page" : undefined}
                    onClick={() => on_select_component(item.id)}
                    className="h-8 w-full rounded-lg px-2 text-left text-xs text-muted-foreground outline-none transition-colors hover:bg-interaction-hover hover:text-foreground aria-[current=page]:bg-interaction-selected aria-[current=page]:text-foreground"
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>
      </div>
    </aside>
  );
}
