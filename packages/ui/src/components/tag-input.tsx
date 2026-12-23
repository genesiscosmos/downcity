/** 单一输入框负责新增和原位改名。草稿与已确认标签分离，只有确认或删除才通知宿主。 */
import { useRef, useState } from "react";
import { Plus, X } from "lucide-react";
import { Button } from "./button";
import { cn } from "../lib/utils";
import type { FieldSizing } from "../types/field";

/** 受控标签列表；宿主提供本地化的输入名称与删除操作名称。 */
export interface TagInputProps extends FieldSizing {
  /** 按显示顺序排列的已确认标签，以非空且唯一的字符串作为身份。 */
  value: readonly string[];
  /** 在用户确认编辑、批量粘贴或删除后接收新的有序列表。 */
  on_value_change(value: string[]): void;
  /** 输入框的无障碍名称，通常使用字段标题。 */
  aria_label: string;
  /** 为移除按钮生成包含标签内容的无障碍名称。 */
  remove_label(tag: string): string;
  /** 传入本地化的添加操作名称时使用行内模式：仅显示标签和加号，编辑时展开输入框。 */
  inline_add_label?: string;
  /** 尚无标签时显示的短提示。 */
  placeholder?: string;
  /** 只读时展示标签，禁止添加、修改与删除。 */
  read_only?: boolean;
  /** 禁用整个字段并移出键盘导航。 */
  disabled?: boolean;
  /** 附加到字段外框的布局样式。 */
  class_name?: string;
}

const separator = /[,，\r\n]/;

/** 空输入框的第一次退格只移动焦点，第二次才删除。 */
export function TagInput({ value, on_value_change, aria_label, remove_label, placeholder, control_size = "default",
  read_only = false, disabled = false, inline_add_label, class_name }: TagInputProps) {
  const input = useRef<HTMLInputElement>(null);
  const add = useRef<HTMLButtonElement>(null);
  const [active, set_active] = useState(false);
  const last_tag = useRef<HTMLButtonElement>(null);
  const composing = useRef(false);
  const [draft, set_draft] = useState("");
  const [editing, set_editing] = useState<string | null>(null);
  const locked = read_only || disabled;
  const inline = Boolean(inline_add_label);
  const show_input = !inline || (active && !locked);
  const index = editing === null ? -1 : value.indexOf(editing);

  function reset() {
    set_editing(null);
    set_draft("");
  }

  /** 改名为空或与其他标签重复时保留原标签。 */
  function commit(text: string) {
    if (locked) return;
    reset();
    if (!text.trim() || text === editing) return;
    const incoming = new Set(text.split(separator).map((part) => part.trim()).filter(Boolean));
    const additions = [...incoming].filter((tag) => !value.includes(tag) || tag === editing);
    if (!additions.length || (additions.length === 1 && additions[0] === editing)) return;
    const next = [...value];
    if (index < 0) next.push(...additions);
    else next.splice(index, 1, ...additions);
    on_value_change(next);
  }

  function remove(tag: string) {
    on_value_change(value.filter((item) => item !== tag));
    (input.current ?? add.current)?.focus();
  }

  function render_tag(tag: string) {
    if (locked) return <span className="dc-tag-input-token" key={tag}><span>{tag}</span></span>;
    return <span className="dc-tag-input-token" key={tag}>
      <button type="button" ref={tag === value.at(-1) ? last_tag : undefined}
        onClick={() => {
          commit(draft);
          set_active(true);
          set_editing(tag);
          set_draft(tag);
          input.current?.focus();
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") (input.current ?? add.current)?.focus();
          if (event.key !== "Backspace" && event.key !== "Delete") return;
          event.preventDefault();
          if (!event.repeat) remove(tag);
        }}>{tag}</button>
      <button type="button" aria-label={remove_label(tag)} className="dc-tag-input-remove" onClick={() => remove(tag)}>
        <X aria-hidden="true" size={12} />
      </button>
    </span>;
  }

  return <div data-slot="tag-input" data-control-size={control_size} aria-disabled={disabled || undefined}
    data-inline={inline || undefined} className={cn("dc-field-group dc-tag-input", class_name)}
    onMouseDown={(event) => {
      if (!show_input || event.button !== 0 || event.target === input.current || locked) return;
      // 保持输入焦点，避免 blur 提交后标签移动而吞掉接下来的 click。
      event.preventDefault();
      if (!(event.target as Element).closest("button")) input.current?.focus();
    }}>
    {value.slice(0, index < 0 ? value.length : index).map(render_tag)}
    {show_input && <input ref={input} autoFocus={inline} className="dc-field dc-field-member" aria-label={aria_label} autoComplete="off"
      value={draft} placeholder={!value.length ? placeholder : undefined} disabled={disabled} readOnly={read_only}
      onCompositionStart={() => { composing.current = true; }}
      onCompositionEnd={() => { composing.current = false; }}
      onChange={(event) => {
        const text = event.currentTarget.value;
        if (!composing.current && separator.test(text)) commit(text);
        else set_draft(text);
      }}
      onBlur={(event) => {
        composing.current = false;
        commit(event.currentTarget.value);
        set_active(false);
      }}
      onPaste={(event) => {
        const text = event.clipboardData.getData("text/plain");
        if (locked || composing.current || !separator.test(text)) return;
        event.preventDefault();
        const field = event.currentTarget;
        commit(draft.slice(0, field.selectionStart ?? 0) + text + draft.slice(field.selectionEnd ?? draft.length));
      }}
      onKeyDown={(event) => {
        if (locked || composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
        if (event.key === "Enter" || event.key === "," || event.key === "，") {
          event.preventDefault();
          commit(draft);
        } else if (event.key === "Escape" && (inline || draft || editing !== null)) {
          event.preventDefault();
          event.stopPropagation();
          reset();
          set_active(false);
        } else if (event.key === "Backspace" && !draft && editing === null && !event.repeat) {
          event.preventDefault();
          last_tag.current?.focus();
        }
      }} />}
    {index >= 0 && value.slice(index + 1).map(render_tag)}
    {inline && !show_input && !locked && <Button ref={add} type="button" size="icon" variant="ghost"
      className="text-muted-foreground" aria-label={inline_add_label} title={inline_add_label}
      onClick={() => set_active(true)}><Plus aria-hidden="true" /></Button>}
  </div>;
}
