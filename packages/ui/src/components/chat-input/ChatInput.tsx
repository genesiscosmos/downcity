/** 连续聊天输入：立即交出消息快照，保留编辑权限，回执由宿主逐条呈现。 */
import type { ChatInputProps } from "../../types/chat-input";
import { PromptInput } from "./PromptInput";

/** Chat 统一提交到 Session，不提供 Work 的前端队列或 steer 入口。 */
export function ChatInput(props: ChatInputProps) {
  return <PromptInput {...props} submission_mode="continuous" clear_on_submit busy={false} stopping={false}
    stop_session={undefined} can_queue={false}
    has_pending_queue={false} edit_mode={undefined} send_message={input => props.send_message(input)} />;
}
