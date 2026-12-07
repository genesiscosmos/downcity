/** 编辑器光标浮层：以 ProseMirror 插入点为锚，复用主题 Portal 与浮层碰撞定位。 */
import { useLayoutEffect, useState, type ReactNode } from "react";
import type { Editor } from "@tiptap/react";
import { Popover } from "@base-ui/react/popover";
import { use_theme_portal_container } from "../theme-container";

/** 光标候选浮层所需的编辑器和内容。 */
interface ComposerCaretMenuProps {
  /** 当前仍挂载的编辑器；坐标始终从其最新选区读取。 */
  editor: Editor;
  /** 由编辑器管理键盘选择的候选内容。 */
  children: ReactNode;
  /** Escape 或外部点击时撤销查询，避免隐藏浮层仍拦截输入。 */
  dismiss(): void;
}

/** 创建虚拟锚，contextElement 让定位器同时跟踪编辑器祖先的滚动与布局。 */
function create_caret_anchor(editor: Editor) {
  return {
    contextElement: editor.view.dom,
    getBoundingClientRect: () => {
      const { left, top, bottom } = editor.view.coordsAtPos(editor.state.selection.head);
      return new DOMRect(left, top, 0, bottom - top);
    },
  };
}

/** 候选浮层不接管焦点；事务更新虚拟锚，滚动和尺寸变化交给 Base UI 跟踪。 */
export function ComposerCaretMenu({ editor, children, dismiss }: ComposerCaretMenuProps) {
  const theme_container = use_theme_portal_container();
  const [anchor, set_anchor] = useState(() => create_caret_anchor(editor));
  useLayoutEffect(() => {
    const update_anchor = () => set_anchor(create_caret_anchor(editor));
    update_anchor();
    editor.on("transaction", update_anchor);
    return () => { editor.off("transaction", update_anchor); };
  }, [editor]);

  return <Popover.Root open modal={false} onOpenChange={open => { if (!open) dismiss(); }}>
    <Popover.Portal container={theme_container}>
      <Popover.Positioner anchor={anchor} positionMethod="fixed" side="bottom" align="start" sideOffset={6} collisionPadding={8} collisionBoundary={[]} collisionAvoidance={{ side: "flip", align: "shift" }} className="chat-composer-caret-positioner z-50 outline-none">
        {/* Popup 只承载定位与焦点，背景和圆角由内部菜单表面统一绘制。 */}
        <Popover.Popup initialFocus={false} finalFocus={false} className="chat-composer-caret-popup outline-none">
          {children}
        </Popover.Popup>
      </Popover.Positioner>
    </Popover.Portal>
  </Popover.Root>;
}
