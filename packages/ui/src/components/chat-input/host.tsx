/** 富文本输入的宿主展示桥梁；默认实现可独立工作，Context 仅在当前输入实例内有效。 */
import { createContext, useContext, useMemo, type ComponentPropsWithoutRef, type ReactNode } from "react";
import type { ChatInputHost, ChatInputMember } from "../../types/chat-input";
import { cn } from "../../lib/utils";
import { input_menu_item_class_name, input_menu_item_selected_class_name } from "./input-controls";
import { input_messages } from "./messages";

/** 插值使用 SDK 的默认英文文案；宿主可在实例边界提供其他语言。 */
function default_translate(key: string, values?: Record<string, string | number>): string {
  const text = input_messages[key] ?? key;
  return text.replace(/\{\{?(\w+)\}?\}/g, (match, name: string) => String(values?.[name] ?? match));
}
const input_host_context = createContext<ChatInputHost>({});

/** 输入节点通过同一个实例作用域访问宿主能力。 */
export function use_chat_input_host() {
  const host = useContext(input_host_context);
  return useMemo(() => ({ ...host, translate: host.translate ?? default_translate }), [host]);
}

/** 只为一个编辑器及其 NodeView 提供能力，不创建跨会话全局状态。 */
export function ChatInputHostProvider({ host, children }: { /** 当前实例的可选宿主能力。 */ host?: ChatInputHost; /** 编辑器与节点视图。 */ children: ReactNode }) {
  return host ? <input_host_context.Provider value={host}>{children}</input_host_context.Provider> : <>{children}</>;
}

/** 候选菜单与负责人标签共用头像。 */
export function InputAvatar({ agent, class_name }: { /** 最小成员身份。 */ agent: ChatInputMember; /** 宿主指定的尺寸。 */ class_name: string }) {
  const host = use_chat_input_host();
  return host.render_avatar?.(agent, class_name) ?? (agent.avatar_url
    ? <img src={agent.avatar_url} alt="" className={`${class_name} rounded-full object-cover`} />
    : <span aria-hidden className={`${class_name} inline-flex shrink-0 items-center justify-center rounded-full dc-chat-avatar text-xs`}>{agent.name.slice(0, 1)}</span>);
}

/** 可访问的 Slash 候选，键盘选择由所属菜单持有。 */
export function InputMenuItem({ is_selected, className = "", ...props }: ComponentPropsWithoutRef<"button"> & { /** 当前键盘选中项。 */ is_selected?: boolean }) {
  return <button type="button" className={cn(input_menu_item_class_name, is_selected && input_menu_item_selected_class_name, className)} {...props} />;
}
