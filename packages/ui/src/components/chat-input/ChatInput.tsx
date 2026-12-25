/** 连续聊天输入：立即交出消息快照，保留编辑权限，回执由宿主逐条呈现。 */
import type { ChatInputProps } from "../../types/chat-input";
import { PromptInput } from "./PromptInput";

/** 宿主可提供运行态与停止操作；输入非空时仍连续发送，不进入 Work 队列。 */
export function ChatInput(props: ChatInputProps) {
  return <PromptInput {...props} submission_mode="continuous" clear_on_submit busy={props.busy ?? false} can_queue={false}
    has_pending_queue={false} edit_mode={undefined} send_message={input => props.send_message(input)} />;
}
