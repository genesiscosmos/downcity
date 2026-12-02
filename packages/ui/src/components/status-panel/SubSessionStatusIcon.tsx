/** 子会话图标复用共享 status 契约：等待 warning、完成 info、失败 danger，运行与空闲保持中性。 */
import { TbAlertTriangle, TbHierarchy2, TbLoader2, TbMessageQuestion } from "react-icons/tb";
import type { SubSessionStatusIconProps } from "../../types/status-panel";
import { use_control_translation } from "../../lib/control-messages";
/** 为列表提供一致的状态与可访问名称。 */
export function SubSessionStatusIcon({ status, translate: translate_override }: SubSessionStatusIconProps) {
  const inherited = use_control_translation("chat");
  const translate = (key: string) => translate_override?.(`chat:${key}`) ?? inherited(key);
  const label = translate(status === "working" ? "conversation.responding" : status === "action_required" ? "attention.needs_input" : status === "failed" ? "attention.failed" : "attention.completed");
  if (status === "idle") return <TbHierarchy2 aria-hidden="true" className="size-3.5 dc-status-idle-icon" />;
  if (status === "completed") return <span role="img" aria-label={label} title={label} className="size-1.5 rounded-full dc-status-completed-marker" />;
  const Icon = status === "working" ? TbLoader2 : status === "action_required" ? TbMessageQuestion : TbAlertTriangle;
  return <Icon aria-label={label} title={label} role="img" className={`size-3.5 ${status === "working" ? "animate-spin dc-status-running-icon motion-reduce:animate-none" : status === "failed" ? "dc-status-failed-icon" : "dc-status-waiting-icon"}`} />;
}
