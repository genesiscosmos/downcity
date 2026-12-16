/** 富文本输入专用紧凑控件：尺寸、操作状态与菜单几何不随全局 Button/Dropdown 默认值变化。 */
import { use_surface } from "../surface-provider";
import { ComposerButton } from "./ComposerButton";
import { TbPlus, TbPhoto, TbPaperclip } from "./input-icons";
import { Menu } from "@base-ui/react/menu";
import { cn } from "../../lib/utils";
import { use_theme_portal_container } from "../theme-container";

/** Slash 与附件菜单共同使用的行布局；键盘选中与普通悬停分开表达。 */
export const input_menu_item_class_name = "dc-menu-item";
export const input_menu_item_selected_class_name = "dc-menu-item-selected";

export const InputMenu = Menu.Root;
export const InputMenuTrigger = Menu.Trigger;

/** 附件菜单采用 13rem 最小宽度；裁剪表面与滚动内容分层，避免滚动条穿出圆角。 */
export function InputMenuContent({ children }: Pick<Menu.Popup.Props, "children">) {
  const region_surface = use_surface("Menu");
  const theme_container = use_theme_portal_container();
  return <Menu.Portal container={theme_container}><Menu.Positioner side="top" sideOffset={4} align="start" className="z-50 outline-none">
    <Menu.Popup data-surface={region_surface} className="dc-container dc-menu-surface dc-floating-motion chat-input-menu-surface min-w-52">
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
  const trigger = <ComposerButton icon_only className="chat-composer-add" aria-label={label} title={label} disabled={disabled} onClick={on_attach}><TbPlus /></ComposerButton>;
  if (on_attach) return trigger;
  return <InputMenu>
    <InputMenuTrigger render={trigger} />
    <InputMenuContent>
      <InputMenuItem onClick={pick_file}><TbPaperclip className="size-4" /><span>{translate("composer.attach_file")}</span></InputMenuItem>
      <InputMenuItem onClick={pick_image}><TbPhoto className="size-4" /><span>{translate("composer.attach_image")}</span></InputMenuItem>
    </InputMenuContent>
  </InputMenu>;
}
