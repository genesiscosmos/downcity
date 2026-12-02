/**
 * Avatar image loading and fallback timing remain owned by Base UI.
 * SDK skins supply fallback colors; render, refs and state-based classes stay composable.
 */
"use client";

import { Avatar as Primitive } from "@base-ui/react/avatar";
import { cn } from "../lib/utils";

function avatar({ className: class_name, ...props }: Primitive.Root.Props) {
  return <Primitive.Root data-slot="avatar" className={(control_state) => cn("dc-avatar", typeof class_name === "function" ? class_name(control_state) : class_name)} {...props} />;
}

function avatar_image({ className: class_name, ...props }: Primitive.Image.Props) {
  return <Primitive.Image data-slot="avatar-image" className={(control_state) => cn("dc-avatar-image", typeof class_name === "function" ? class_name(control_state) : class_name)} {...props} />;
}

function avatar_fallback({ className: class_name, ...props }: Primitive.Fallback.Props) {
  return <Primitive.Fallback data-slot="avatar-fallback" className={(control_state) => cn("dc-avatar-fallback", typeof class_name === "function" ? class_name(control_state) : class_name)} {...props} />;
}

export { avatar as Avatar, avatar_fallback as AvatarFallback, avatar_image as AvatarImage };
