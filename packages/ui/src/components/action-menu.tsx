"use client";

/**
 * 同一业务操作的更多按钮与整行右键入口。
 * 业务只定义一份菜单内容与弹窗状态；两个入口互斥打开，Portal 内的点击不会触发行导航。
 * 行由调用方渲染，额外的右键触发区域覆盖头像、文字、空白和原有更多按钮。
 * 命名分组将原语的 data-popup-open 状态传给行样式，让菜单目标持续高亮。
 */
import { useState as use_state } from "react";
import type { ActionMenuProps } from "../types/action-menu";
import { ContextMenu, ContextMenuContent, ContextMenuGroup, ContextMenuTrigger } from "./context-menu";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuTrigger } from "./dropdown-menu";

/** 组合普通下拉入口与可选的整行右键入口。 */
function action_menu({ trigger, children, render_target }: ActionMenuProps) {
  const [dropdown_open, set_dropdown_open] = use_state(false);
  const [context_open, set_context_open] = use_state(false);
  const dropdown = <DropdownMenu open={dropdown_open} onOpenChange={(open) => {
    set_dropdown_open(open);
    if (open) set_context_open(false);
  }}>
    <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
    <DropdownMenuContent align="end" sideOffset={5} onClick={(event) => event.stopPropagation()}>
      <DropdownMenuGroup>{children}</DropdownMenuGroup>
    </DropdownMenuContent>
  </DropdownMenu>;
  if (!render_target) return dropdown;
  return <ContextMenu open={context_open} onOpenChange={(open) => {
    set_context_open(open);
    if (open) set_dropdown_open(false);
  }}>
    <ContextMenuTrigger className="group/context-menu">{render_target(dropdown)}</ContextMenuTrigger>
    <ContextMenuContent onClick={(event) => event.stopPropagation()}>
      <ContextMenuGroup>{children}</ContextMenuGroup>
    </ContextMenuContent>
  </ContextMenu>;
}

export { action_menu as ActionMenu };
