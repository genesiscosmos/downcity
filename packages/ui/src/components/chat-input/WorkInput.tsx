/** Work 输入：组合共享编辑器，保留事务提交、队列、编辑与 steer。 */
import type { WorkInputProps } from "../../types/chat-input";
import { PromptInput } from "./PromptInput";

/** 队列内容与处理时机由宿主拥有，编辑器只表达提交意图。 */
export function WorkInput(props: WorkInputProps) {
  return <PromptInput {...props} submission_mode="single" can_queue={!props.edit_mode && (props.can_queue ?? true)} clear_on_submit={props.clear_on_submit ?? "success"} />;
}
