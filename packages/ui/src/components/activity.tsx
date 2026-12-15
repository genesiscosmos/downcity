/** Activity 只持有有序条目的统一间距；Agent 与 Inbox 都通过同一结构组合 ActivityItem。 */
import type { ActivityProps } from "../types/activity-components";
import { parse_unified_diff } from "../lib/file-diff";
import { use_control_translation } from "../lib/control-messages";
import { cn } from "../lib/utils";

/** 保留 children 的业务顺序与稳定 key，不负责记录分类或详情解析。 */
export function Activity({ children, nested, class_name }: ActivityProps) {
  return <div className={cn("activity", nested && "activity-tool-group-body", class_name)}>{children}</div>;
}

/** 单次编辑的紧凑差异，复用文件补丁解析，不显示第二个文件头。 */
export function ActivityDiff({ patch }: {
  /** 单文件 unified diff，亦可只含带加减标记的行。 */ patch: string;
}) {
  const translate = use_control_translation("chat");
  return <div className="activity-tool-edit-diff">{parse_unified_diff(patch).map((row, index) => {
    const marker = row.type === "addition" ? "+ " : row.type === "removal" ? "− " : "";
    const text = row.type === "omitted" ? translate("file_diff.unmodified", { count: row.count }) : row.text;
    return <pre key={index} className={`activity-tool-diff-line is-${row.type}`}><code>{marker}{text}</code></pre>;
  })}</div>;
}
