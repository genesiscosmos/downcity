/** Block 页面共用的紧凑组合。只依赖 SDK 的视觉组件和 React，路由、动作和数据由宿主传入。 */
import { createContext, useContext, useId, type ComponentProps, type ReactElement, type ReactNode } from "react";
import { List } from "./list";
import { TbExternalLink } from "react-icons/tb";
import { Alert } from "./alert";
import { CodeBlock as Code } from "./code-block";
import { Selector, SelectorItem } from "./selector";
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip";
import { Spinner } from "./spinner";
import { cn } from "../lib/utils";

/** 在同一个行尾位置展示静态状态和图标按钮。按钮始终可通过键盘访问。 */
function StatusAction({ status, children }: {
  /** 非交互时显示简短文字，或用带语义名称的 StatusDot 表达状态。 */ status: string | ComponentProps<typeof StatusDot>;
  /** 可聚焦的图标按钮。应提供含操作和当前状态的可访问名称。 */ children: ReactElement;
}) {
  const dot = typeof status !== "string";
  return <span className="dc-block-status-action">
    <span className="dc-surface-muted inline-flex items-center text-2xs" aria-hidden="true">
      {dot ? <StatusDot {...status} /> : status}
    </span>
    {dot ? <Tooltip>
      <TooltipTrigger render={children} />
      <TooltipContent>{status.label}</TooltipContent>
    </Tooltip> : children}
  </span>;
}

/** 仅包含展示内容的组合。 */
interface Content {
  /** 由业务页面提供的可见内容。 */ children: ReactNode;
}

/** Block 的导航选择独立于外部路由页面，不生成空 tabpanel。 */
function Tabs({ value, label, items, on_value_change, variant = "line" }: {
  /** 当前路由对应的值。 */ value: string;
  /** 整组的可访问名称。 */ label: string;
  /** 按显示顺序排列的路由选项。 */ items: readonly {
    /** 稳定、唯一的路由值。 */ value: string;
    /** 可见名称，不应包含交互节点。 */ label: ReactNode;
    /** 可选计数，零也会显示。 */ count?: number;
  }[];
  /** 选择新项目时通知宿主更新路由。 */ on_value_change(value: string): void;
  /** 线形与胶囊导航都将溢出项收进末尾菜单。 */ variant?: "line" | "segmented";
}) {
  return <Selector value={value} aria_label={label} on_value_change={on_value_change}
    variant={variant === "line" ? "line" : "default"} class_name="dc-block-navigation">
    {items.map(item => <SelectorItem key={item.value} value={item.value}>
      <span className="inline-flex min-w-0 items-center gap-1.5">
        <span className="truncate">{item.label}</span>
        {typeof item.count === "number" && <span className="shrink-0 text-3xs tabular-nums text-muted-foreground">{item.count}</span>}
      </span>
    </SelectorItem>)}
  </Selector>;
}

/** 可滚动的资源集合；筛选和底部操作不随内容滚动。 */
function BlockList({ children, actions, toolbar, footer }: Content & {
  /** 靠右排列的列表操作。 */ actions?: ReactNode;
  /** 与操作并排的搜索或导航控件。 */ toolbar?: ReactNode;
  /** 固定于滚动区域之后的内容。 */ footer?: ReactNode;
}) {
  return <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
    {actions || toolbar ? <div className="flex shrink-0 flex-wrap items-center gap-2">
      {toolbar && <div className="min-w-0 flex-1">{toolbar}</div>}
      {actions && <div className="ml-auto flex shrink-0 items-center gap-1">{actions}</div>}
    </div> : null}
    <List className="min-h-0 flex-1 gap-3 overflow-y-auto">{children}</List>
    {footer && <div className="shrink-0">{footer}</div>}
  </div>;
}

/** 通过分组传递行密度，允许列表项由业务子组件动态生成。 */
const list_density = createContext<"compact" | "default">("compact");

/** 列表面板不参与纵向压缩，长列表由外层滚动。 */
function ListSection({ label, children, spacing = "compact", "data-surface": surface }: Content & {
  /** 仅在显式选择时切换集合内部的配色。 */ "data-surface"?: string | null;
  /** 分组标题，省略时不留标题空位。 */ label?: ReactNode;
  /** 紧凑行距或资源行的舒适行距。 */ spacing?: "compact" | "comfortable";
}) {
  return <list_density.Provider value={spacing === "comfortable" ? "default" : "compact"}>
    <List.Panel data-surface={surface} label={label} class_name="shrink-0">{children}</List.Panel>
  </list_density.Provider>;
}

/** 只读状态属于主按钮；快捷操作和菜单与主按钮并列，互不触发。 */
function BlockListItem({ label, description, leading, trailing, actions, menu, active, disabled, on_select }: {
  /** 主操作的名称，文本过长时单行截断。 */ label: ReactNode;
  /** 名称下方的可选说明。 */ description?: ReactNode;
  /** 资源图标或其他行首内容。 */ leading?: ReactNode;
  /** 随主操作一起点击的只读状态或计数。 */ trailing?: ReactNode;
  /** 独立响应点击和键盘操作的快捷按钮。 */ actions?: ReactNode;
  /** 行尾菜单入口。 */ menu?: ReactNode;
  /** 当前路由是否选中本项。 */ active?: boolean;
  /** 禁用行和所有附加操作。 */ disabled?: boolean;
  /** 用户打开列表项时调用。 */ on_select(): void;
}) {
  const size = useContext(list_density);
  const title = typeof label === "string" ? label : undefined;
  const name = <span className="block truncate">{label}</span>;
  const detail = description != null ? <span className="block truncate">{description}</span> : null;
  const has_controls = actions != null || menu != null;
  if (trailing == null && !has_controls) {
    return <List.Item size={size} leading={leading} label={name} description={detail} title={title}
      selected={active} disabled={disabled} on_click={on_select} trailing_layout="content" />;
  }
  return <List.Action size={size} selected={active} disabled={disabled} class_name={has_controls ? "gap-2 pr-2" : undefined}>
    <button type="button" disabled={disabled} aria-pressed={active} title={title} onClick={on_select}
      className={cn("flex min-w-0 flex-1 self-stretch items-center gap-3 py-2.5 pl-3.5 text-left outline-none",
        !has_controls && "pr-3.5", size === "compact" && "min-h-(--ui-control-height-48)")}>
      {leading != null && <span className="dc-surface-muted shrink-0 [&>svg]:size-4">{leading}</span>}
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="dc-surface-foreground text-base">{name}</span>
        {detail && <span className="dc-surface-muted text-xs leading-5">{detail}</span>}
      </span>
      {trailing != null && <span className="flex max-w-[55%] shrink-0 items-center">{trailing}</span>}
    </button>
    {actions}{menu}
  </List.Action>;
}

/** 垂直内容组；嵌套组保留更紧凑的间距。 */
function Stack({ children }: Content) {
  return <div data-block-stack className="flex min-w-0 flex-col gap-5 [&_[data-block-stack]]:gap-3">{children}</div>;
}

/** 水平工具组；fill 使第一项占满可用空间。 */
function Inline({ children, fill }: Content & { /** 第一项可伸缩，其余项保持自然宽度。 */ fill?: boolean }) {
  return <div className={cn("flex flex-wrap items-center gap-2", fill && "[&>*:first-child]:min-w-0 [&>*:first-child]:flex-1")}>{children}</div>;
}

/** 固定操作、可截断标题的工具栏。 */
function Toolbar({ title, description, leading, actions }: {
  /** 主标题，可省略。 */ title?: ReactNode;
  /** 标题下的单行说明。 */ description?: ReactNode;
  /** 左侧独立控件。 */ leading?: ReactNode;
  /** 右侧操作组。 */ actions?: ReactNode;
}) {
  return <Inline>
    {leading && <div className="flex shrink-0 items-center">{leading}</div>}
    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
      {title && <div className="truncate text-base text-foreground">{title}</div>}
      {description && <div className="truncate text-2xs dc-surface-muted">{description}</div>}
    </div>
    {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
  </Inline>;
}

/** 表单组的标签、说明和校验状态；允许内部组合多个控件。 */
function Field({ label, description, error, children }: Content & {
  /** 字段组的可访问名称。 */ label: ReactNode;
  /** 可选填写说明。 */ description?: ReactNode;
  /** 校验错误，显示时向辅助技术报告。 */ error?: ReactNode;
}) {
  const id = useId();
  return <div role="group" aria-labelledby={id} aria-describedby={description ? `${id}-description` : undefined} className="flex min-w-0 flex-col gap-1.5">
    <span id={id} className="text-xs dc-surface-foreground">{label}</span>
    {description && <span id={`${id}-description`} className="text-2xs leading-4 dc-surface-muted">{description}</span>}
    {children}
    {error && <span role="alert" className="text-2xs leading-4 text-destructive">{error}</span>}
  </div>;
}

/** 纯文本输出不启用高亮，长行允许换行。 */
function CodeBlock({ children }: { /** 未经 HTML 解析的原始输出。 */ children: string }) {
  return <Code show_header={false} variant="plain">{children}</Code>;
}

/** 进度说明是可访问的状态，旋转图标遵循减少动效设置。 */
function LoadingState({ label }: { /** 正在加载的内容或操作。 */ label: ReactNode }) {
  return <div role="status" className="flex min-h-40 items-center justify-center gap-2 text-xs dc-surface-muted"><Spinner />{label}</div>;
}

/** 常规说明不主动打断阅读，危险提示使用 alert。 */
function Callout({ children, tone = "default" }: Content & { /** 根据反馈语义使用主题配色。 */ tone?: "default" | "warning" | "danger" }) {
  return <Alert role={tone === "danger" ? "alert" : "note"} tone={tone === "default" ? "neutral" : tone}
    className={cn("block rounded-item px-3 py-2 text-xs leading-5", tone === "default" && "bg-surface-subtle dc-surface-muted",
      tone === "warning" && "bg-warning-surface text-warning-foreground", tone === "danger" && "bg-destructive-surface text-destructive-surface-foreground")}>{children}</Alert>;
}

/** 文字状态和状态点共用语义，不共用前景和填充颜色。 */
const tones = {
  muted: ["dc-surface-muted", "bg-(--status-dot-muted)"],
  success: ["text-success", "bg-(--status-dot-success)"],
  warning: ["text-warning", "bg-(--status-dot-warning)"],
  danger: ["text-destructive", "bg-(--status-dot-danger)"],
} as const;
function Status({ children, tone = "muted" }: Content & { /** 文字状态含义。 */ tone?: keyof typeof tones }) {
  return <span className={cn("text-2xs", tones[tone][0])}>{children}</span>;
}
function StatusDot({ label, tone }: {
  /** 同时用于辅助技术名称和悬停提示。 */ label: string;
  /** 状态点的填充语义。 */ tone: keyof typeof tones;
}) {
  return <span role="img" aria-label={label} title={label} className={cn("inline-block size-1.5 shrink-0 rounded-full", tones[tone][1])} />;
}

/** 只表达导航动作，目标和外部打开由宿主判断。 */
function Link({ children, on_click, external, disabled }: Content & {
  /** 业务导航回调。 */ on_click(): void;
  /** 标记动作会离开当前界面。 */ external?: boolean;
  /** 禁止执行导航。 */ disabled?: boolean;
}) {
  return <button type="button" disabled={disabled} onClick={on_click}
    className="inline-flex min-w-0 items-center gap-1 rounded-control text-2xs text-primary transition-colors hover:underline focus-visible:bg-interaction-hover disabled:cursor-not-allowed disabled:opacity-50">
    <span className="truncate">{children}</span>{external && <TbExternalLink aria-hidden className="size-3 shrink-0" />}
  </button>;
}

/** 可直接注入 Block 渲染器，所有组件身份在模块加载后保持稳定。 */
export const BlockControls = { StatusAction, Tabs, List: BlockList, ListSection, ListItem: BlockListItem, Stack, Inline, Toolbar, Field, CodeBlock, LoadingState, Callout, Status, StatusDot, Link };
