/**
 * 组合页面提交后的焦点交接。只恢复请求所属的可见、可编辑 ProseMirror view，
 * 保留其文档选区；新页面、卸载或用户的新焦点选择可撤销尚未执行的交接。
 */
import type { Editor } from "@tiptap/core";

/**
 * 在 React 提交结束后的动画帧使用 view.focus 同步恢复 DOM 选区。
 * Tiptap commands.focus 内部另排不可取消的动画帧，不适合可被页签切换撤销的交接。
 */
export function schedule_composer_focus(editor: Editor, is_current: () => boolean): () => void {
  const dom = editor.view.dom;
  const owner_document = dom.ownerDocument;
  const owner_window = owner_document.defaultView;
  if (!owner_window) return () => {};
  const focused_at_request = owner_document.activeElement;
  const frame = owner_window.requestAnimationFrame(() => {
    if (editor.isDestroyed || !is_current() || !editor.isEditable || !dom.isConnected
      || dom.closest("[hidden], [inert]") || !dom.getClientRects().length) return;
    // 用户已选择其他控件或另一 composer 时，旧返回请求不再拥有焦点。
    if (owner_document.activeElement !== focused_at_request && !dom.contains(owner_document.activeElement)) return;
    editor.view.focus();
  });
  return () => owner_window.cancelAnimationFrame(frame);
}
