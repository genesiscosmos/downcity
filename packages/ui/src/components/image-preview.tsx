"use client";

/**
 * Downcity ImagePreview 纯 UI 图片全屏预览。
 *
 * 关键说明（中文）
 * - 受控开关不变，Dialog 原语统一管理焦点约束、恢复、Escape 与遮罩关闭。
 * - 图片来源由宿主通过 src 提供，不访问文件系统或应用桥接能力。
 */

import { use_surface } from "./surface-provider";
import { XIcon } from "lucide-react";
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { useRef } from "react";

import { cn } from "../lib/utils";
import type { DowncityImagePreviewProps } from "../types/components";
import { use_theme_portal_container } from "./theme-container";

function image_preview({ open, onOpenChange: on_open_change, src, alt = "", className: class_name }: DowncityImagePreviewProps) {
  const region_surface = use_surface("Dialog");
  const theme_container = use_theme_portal_container();
  const close_ref = useRef<HTMLButtonElement>(null);
  return (
    <DialogPrimitive.Root open={open} onOpenChange={(next_open) => on_open_change(next_open)}>
      <DialogPrimitive.Portal container={theme_container}>
        <DialogPrimitive.Backdrop data-slot="image-preview-backdrop" className="dc-image-preview-backdrop" />
        <DialogPrimitive.Viewport data-slot="image-preview" className={cn("dc-image-preview-viewport", class_name)}>
          <DialogPrimitive.Popup data-surface={region_surface} data-slot="image-preview-popup" aria-label={alt || "Image preview"} aria-describedby={undefined} initialFocus={close_ref} className="dc-image-preview-popup">
            <DialogPrimitive.Close ref={close_ref} aria-label="Close image preview" className="dc-image-preview-close"><XIcon /></DialogPrimitive.Close>
            <img src={src} alt={alt} draggable={false} className="dc-image-preview-image" />
          </DialogPrimitive.Popup>
        </DialogPrimitive.Viewport>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

export { image_preview as ImagePreview };
