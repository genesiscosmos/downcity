/** PromptInput 的文档操作与查询值；异步目标权限由编辑器持有。 */
import type { JSONContent } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { Editor } from "@tiptap/react";
import { read_chat_composer_code_fence } from "./chatComposerCodeFence";

/** Slash、Workspace 文件或 Group 成员候选共用的编辑器查询范围。 */
export interface ComposerQuery {
  /** 查询文本，不含开头的 / 或 @。 */
  query: string;
  /** 查询触发字符在文档中的位置。 */
  from: number;
  /** 查询文本末端在文档中的位置。 */
  to: number;
}

/** 查询文本与范围均未变化时，保留已有状态引用。 */
export function retain_composer_query(current: ComposerQuery | undefined, next: ComposerQuery | undefined): ComposerQuery | undefined {
  return current?.query === next?.query && current?.from === next?.from && current?.to === next?.to ? current : next;
}

/** 一次等待写入 composer store 的本地草稿。 */
export interface PendingDraftSync {
  /** 输入当时的不可变编辑文档；发布时才导出 JSON，切换后仍可安全保存。 */
  document: ProseMirrorNode;
  /** 草稿生成时对应的 Session 写入函数，避免切换 Session 后写错目标。 */
  update_draft(input: JSONContent): void;
}

/**
 * 把当前段落开头到光标之间的围栏行换成空代码块。
 *
 * 必须显式 `deleteRange` 再 `setCodeBlock`，不能只调 `setCodeBlock`：
 * `setBlockType` 会保留块内文本，那三个反引号与语言会留在代码的第一行。
 *
 * 位置从段落起点算而不是从光标回退固定长度：段落里可能还有前导空格，
 * 回退会漏掉它们，在代码里留下空格。
 */
export function apply_code_fence(current_editor: Editor): void {
  const { $from } = current_editor.state.selection;
  const fence = read_chat_composer_code_fence($from.parent.textBetween(0, $from.parentOffset, "\n", "\0"));
  if (!fence) return;
  const chain = current_editor.chain().focus().deleteRange({ from: $from.start(), to: $from.pos });
  // 无语言的围栏不传 attrs：`setCodeBlock` 的参数类型要求 language 必填，但空对象会被 schema 默认值接管。
  if (fence.language) chain.setCodeBlock({ language: fence.language }).run();
  else chain.setCodeBlock().run();
}

/** 在代码块外插入内容：代码块的内容模型是 `text*`，放不下原子节点。 */
export function insert_content_outside_code(current_editor: Editor, content: Parameters<Editor["commands"]["insertContent"]>[0]): void {
  const in_code = current_editor.state.selection.$from.parent.type.spec.code;
  current_editor.chain().focus(in_code ? "end" : undefined).insertContent(content).run();
}

/** 把浏览器文件读取成可跨 IPC 传递的 Data URL。 */
export function read_file_as_data_url(file: File): Promise<string> {
  return new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result || "")); reader.onerror = () => reject(reader.error ?? new Error(`Unable to read ${file.name}`)); reader.readAsDataURL(file); });
}

