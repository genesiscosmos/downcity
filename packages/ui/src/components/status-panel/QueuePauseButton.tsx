"use client";
/** 整队暂停按钮：composer 底部工具栏和独立队列共享文案、切换行为与编辑锁定规则。 */
import { TbPlayerPause, TbPlayerPlay } from "react-icons/tb";
import { ControlMessagesProvider, use_control_translation as use_translation } from "../../lib/control-messages";
import type { MessageQueueProps } from "../../types/status-panel";
import { StatusPanelButton } from "./status-panel-button";
import { ComposerButton } from "../chat-input/ComposerButton";

/** 独立队列使用紧凑操作，组合输入使用底栏按钮。 */
type QueuePauseProps = Pick<MessageQueueProps, "queue_paused" | "editing_message_id" | "set_queue_paused" | "translate"> & {
  /** 仅在输入底栏中启用圆形或胶囊形的 28px 操作。 */
  in_composer?: boolean;
};

/** 宿主持有暂停状态；编辑队列消息时禁止改变整队调度状态。 */
function QueuePauseButtonContent({ queue_paused, editing_message_id, set_queue_paused, in_composer }: QueuePauseProps) {
  const PauseButton = in_composer ? ComposerButton : StatusPanelButton;
  const translate = use_translation("chat");
  return <PauseButton disabled={Boolean(editing_message_id)} className="rounded-full"
    title={translate(queue_paused ? "queue.resume_all" : "queue.pause_all")}
    aria-label={translate(queue_paused ? "queue.resume_all" : "queue.pause_all")}
    onClick={() => set_queue_paused(!queue_paused)}>
    {queue_paused ? <TbPlayerPlay aria-hidden="true" /> : <TbPlayerPause aria-hidden="true" />}
    <span className="status-queue-pause-label">{translate(queue_paused ? "queue.resume" : "queue.pause")}</span>
  </PauseButton>;
}

/** 保留独立队列的宿主翻译，也可继承组合面板的翻译上下文。 */
export function QueuePauseButton(props: QueuePauseProps) {
  return <ControlMessagesProvider translate={props.translate}><QueuePauseButtonContent {...props} /></ControlMessagesProvider>;
}
