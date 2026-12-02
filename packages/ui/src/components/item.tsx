/**
 * Downcity Item 通用内容项组合组件。
 *
 * 关键说明（中文）
 * - 用于搜索结果、资源列表、设置入口和选择候选项等重复布局。
 * - 组件只定义内容层级，不包含菜单、路由或业务选择状态。
 */

import { mergeProps } from "@base-ui/react/merge-props";
import { useRender } from "@base-ui/react/use-render";
import { cva, type VariantProps } from "class-variance-authority";
import type * as React from "react";

import type {
  DowncityItemMediaVariant,
  DowncityItemSize,
  DowncityItemVariant,
} from "../types/components";
import { cn } from "../lib/utils";

const item_variants = cva(
  "group/item dc-item",
  {
    variants: {
      variant: {
        default: "dc-item-default",
        outline: "dc-item-outline",
        muted: "dc-item-muted",
      } satisfies Record<DowncityItemVariant, string>,
      size: {
        default: "dc-item-size-default",
        sm: "dc-item-size-sm",
      } satisfies Record<DowncityItemSize, string>,
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

function Item({
  className,
  variant = "default",
  size = "default",
  render,
  ...props
}: useRender.ComponentProps<"div"> & VariantProps<typeof item_variants>) {
  return useRender({
    defaultTagName: "div",
    props: mergeProps<"div">(
      {
        className: cn(item_variants({ variant, size }), className),
      },
      props,
    ),
    render,
    state: {
      slot: "item",
      variant,
      size,
    },
  });
}

const item_media_variant_class_names: Record<DowncityItemMediaVariant, string> = {
  default: "dc-item-media-default",
  icon: "dc-item-media-icon",
  image: "dc-item-media-image",
};

function ItemMedia({
  className,
  variant = "default",
  ...props
}: React.ComponentProps<"div"> & {
  /** 媒体槽的尺寸、裁剪与图标承载方式。 */
  variant?: DowncityItemMediaVariant;
}) {
  return (
    <div
      data-slot="item-media"
      data-variant={variant}
      className={cn(
        "dc-item-media",
        item_media_variant_class_names[variant],
        className,
      )}
      {...props}
    />
  );
}

function ItemContent({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="item-content"
      className={cn("dc-item-content", className)}
      {...props}
    />
  );
}

function ItemTitle({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="item-title"
      className={cn("dc-item-title", className)}
      {...props}
    />
  );
}

function ItemDescription({ className, ...props }: React.ComponentProps<"p">) {
  return (
    <p
      data-slot="item-description"
      className={cn("dc-item-description", className)}
      {...props}
    />
  );
}

function ItemActions({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="item-actions"
      className={cn("dc-item-actions", className)}
      {...props}
    />
  );
}

function ItemGroup({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="item-group"
      className={cn("dc-item-group", className)}
      {...props}
    />
  );
}

export {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
  item_variants,
};
