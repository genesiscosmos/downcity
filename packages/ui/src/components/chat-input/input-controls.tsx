/** 富文本输入专用紧凑控件：尺寸、操作状态与菜单几何不随全局 Button/Dropdown 默认值变化。 */
import { forwardRef } from "react";
import { TbPlus, TbPhoto, TbPaperclip } from "./input-icons";
import { Menu } from "@base-ui/react/menu";
import { cn } from "../../lib/utils";
import { use_theme_portal_container } from "../theme-container";
import type { ChatInputButtonProps } from "../../types/chat-input";

/** Slash 与附件菜单共同使用的行布局；键盘选中与普通悬停分开表达。 */
export const input_menu_item_class_name = "dc-menu-item";
export const input_menu_item_selected_class_name = "dc-menu-item-selected";

/** 输入栏按钮使用 SDK 紧凑高度；主操作颜色来自宿主语义令牌，保留原生按钮的焦点与禁用行为。 */
export const InputButton = forwardRef<HTMLButtonElement, ChatInputButtonProps>(function InputButton({ className, variant = "default", size = "default", type = "button", ...props }, ref) {
  return <button ref={ref} type={type} data-variant={variant === "primary" ? "primary" : "ghost"} className={cn(
    "dc-button inline-flex flex-none items-center justify-center whitespace-nowrap rounded-control border-none transition-colors disabled:pointer-events-none [&_svg]:pointer-events-none [&_svg]:shrink-0",
    size === "icon" ? "size-(--ui-control-height-24) shrink-0 p-0 [&_svg]:size-(--ui-control-icon-size)" : "h-(--ui-control-height-24) w-auto min-w-0 gap-1 px-1.5 text-2xs leading-4 [&_svg]:size-(--ui-control-icon-size)",
    variant === "primary" && "[&_svg]:text-current",
    className,
  )} {...props} />;
});

export const InputMenu = Menu.Root;
export const InputMenuTrigger = Menu.Trigger;

/** 附件菜单采用 13rem 最小宽度；裁剪表面与滚动内容分层，避免滚动条穿出圆角。 */
export function InputMenuContent({ children }: Pick<Menu.Popup.Props, "children">) {
  const theme_container = use_theme_portal_container();
  return <Menu.Portal container={theme_container}><Menu.Positioner side="top" sideOffset={4} align="start" className="z-50 outline-none">
    <Menu.Popup data-surface="floating" className="dc-container dc-menu-surface dc-floating-motion chat-input-menu-surface min-w-52">
      <div role="presentation" className="dc-container-section dc-container-scroll dc-menu-scroll">{children}</div>
    </Menu.Popup>
  </Menu.Positioner></Menu.Portal>;
}

/** Base UI 统一处理焦点、鼠标与键盘导航；行样式只属于输入菜单。 */
export function InputMenuItem({ className, ...props }: Menu.Item.Props) {
  return <Menu.Item className={(state) => cn(input_menu_item_class_name, typeof className === "function" ? className(state) : className)} {...props} />;
}

/** 宿主文件选择器和浏览器菜单共用添加按钮，避免工具栏出现重复入口。 */
export function AttachmentAction({ disabled, translate, on_attach, pick_file, pick_image }: {
  /** 编辑器只读或正在提交时禁止选取。 */ disabled?: boolean;
  /** 当前编辑实例的本地化文案。 */ translate(key: string): string;
  /** 宿主接管添加动作时不打开内置菜单。 */ on_attach?: () => void;
  /** 选取普通文件，沿用编辑器的异步目标检查。 */ pick_file(): void;
  /** 只选取图片，沿用编辑器的文件大小校验。 */ pick_image(): void;
}) {
  const label = translate("composer.add_content");
  const trigger = <InputButton size="icon" className="chat-composer-add rounded-full" aria-label={label} title={label} disabled={disabled} onClick={on_attach}><TbPlus className="size-4" /></InputButton>;
  if (on_attach) return trigger;
  return <InputMenu>
    <InputMenuTrigger render={trigger} />
    <InputMenuContent>
      <InputMenuItem onClick={pick_file}><TbPaperclip className="size-4" /><span>{translate("composer.attach_file")}</span></InputMenuItem>
      <InputMenuItem onClick={pick_image}><TbPhoto className="size-4" /><span>{translate("composer.attach_image")}</span></InputMenuItem>
    </InputMenuContent>
  </InputMenu>;
}
