/** Power 页面共用的紧凑组合。只依赖 SDK 的视觉组件和 React，路由、动作和数据由宿主传入。 */
import { useId, type ReactNode } from "react";
import { TbExternalLink } from "react-icons/tb";
import { Alert } from "./alert";
import { CodeBlock as Code } from "./code-block";
import { Selector, SelectorItem } from "./selector";
import { Spinner } from "./spinner";
import { cn } from "../lib/utils";

/** 仅包含展示内容的组合。 */
interface Content {
  /** 由业务页面提供的可见内容。 */ children: ReactNode;
}

/** Power 的导航选择独立于外部路由页面，不生成空 tabpanel。 */
function Tabs({ value, label, items, on_value_change, variant = "line" }: {
  /** 当前路由对应的值。 */ value: string;
  /** 整组的可访问名称。 */ label: string;
  /** 按显示顺序排列的路由选项。 */ items: readonly {
    /** 稳定、唯一的路由值。 */ value: string;
    /** 可见名称，不应包含交互节点。 */ label: ReactNode;
    /** 可选计数，零也会显示。 */ count?: number;
  }[];
  /** 选择新项目时通知宿主更新路由。 */ on_value_change(value: string): void;
  /** 线形导航横向滚动；分段导航使用默认胶囊。 */ variant?: "line" | "segmented";
}) {
  return <Selector value={value} aria_label={label} on_value_change={on_value_change}
    variant={variant === "line" ? "line" : "default"} class_name="dc-power-navigation">
    {items.map(item => <SelectorItem key={item.value} value={item.value}>
      <span className="inline-flex items-center gap-1.5">{item.label}
        {typeof item.count === "number" && <span className="text-3xs tabular-nums text-muted-foreground">{item.count}</span>}
      </span>
    </SelectorItem>)}
  </Selector>;
}

/** 可滚动的资源集合；筛选和底部操作不随内容滚动。 */
function List({ children, actions, toolbar, footer }: Content & {
  /** 靠右排列的列表操作。 */ actions?: ReactNode;
  /** 与操作并排的搜索或导航控件。 */ toolbar?: ReactNode;
  /** 固定于滚动区域之后的内容。 */ footer?: ReactNode;
}) {
  return <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
    {actions || toolbar ? <div className="flex shrink-0 flex-wrap items-center gap-2">
      {toolbar && <div className="min-w-0 flex-1">{toolbar}</div>}
      {actions && <div className="ml-auto flex shrink-0 items-center gap-1">{actions}</div>}
    </div> : null}
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-1 overflow-y-auto">{children}</div>
    {footer && <div className="shrink-0">{footer}</div>}
  </div>;
}

/** 可选标题的资源分组，不干预具体导航行。 */
function ListSection({ label, children, spacing = "compact" }: Content & {
  /** 分组标题，省略时不留标题空位。 */ label?: ReactNode;
  /** 紧凑行距或资源行的舒适行距。 */ spacing?: "compact" | "comfortable";
}) {
  return <section className="mb-[var(--sidebar-section-gap,1rem)] min-w-0 last:mb-0">
    {label && <h3 className="px-2 pb-1 text-2xs text-muted-foreground">{label}</h3>}
    <div className={spacing === "comfortable" ? "space-y-1" : "space-y-0.5"}>{children}</div>
  </section>;
}

/** 整行一个按钮，名称、可选说明和行尾只读状态共用一次导航。 */
function ResourceItem({ label, description, icon, trailing, active, disabled, on_select }: {
  /** 资源名称，同时作为默认可访问名称。 */ label: ReactNode;
  /** 单行辅助说明。 */ description?: ReactNode;
  /** 由宿主根据资源类型选定的装饰图标。 */ icon: ReactNode;
  /** 无交互的行尾状态。 */ trailing?: ReactNode;
  /** 标识当前页面。 */ active?: boolean;
  /** 禁用导航并取消当前页标记。 */ disabled?: boolean;
  /** 打开该资源。 */ on_select(): void;
}) {
  return <button
    type="button"
    disabled={disabled}
    aria-current={active && !disabled ? "page" : undefined}
    title={typeof label === "string" ? label : undefined}
    onClick={on_select}
    className={cn(
      "group/resource flex min-h-11 w-full min-w-0 items-center gap-2.5 rounded-item px-3 py-2 text-left outline-none dc-selection-feedback disabled:pointer-events-none disabled:opacity-50",
      active ? "bg-interaction-selected text-foreground hover:bg-interaction-active focus-visible:bg-interaction-active" : "text-foreground hover:bg-interaction-hover hover:text-foreground focus-visible:bg-interaction-hover focus-visible:text-foreground",
    )}
  >
    <span aria-hidden="true" className={cn("flex size-4 shrink-0 dc-selection-feedback [&>svg]:size-4", active ? "text-muted-foreground" : "text-muted-foreground group-hover/resource:text-foreground")}>{icon}</span>
    <span className="min-w-0 flex-1">
      <span className={cn("block truncate text-xs leading-5", active ? "font-medium" : "font-normal")}>{label}</span>
      {description ? <span className="block truncate text-2xs leading-4 text-muted-foreground">{description}</span> : null}
    </span>
    {trailing != null ? <span className="flex shrink-0 items-center justify-center">{trailing}</span> : null}
  </button>;
}

/** 垂直内容组；嵌套组保留更紧凑的间距。 */
function Stack({ children }: Content) {
  return <div data-power-stack className="flex min-w-0 flex-col gap-5 [&_[data-power-stack]]:gap-3">{children}</div>;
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
      {description && <div className="truncate text-2xs text-muted-foreground">{description}</div>}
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
    <span id={id} className="text-xs text-foreground">{label}</span>
    {description && <span id={`${id}-description`} className="text-2xs leading-4 text-muted-foreground">{description}</span>}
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
  return <div role="status" className="flex min-h-40 items-center justify-center gap-2 text-xs text-muted-foreground"><Spinner />{label}</div>;
}

/** 常规说明不主动打断阅读，危险提示使用 alert。 */
function Callout({ children, tone = "default" }: Content & { /** 根据反馈语义使用主题配色。 */ tone?: "default" | "warning" | "danger" }) {
  return <Alert role={tone === "danger" ? "alert" : "note"} tone={tone === "default" ? "neutral" : tone}
    className={cn("block rounded-item px-3 py-2 text-xs leading-5", tone === "default" && "bg-surface-subtle text-muted-foreground",
      tone === "warning" && "bg-warning-surface text-warning-foreground", tone === "danger" && "bg-destructive-surface text-destructive-surface-foreground")}>{children}</Alert>;
}

/** 文字状态和状态点共用语义，不共用前景和填充颜色。 */
const tones = {
  muted: ["text-muted-foreground", "bg-muted-foreground"], success: ["text-success", "bg-success"],
  warning: ["text-warning", "bg-warning"], danger: ["text-destructive", "bg-destructive"],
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

/** 可直接注入 Power 渲染器，所有组件身份在模块加载后保持稳定。 */
export const PowerControls = { Tabs, List, ListSection, ResourceItem, Stack, Inline, Toolbar, Field, CodeBlock, LoadingState, Callout, Status, StatusDot, Link };
