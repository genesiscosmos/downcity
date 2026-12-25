/** 错误与重试按钮同帧呈现；只有 Session 就绪且宿主允许时才能提交。 */
import { useRef, useState } from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { Button } from "./button";
import type { SessionErrorRecoveryProps } from "../types/chat-recovery";

/** 保留原有错误行布局、提交互斥和实际操作失败反馈。 */
export function SessionErrorRecovery({ message_id, part, model_retry, can_retry = false, retry_message, retry_label = "Retry" }: SessionErrorRecoveryProps) {
  const binding = model_retry?.message_id === message_id && model_retry.error_part_id === part.part_id ? model_retry : undefined;
  const busy = useRef(false);
  const [pending, set_pending] = useState(false);
  const [error, set_error] = useState<string>();
  const enabled = binding?.status === "ready" && can_retry && !!retry_message && !pending;
  const retry = async () => {
    if (!enabled || busy.current) return;
    busy.current = true; set_pending(true); set_error(undefined);
    try { await retry_message!(message_id); }
    catch (failure) {
      set_error(failure instanceof Error ? failure.message : String(failure));
    } finally { busy.current = false; set_pending(false); }
  };
  return <div role="alert" className="min-w-0 w-full rounded-item bg-surface-subtle px-2.5 py-2">
    <div className="flex min-w-0 items-start gap-2">
      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive-surface-foreground" aria-hidden />
      <p className="min-w-0 flex-1 whitespace-pre-wrap break-words text-xs leading-[1.55] dc-chat-muted-text [overflow-wrap:anywhere]">{part.message}</p>
      {(binding || part.code !== "group_member_failed") && <Button type="button" variant="ghost" size="xs" className="[&_svg]:size-3.5" disabled={!enabled} onClick={() => void retry()}><RefreshCw aria-hidden />{retry_label}</Button>}
    </div>
    {error ? <p role="alert" className="mt-1 whitespace-pre-wrap break-words text-xs dc-chat-error-text">{error}</p> : null}
  </div>;
}
