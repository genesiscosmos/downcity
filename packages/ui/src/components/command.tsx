"use client";

/**
 * Downcity Command 命令与搜索选择组件组。
 *
 * 关键说明（中文）
 * - 基于 cmdk 提供筛选、键盘导航与选择语义。
 * - `CommandItem` 必须放在 `CommandGroup` 中，保持清晰的结果分组。
 */

import { use_surface } from "./surface-provider";
import { SearchIcon } from "lucide-react";
import { Command as CommandPrimitive } from "cmdk";
import * as React from "react";

import type { DowncityCommandInputProps } from "../types/components";
import { cn } from "../lib/utils";

function Command({
  className,
  ...props
}: React.ComponentPropsWithoutRef<typeof CommandPrimitive>) {
  const region_surface = use_surface("Menu");
  return (
    <CommandPrimitive
      data-slot="command"
      data-surface={region_surface}
      className={cn(
        "flex h-full w-full flex-col overflow-hidden dc-command rounded-shell border",
        className,
      )}
      {...props}
    />
  );
}

function CommandInput({
  className,
  leading,
  ...props
}: DowncityCommandInputProps) {
  return (
    <div
      data-slot="command-input-wrapper"
      className="dc-command-input-wrapper flex items-center border-b px-3"
      cmdk-input-wrapper=""
    >
      {leading ?? <SearchIcon className="size-4 shrink-0" />}
      <CommandPrimitive.Input
        data-slot="command-input"
        className={cn(
          "dc-command-input h-(--ui-control-height-36) min-w-0 flex-1 py-2 text-sm",
          className,
        )}
        {...props}
      />
    </div>
  );
}

function CommandList({
  className,
  ...props
}: React.ComponentPropsWithoutRef<typeof CommandPrimitive.List>) {
  return (
    <CommandPrimitive.List
      data-slot="command-list"
      className={cn("max-h-[300px] overflow-x-hidden overflow-y-auto", className)}
      {...props}
    />
  );
}

function CommandEmpty({
  className,
  ...props
}: React.ComponentPropsWithoutRef<typeof CommandPrimitive.Empty>) {
  return (
    <CommandPrimitive.Empty
      data-slot="command-empty"
      className={cn("dc-command-empty px-3 py-6 text-center text-sm", className)}
      {...props}
    />
  );
}

function CommandGroup({
  className,
  ...props
}: React.ComponentPropsWithoutRef<typeof CommandPrimitive.Group>) {
  return (
    <CommandPrimitive.Group
      data-slot="command-group"
      className={cn(
        "dc-command-group overflow-hidden px-1 py-1 [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-2 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-medium",
        className,
      )}
      {...props}
    />
  );
}

function CommandItem({
  className,
  ...props
}: React.ComponentPropsWithoutRef<typeof CommandPrimitive.Item>) {
  return (
    <CommandPrimitive.Item
      data-slot="command-item"
      className={cn(
        "dc-command-item group/command-item relative flex cursor-default items-center gap-2.5 rounded-surface min-h-(--ui-control-height-32) px-2 py-1.5 text-xs select-none transition-colors [&_svg]:pointer-events-none [&_svg]:size-3.5 [&_svg]:shrink-0",
        className,
      )}
      {...props}
    />
  );
}

function CommandSeparator({
  className,
  ...props
}: React.ComponentPropsWithoutRef<typeof CommandPrimitive.Separator>) {
  return (
    <CommandPrimitive.Separator
      data-slot="command-separator"
      className={cn("dc-command-separator -mx-0.5 my-1 h-px", className)}
      {...props}
    />
  );
}

function CommandShortcut({ className, ...props }: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="command-shortcut"
      className={cn(
        "dc-command-shortcut ml-auto text-xs tracking-widest",
        className,
      )}
      {...props}
    />
  );
}

export {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
};
