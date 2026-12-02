/**
 * Downcity Kbd 键盘按键提示组件。
 *
 * 关键说明（中文）
 * - 用于展示快捷键或单个键位，不负责监听键盘事件。
 * - 使用语义化 `kbd` 元素，适用于菜单、命令面板与帮助文本。
 */

import type * as React from "react";

import { cn } from "../lib/utils";

function kbd({ className: class_name, ...props }: React.ComponentProps<"kbd">) {
  return (
    <kbd
      data-slot="kbd"
      className={cn("dc-kbd", class_name)}
      {...props}
    />
  );
}

function kbd_group({ className: class_name, ...props }: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="kbd-group"
      className={cn("dc-kbd-group", class_name)}
      {...props}
    />
  );
}

export { kbd as Kbd, kbd_group as KbdGroup };
