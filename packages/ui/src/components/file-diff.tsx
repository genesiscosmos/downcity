/** 文件改动在消息和审阅面板中的共同展示。仅展开时解析补丁；导航、链接和跨消息状态由宿主提供。 */
import { useEffect, useState, type ComponentType, type ReactNode } from "react";
import { TbArrowRight, TbCheck, TbChevronDown, TbChevronRight, TbChevronUp, TbDots, TbExternalLink, TbLink } from "react-icons/tb";
import type { SessionTurnFileDiffData } from "@downcity/type";
import { Badge } from "./badge";
import { Button } from "./button";
import { List } from "./list";
import { Menu } from "./menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip";
import { cn } from "../lib/utils";
import { use_control_translation } from "../lib/control-messages";
import type { ChatControlTranslate } from "../types/chat-controls";
import { parse_unified_diff } from "../lib/file-diff";

/** 外部显示状态仅接管布尔选择；宿主可在切换前记录滚动位置。 */
export interface FileDiffDisclosureProps {
  /** 当前消息内的稳定部件身份。 */ part_id: string;
  /** 区分文件列表与逐文件展开选择的键。 */ kind: string;
  /** 传入保存的选择；未操作时由视图决定初始开合。 */ children(choice: boolean | undefined, set_choice: (value: boolean) => void): ReactNode;
}

/** 展示结构兼容完整 Session 差异及仅含路径、增删数量和补丁的聊天摘要。 */
export interface FileDiffProps {
  /** 受信任的逐文件补丁与汇总值，展示不读取工作目录。 */
  data: Pick<SessionTurnFileDiffData, "additions" | "deletions"> & {
    /** 已按宿主顺序排列的文件，无需补写未知的变更类型。 */
    files: readonly Omit<SessionTurnFileDiffData["files"][number], "status">[];
  };
  /** 消息外展示时可省略；同一消息内多个差异需使用不同标识。 */ part_id?: string;
  /** inline 首屏三项，review 展示全部文件并默认展开。 */ variant?: "inline" | "review";
  /** 选择当前差异并打开完整审阅视图，省略时不显示入口。 */ on_review?(): void;
  /** 在宿主文件浏览器打开相对路径。 */ open_file?(path: string): void;
  /** 由宿主生成可复制链接；未配置时不渲染复制菜单。 */ file_link?(path: string): string;
  /** 可选的消息折叠状态适配器，默认使用局部状态。 */ disclosure?: ComponentType<FileDiffDisclosureProps>;
  /** 可选的 chat 命名空间文案。 */ translate?: ChatControlTranslate;
}

/** 无宿主持久化时，每个折叠区域独立管理用户选择。 */
function LocalDisclosure({ children }: FileDiffDisclosureProps) {
  const [choice, set_choice] = useState<boolean>();
  return children(choice, set_choice);
}

/** 文件数和增删统计始终来自传入的数据，不从可能被截断的补丁重新估算。 */
export function FileDiff({ part_id = "", data, variant = "inline", disclosure: Disclosure = LocalDisclosure, on_review, open_file, file_link, translate }: FileDiffProps) {
  const inherited = use_control_translation("chat");
  const t = translate ?? inherited;
  const review = variant === "review";
  const count = data.files.length;
  const title = t("file_diff.file_count", { count });
  if (!count) return null;
  return <Disclosure key={part_id} part_id={part_id} kind="diff.files.expanded">{(choice, set_choice) => {
    const show_all = review || !!choice;
    const files = (show_all ? data.files : data.files.slice(0, 3)).map(file => (
      <Disclosure key={file.file} part_id={part_id} kind={JSON.stringify(["diff.file.expanded", variant, file.file])}>
        {(expanded, set_expanded) => <FilePatch file={file} review={review} expanded={expanded ?? review} set_expanded={set_expanded} translate={t} open_file={open_file} file_link={file_link} />}
      </Disclosure>
    ));
    const stats = <DiffStats additions={data.additions} deletions={data.deletions} />;
    if (review) return <section className="file-diff-review-panel">
      <header className="file-diff-review-summary">
        <span className="min-w-0 truncate text-xs font-medium">{title}</span>{stats}
      </header>
      <List className="gap-3 px-3 pb-3">{files}</List>
    </section>;

    return <List.Panel data-surface="panel"
      class_name="text-2xs"
      label={<span className="flex min-h-(--ui-control-height-44) items-center gap-2.5 text-2xs">
        <Badge size="sm" tone="neutral">{title}</Badge>{stats}
      </span>}
      action={on_review && <Tooltip>
        <TooltipTrigger render={<Button variant="ghost" />} onClick={on_review} aria-label={t("file_diff.review_hint")}>
          <span>{t("file_diff.review")}</span><TbArrowRight aria-hidden />
        </TooltipTrigger>
        <TooltipContent>{t("file_diff.review_hint")}</TooltipContent>
      </Tooltip>}
    >
      {files}
      {count > 3 && <List.Action size="compact">
        <button type="button" aria-expanded={show_all} onClick={() => set_choice(!show_all)} className="dc-surface-muted flex w-full cursor-pointer items-center gap-1.5 self-stretch px-3.5 text-left text-2xs outline-none">
          {show_all ? <TbChevronUp className="size-3.5" /> : <TbChevronDown className="size-3.5" />}
          {show_all ? t("file_diff.collapse") : t("file_diff.show_more", { count: count - 3 })}
        </button>
      </List.Action>}
    </List.Panel>;
  }}</Disclosure>;
}

/** 保留正负号，使颜色不是唯一改动标识。 */
function DiffStats({ additions, deletions }: Pick<SessionTurnFileDiffData, "additions" | "deletions">) {
  return <span className="shrink-0 tabular-nums"><span className="text-success">+{additions}</span><span className="ml-1 text-destructive">-{deletions}</span></span>;
}

/** 文件操作与展开触发器同级；复制和打开不会切换文件的展开状态。 */
function FilePatch({ file, review, expanded, set_expanded, translate: t, open_file, file_link }: Pick<FileDiffProps, "open_file" | "file_link"> & {
  /** 当前文件及其补丁。 */ file: FileDiffProps["data"]["files"][number];
  /** 使用面板内的纵向间距与独立滚动高度。 */ review: boolean;
  /** 当前可见状态。 */ expanded: boolean;
  /** 仅在用户显式操作时保存选择。 */ set_expanded(value: boolean): void;
  /** 已解析的本地化函数。 */ translate: ChatControlTranslate;
}) {
  const [feedback, set_feedback] = useState<"copied" | "failed">();
  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => set_feedback(undefined), 1600);
    return () => window.clearTimeout(timer);
  }, [feedback]);
  const copy_link = async () => {
    if (!file_link) return;
    try { await navigator.clipboard.writeText(file_link(file.file)); set_feedback("copied"); }
    catch { set_feedback("failed"); }
  };
  return <div data-expanded={expanded} className={cn("file-diff-file group/file shrink-0 overflow-hidden", review && "file-diff-review-file")}>
    <List.Action size="compact" class_name={cn("relative gap-2.5 px-3 py-1.5", review && "min-h-(--ui-control-height-40)")}>
      <button type="button" aria-expanded={expanded} onClick={() => set_expanded(!expanded)} className="dc-surface-muted flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-left outline-none after:absolute after:inset-0">
        <TbChevronRight className={cn("size-3.5 shrink-0 transition-transform", expanded && "rotate-90")} aria-hidden />
        <span className="min-w-0 truncate font-mono text-2xs" title={file.file}>{file.file}</span>
      </button>
      {open_file || file_link ? <span className="relative z-1 flex shrink-0 items-center gap-0.5 opacity-0 dc-hover-reveal group-hover/file:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100">
        {open_file && <Button size="icon" onClick={() => open_file(file.file)} title={t("file_diff.open")} aria-label={t("file_diff.open_file", { name: file.file })}><TbExternalLink aria-hidden /></Button>}
        {file_link && <Menu>
          <Menu.Trigger asChild><Button size="icon" aria-label={t("file_diff.file_actions", { name: file.file })}>{feedback === "copied" ? <TbCheck aria-hidden /> : <TbDots aria-hidden />}</Button></Menu.Trigger>
          <Menu.Content align="end" side="top" sideOffset={4}><Menu.Item onClick={copy_link}><TbLink className="size-3.5" />{t("file_diff.copy_link")}</Menu.Item></Menu.Content>
        </Menu>}
      </span> : null}
      <span className={review ? "file-diff-review-stats" : undefined}><DiffStats additions={file.additions} deletions={file.deletions} /></span>
    </List.Action>
    {feedback && <span role="status" className={feedback === "failed" ? "px-3 text-xs text-destructive" : "sr-only"}>{t(feedback === "failed" ? "file_diff.copy_failed" : "message.copied")}</span>}
    {expanded && <div className={cn("file-diff-patch", !review && "max-h-80")}>
      {!file.patch && <div className="file-diff-meta">{t("file_diff.binary")}</div>}
      {parse_unified_diff(file.patch).map((row, index) => row.type === "omitted"
        ? <div key={index} className="file-diff-omitted">{t("file_diff.unmodified", { count: row.count })}</div>
        : row.type === "meta" ? <div key={index} className="file-diff-meta">{row.text}</div>
        : <div key={index} className={`file-diff-code-row is-${row.type}`}>
          <span className="file-diff-line-number"><span className="file-diff-line-sign">{row.type === "addition" ? "+" : row.type === "removal" ? "−" : ""}</span><span aria-hidden>{row.type === "addition" ? row.new_line : row.old_line}</span></span>
          <code>{row.text || " "}</code>
        </div>)}
    </div>}
  </div>;
}
