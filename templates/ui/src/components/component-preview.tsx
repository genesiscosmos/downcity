/**
 * UI 展示页右侧单组件预览。
 *
 * 组件只组合 `@downcity/ui` 的公开 API；示例状态均为本地状态，
 * 不依赖 Agent、City 或其他业务运行时。
 */

import ShellLayoutPreview from "./layout-previews/shell-layout.js";
import ShellPanelPreview from "./layout-previews/shell-panel.js";
import PanelResizeHandlePreview from "./layout-previews/panel-resize-handle.js";
import MainViewPreview from "./layout-previews/main-view.js";
import BaybarLayoutPreview from "./layout-previews/baybar-layout.js";
import SidebarLayoutPreview from "./layout-previews/sidebar-layout.js";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Anchor,
  Badge,
  Annotation,
  Blockquote,
  Button,
  ButtonGroup,
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  Checkbox,
  ChatComposer,
  ChatMessageList,
  CodeBlock,
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
  ContextMenu,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DefinitionDescription,
  DefinitionList,
  DefinitionTerm,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  Emphasis,
  FormField,
  FootnoteItem,
  FootnoteReference,
  Footnotes,
  H1,
  H2,
  H3,
  H4,
  Hr,
  ImagePreview,
  InfoRow,
  Input,
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
  Kbd,
  KbdGroup,
  Label,
  InlineCode,
  Lead,
  ListItem,
  MenuEmpty,
  MenuGroup,
  MenuLabel,
  MenuSeparator,
  MenuSurface,
  Muted,
  OrderedList,
  Paragraph,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
  Separator,
  SettingGroup,
  SettingItem,
  SettingSection,
  SettingsContainer,
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
  Skeleton,
  Slider,
  Spinner,
  Small,
  Strong,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  TaskListItem,
  Textarea,
  Toggle,
  ToggleGroup,
  ToggleGroupItem,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  ThemeContainer,
  UnorderedList,
  Workboard,
  type DowncityChatMessage,
  type DowncityChatStatus,
  type DowncityWorkboardBoardSnapshot,
} from "@downcity/ui";

import type { ComponentDemoProps, ShowcaseComponentId } from "../types/components.js";
import { create_chat_session_fixture_messages } from "../data/chat-session-fixture.js";
import { FoundationPreview } from "./foundation-preview.js";
import { AdvancedPreview } from "./advanced-preview.js";

const demo_board: DowncityWorkboardBoardSnapshot = {
  summary: {
    totalAgents: 1,
    liveAgents: 1,
    activeAgents: 1,
    quietAgents: 0,
  },
  collectedAt: "2026-07-30T08:30:00.000Z",
  agents: [
    {
      id: "ui-builder",
      name: "UI Builder",
      running: true,
      headline: "正在整理组件展示页",
      posture: "focused",
      momentum: "shipping",
      statusText: "构建中",
      collectedAt: "2026-07-30T08:30:00.000Z",
      currentCount: 1,
      recentCount: 1,
      signalCount: 2,
      snapshot: {
        name: "UI Builder",
        running: true,
        statusText: "构建中",
        collectedAt: "2026-07-30T08:30:00.000Z",
        headline: "正在整理组件展示页",
        posture: "focused",
        momentum: "shipping",
        visibilityNote: "公开展示组件组合进度",
        current: [
          {
            id: "ui-layout",
            kind: "progress",
            title: "Showcase layout",
            summary: "组合 Sidebar 与单组件预览。",
            status: "active",
            updatedAt: "2026-07-30T08:29:00.000Z",
            tags: ["react", "vite"],
          },
        ],
        recent: [
          {
            id: "ui-primitives",
            kind: "focus",
            title: "Reusable primitives",
            summary: "完成通用组件和文档同步。",
            status: "steady",
            updatedAt: "2026-07-30T08:20:00.000Z",
            tags: ["ui", "docs"],
          },
        ],
        signals: [
          { label: "Build", value: "ready", tone: "accent" },
          { label: "Boundary", value: "clean", tone: "neutral" },
        ],
      },
    },
  ],
};

/** Showcase 内联图标，避免模板直接依赖图标库。 */
function PlusIcon() { return <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true"><path d="M8 3v10M3 8h10" /></svg>; }
function ArrowRightIcon() { return <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true"><path d="M3 8h9M8.5 4.5 12 8l-3.5 3.5" /></svg>; }
function SearchIcon() { return <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true"><circle cx="7" cy="7" r="3.5" /><path d="m10 10 3 3" /></svg>; }

/** 为所有组件示例提供一致的演示画布。 */
function PreviewCanvas({
  children,
  compact = false,
  align = "center",
}: {
  /** 画布中展示的组件示例。 */
  children: ReactNode;
  /** 是否使用更紧凑的最小高度。 */
  compact?: boolean;
  /** 示例在画布纵向方向的布局方式。 */
  align?: "center" | "start";
}) {
  return (
    <div
      className={
        compact
          ? `flex min-h-64 ${align === "start" ? "items-start" : "items-center"} justify-center p-6`
          : `flex min-h-[420px] ${align === "start" ? "items-start" : "items-center"} justify-center p-6 sm:p-10`
      }
    >
      <div className="w-full max-w-2xl">{children}</div>
    </div>
  );
}

/** ImagePreview 的本地受控示例。 */
function ImagePreviewDemo() {
  const [is_open, set_is_open] = useState(false);
  const image_src = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='720' height='480' viewBox='0 0 720 480'%3E%3Crect width='720' height='480' fill='%23262626'/%3E%3Cpath d='M0 350 180 170l130 130 110-105 300 245v40H0Z' fill='%23606060'/%3E%3Ccircle cx='555' cy='120' r='45' fill='%23dedede'/%3E%3C/svg%3E";
  return <div className="flex flex-col items-center gap-3"><img className="h-24 w-36 rounded-lg object-cover" src={image_src} alt="Mountain landscape" /><Button onClick={() => set_is_open(true)}>Open image</Button><ImagePreview open={is_open} onOpenChange={set_is_open} src={image_src} alt="Mountain landscape" /></div>;
}

/** ChatPanel 的纯本地受控示例。 */
function ChatPreviewDemo() {
  const [messages, set_messages] = useState<DowncityChatMessage[]>(create_chat_session_fixture_messages);
  const [status, set_status] = useState<DowncityChatStatus>("ready");
  const reply_timer_ref = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (reply_timer_ref.current) clearTimeout(reply_timer_ref.current);
  }, []);

  const stop_generation = () => {
    if (reply_timer_ref.current) clearTimeout(reply_timer_ref.current);
    reply_timer_ref.current = null;
    set_status("ready");
  };

  return (
    <div className="h-[620px] overflow-hidden rounded-xl border border-border-subtle">
      <div className="dc-chat-panel">
        <header className="dc-chat-header"><button type="button" title="历史会话">◷</button><div className="dc-chat-header-title"><span>Agent SDK 对比</span></div><div className="dc-chat-header-drag" /><button type="button" title="新建会话">+</button></header>
        <div className="dc-chat-conversation" role="log"><ChatMessageList messages={messages} /></div>
        <ChatComposer
          status={status}
          model_options={[{ id: "default", label: "Default model" }]}
          model_id="default"
          on_submit={({ text }) => {
            const message_id = `message-${Date.now()}`;
            set_messages((current_messages) => [...current_messages, { id: message_id, role: "user", parts: [{ id: `${message_id}-text`, type: "text", text, state: "done" }] }]);
            set_status("streaming");
            reply_timer_ref.current = setTimeout(() => {
              set_messages((current_messages) => [...current_messages, { id: `${message_id}-reply`, role: "assistant", parts: [{ id: `${message_id}-reasoning`, type: "reasoning", text: "正在根据 Session JSONL parts 组织回复。", state: "done" }, { id: `${message_id}-reply-text`, type: "text", text: `这是本地模拟回复：${text}`, state: "done" }] }]);
              set_status("ready");
              reply_timer_ref.current = null;
            }, 700);
          }}
          on_stop={stop_generation}
        />
      </div>
    </div>
  );
}

/** 以完整文章展示 Typography，并允许独立检查明暗主题。 */
function TypographyArticlePreview() {
  const [article_mode, set_article_mode] = useState<"light" | "dark">("light");

  return (
    <ThemeContainer mode={article_mode} variant="neutral" className="overflow-hidden rounded-xl border border-divider">
      <header className="flex items-center justify-between gap-4 px-5 py-3">
        <Muted>Typography article</Muted>
        <ToggleGroup value={[article_mode]} onValueChange={(value) => {
          const next_mode = value[0];
          if (next_mode === "light" || next_mode === "dark") set_article_mode(next_mode);
        }}>
          <ToggleGroupItem value="light">Light</ToggleGroupItem>
          <ToggleGroupItem value="dark">Dark</ToggleGroupItem>
        </ToggleGroup>
      </header>

      <article className="mx-auto flex max-w-2xl flex-col gap-6 px-6 py-10 sm:px-10 sm:py-12">
        <div className="flex flex-col gap-3">
          <Muted>Design systems · 8 min read</Muted>
          <H1>Coherence is a product feature</H1>
          <Lead>A coherent interface does not ask every component to make its own visual decisions. It gives the whole component tree one shared environment.</Lead>
        </div>

        <Paragraph>When controls define colors, borders, and interaction states independently, a product slowly becomes a collection of unrelated screens.<FootnoteReference id="reference-1" href="#footnote-1" label="1" /> The individual pieces may look acceptable, but the system no longer communicates a recognizable point of view.</Paragraph>

        <Blockquote>Consistency is not repetition. It is the confidence that the same decision will produce the same visual result wherever it appears.</Blockquote>

        <section className="flex flex-col gap-3">
          <H2>Start with one source of truth</H2>
          <Paragraph>A theme boundary should own the environment for the complete component tree. In Downcity UI, <InlineCode>ThemeContainer</InlineCode> provides semantic surfaces, foregrounds, borders, selection colors, and floating layers without requiring theme props on individual components.</Paragraph>
          <Annotation title="Note">A theme is an environment contract, not a collection of component-specific class names.</Annotation>
          <CodeBlock
            language="tsx"
            label="app-shell.tsx"
            code={'import { Button, ThemeContainer } from "@downcity/ui";\n\nexport function AppShell() {\n  return (\n    <ThemeContainer variant="neutral" mode="dark">\n      <Button>Open project</Button>\n    </ThemeContainer>\n  );\n}'}
          />
          <Annotation title="Implementation note" tone="info">Portal content is mounted inside the same theme boundary, so a menu or dialog receives exactly the environment seen by its trigger.</Annotation>
        </section>

        <section className="flex flex-col gap-3">
          <H2>Design relationships, not isolated values</H2>
          <Paragraph>A useful system describes how elements relate to one another. A control surface is quieter than a primary action. A divider is visible enough to explain structure without becoming the structure itself.</Paragraph>
          <H3>Three practical checks</H3>
          <OrderedList className="flex flex-col gap-2">
            <ListItem><Strong>Hierarchy:</Strong> can a reader identify the primary action without reading every label?</ListItem>
            <ListItem><Strong>Continuity:</Strong> does the same component remain recognizable across light and dark environments?</ListItem>
            <ListItem><Strong>Restraint:</Strong> can a border, shadow, or color be removed without losing meaning?</ListItem>
          </OrderedList>
        </section>

        <Annotation title="A common failure" tone="warning">Wrapping every preview in several decorative surfaces makes it difficult to judge the component itself. One clear boundary is usually enough.</Annotation>

        <section className="flex flex-col gap-3">
          <H2>Let content prove the system</H2>
          <Paragraph>A typography layer should be tested as an article, not as a list of font specimens. Headings need paragraphs beneath them; annotations need a reason to interrupt the flow; links should appear inside real sentences.</Paragraph>
          <UnorderedList className="flex flex-col gap-2">
            <ListItem>Use <Anchor href="#typography">semantic components</Anchor> instead of page-specific text classes.</ListItem>
            <ListItem>Keep <Emphasis>emphasis</Emphasis> distinct from <Strong>importance</Strong>.
              <UnorderedList className="mt-1"><ListItem>Emphasis changes voice.</ListItem><ListItem>Strong marks importance.</ListItem></UnorderedList>
            </ListItem>
            <ListItem>Reserve <InlineCode>CodeBlock</InlineCode> for fenced code and use InlineCode within prose.</ListItem>
          </UnorderedList>
        </section>

        <section className="flex flex-col gap-3">
          <H3>Operational checklist</H3>
          <UnorderedList className="flex list-none flex-col gap-2 pl-0">
            <TaskListItem checked>Define one theme boundary</TaskListItem>
            <TaskListItem checked>Move floating layers into that boundary</TaskListItem>
            <TaskListItem>Review the complete article in both modes</TaskListItem>
          </UnorderedList>
          <DefinitionList>
            <DefinitionTerm>Surface</DefinitionTerm><DefinitionDescription>The visual plane occupied by a component.</DefinitionDescription>
            <DefinitionTerm>State</DefinitionTerm><DefinitionDescription>The visible result of hover, focus, selection, or disabled behavior.</DefinitionDescription>
            <DefinitionTerm>Boundary</DefinitionTerm><DefinitionDescription>The owner of theme variables and Portal inheritance.</DefinitionDescription>
          </DefinitionList>
        </section>

        <Annotation title="Do not bypass the contract" tone="danger">A component with fixed light or dark colors cannot adapt safely when it is moved into another environment.</Annotation>

        <Hr />

        <footer className="flex flex-col gap-2">
          <H4>The quiet test</H4>
          <Paragraph>If the article remains calm, readable, and structurally clear in both modes, the typography system is doing its job.</Paragraph>
          <Small>Written as a live specimen for the Downcity UI theme system.</Small>
        </footer>

        <Footnotes>
          <FootnoteItem id="footnote-1" back_href="#reference-1">A recognizable point of view emerges from repeated relationships between surfaces, borders, type, and interaction states.</FootnoteItem>
        </Footnotes>
      </article>
    </ThemeContainer>
  );
}

/** 根据当前标识渲染对应组件的交互示例。 */
function render_component_example(
  component_id: ShowcaseComponentId,
  editor_width: number,
  set_editor_width: (value: number) => void,
  selected_agent_id: string,
  set_selected_agent_id: (value: string) => void,
) {
  switch (component_id) {
    case "file-upload":
    case "data-table":
    case "resizable":
    case "hover-card":
      return <AdvancedPreview component_id={component_id} />;
    case "accordion":
    case "alert":
    case "alert-dialog":
    case "avatar":
    case "drawer":
    case "input-group":
    case "pagination":
    case "progress":
    case "radio-group":
    case "scroll-area":
    case "table":
      return <FoundationPreview component_id={component_id} />;
    case "button":
      return (
        <PreviewCanvas compact>
          <div className="flex flex-wrap justify-center gap-2">
            <Button variant="primary"><PlusIcon />Create</Button>
            <Button variant="default"><SearchIcon />Inspect</Button>
            <Button variant="outline">Outline</Button>
            <Button variant="destructive">Remove</Button>
            <Button variant="destructive-solid">Delete permanently</Button>
            <Button variant="link">Details</Button>
            <Button variant="ghost" aria-label="Continue"><ArrowRightIcon /></Button>
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="outline" aria-label="Theme actions" />}>
                Actions
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                <DropdownMenuGroup>
                  <DropdownMenuLabel>Environment</DropdownMenuLabel>
                  <DropdownMenuItem>Open details</DropdownMenuItem>
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </PreviewCanvas>
      );
    case "button-group":
      return (
        <PreviewCanvas compact>
          <div className="flex flex-col items-center gap-4">
            <ButtonGroup>
              <Button variant="outline">Previous</Button>
              <Button variant="outline">Current</Button>
              <Button variant="outline">Next</Button>
            </ButtonGroup>
            <ButtonGroup>
              <Button variant="default"><SearchIcon />Inspect</Button>
              <Button variant="primary">Create<ArrowRightIcon /></Button>
            </ButtonGroup>
          </div>
        </PreviewCanvas>
      );
    case "badge":
      return (
        <PreviewCanvas compact>
          <div className="flex flex-wrap justify-center gap-3">
            <Badge>active</Badge>
            <Badge tone="neutral">queued</Badge>
            <Badge emphasis="outline">draft</Badge>
            <Badge tone="danger">issue</Badge>
          </div>
        </PreviewCanvas>
      );
    case "toggle":
      return (
        <PreviewCanvas compact>
          <div className="flex flex-col items-center gap-5">
            <div className="flex items-center gap-2">
              <Toggle defaultPressed><SearchIcon />Inspect</Toggle>
              <Toggle aria-label="Add item"><PlusIcon /></Toggle>
            </div>
            <ToggleGroup defaultValue={["grid"]}>
              <ToggleGroupItem value="list">List</ToggleGroupItem>
              <ToggleGroupItem value="grid">Grid</ToggleGroupItem>
              <ToggleGroupItem value="map">Map</ToggleGroupItem>
            </ToggleGroup>
          </div>
        </PreviewCanvas>
      );
    case "spinner":
      return (
        <PreviewCanvas compact>
          <div className="flex items-center justify-center gap-6 text-muted-foreground">
            <Spinner size="sm" /><Spinner /><Spinner size="lg" />
            <Button disabled><Spinner /> Saving</Button>
          </div>
        </PreviewCanvas>
      );
    case "kbd":
      return (
        <PreviewCanvas compact>
          <div className="flex justify-center">
            <KbdGroup><Kbd>⌘</Kbd><Kbd>Shift</Kbd><Kbd>P</Kbd></KbdGroup>
          </div>
        </PreviewCanvas>
      );
    case "input":
      return (
        <PreviewCanvas compact>
          <div className="mx-auto flex max-w-sm flex-col gap-2">
            <Label htmlFor="project_name">Project name</Label>
            <Input id="project_name" defaultValue="downcity-ui" />
          </div>
        </PreviewCanvas>
      );
    case "form-field":
      return <PreviewCanvas compact><div className="mx-auto max-w-sm"><FormField label="Project name" description="Used in navigation and shared links." required><Input defaultValue="downcity-ui" /></FormField></div></PreviewCanvas>;
    case "textarea":
      return (
        <PreviewCanvas compact>
          <div className="mx-auto flex max-w-md flex-col gap-2">
            <Label htmlFor="project_brief">Brief</Label>
            <Textarea id="project_brief" rows={5} defaultValue="Compose an interface from reusable Downcity UI primitives." />
          </div>
        </PreviewCanvas>
      );
    case "checkbox":
      return (
        <PreviewCanvas compact>
          <Label className="mx-auto w-fit cursor-pointer"><Checkbox defaultChecked /> Enable live preview</Label>
        </PreviewCanvas>
      );
    case "code-block":
      return (
        <PreviewCanvas compact align="start">
          <CodeBlock
            language="tsx"
            code={'import { Button } from "@downcity/ui";\n\nexport function Example() {\n  return <Button>Open project</Button>;\n}'}
          />
        </PreviewCanvas>
      );
    case "select":
      return (
        <PreviewCanvas compact>
          <Select defaultValue="balanced">
            <SelectTrigger className="mx-auto w-64"><SelectValue placeholder="Select style" /></SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectLabel>Response style</SelectLabel>
                <SelectItem value="concise">Concise</SelectItem>
                <SelectItem value="balanced" description="Clear answers with useful context.">Balanced</SelectItem>
                <SelectItem value="detailed">Detailed</SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
        </PreviewCanvas>
      );
    case "slider":
      return (
        <PreviewCanvas compact>
          <div className="mx-auto flex max-w-md flex-col gap-4">
            <div className="flex justify-between text-sm"><span>Editor width</span><span>{editor_width}%</span></div>
            <Slider value={editor_width} min={48} max={100} onValueChange={(value) => typeof value === "number" && set_editor_width(value)} />
          </div>
        </PreviewCanvas>
      );
    case "switch":
      return (
        <PreviewCanvas compact>
          <div className="flex items-center justify-center gap-3"><Switch defaultChecked aria-label="Enable preview" /><span className="text-sm">Live preview</span></div>
        </PreviewCanvas>
      );
    case "card":
      return (
        <PreviewCanvas>
          <Card className="mx-auto max-w-md">
            <CardHeader><CardTitle>Project status</CardTitle><CardDescription>Everything required for the release is ready.</CardDescription><CardAction><Badge>Ready</Badge></CardAction></CardHeader>
            <CardContent className="text-sm text-muted-foreground">Components, documentation, and host examples are synchronized.</CardContent>
            <CardFooter><Button size="sm">Open project</Button></CardFooter>
          </Card>
        </PreviewCanvas>
      );
    case "typography":
      return <TypographyArticlePreview />;
    case "tabs":
      return (
        <PreviewCanvas compact>
          <Tabs defaultValue="overview" className="mx-auto max-w-lg">
            <TabsList><TabsTrigger value="overview">Overview</TabsTrigger><TabsTrigger value="activity">Activity</TabsTrigger><TabsTrigger value="settings">Settings</TabsTrigger></TabsList>
            <TabsContent value="overview" className="pt-5 text-sm leading-6 text-muted-foreground">UI primitives remain independent from the host runtime.</TabsContent>
            <TabsContent value="activity" className="pt-5 text-sm leading-6 text-muted-foreground">The latest component build completed successfully.</TabsContent>
            <TabsContent value="settings" className="pt-5 text-sm leading-6 text-muted-foreground">Host applications own state and behavior.</TabsContent>
          </Tabs>
        </PreviewCanvas>
      );
    case "item":
      return (
        <PreviewCanvas compact>
          <ItemGroup className="mx-auto max-w-lg">
            <Item variant="outline" render={<button type="button" />}>
              <ItemMedia variant="icon">UI</ItemMedia><ItemContent><ItemTitle>Component inventory</ItemTitle><ItemDescription>Inspect reusable primitives and composed patterns.</ItemDescription></ItemContent><ItemActions><Kbd>Enter</Kbd></ItemActions>
            </Item>
            <Item variant="muted" size="sm"><ItemMedia><Spinner size="sm" /></ItemMedia><ItemContent><ItemTitle>Refreshing metadata</ItemTitle></ItemContent></Item>
          </ItemGroup>
        </PreviewCanvas>
      );
    case "empty":
      return (
        <PreviewCanvas>
          <Empty className="mx-auto max-w-lg"><EmptyMedia>+</EmptyMedia><EmptyHeader><EmptyTitle>No saved views</EmptyTitle><EmptyDescription>Create a view to keep frequently used component filters close at hand.</EmptyDescription></EmptyHeader><EmptyContent><Button size="sm">Create view</Button></EmptyContent></Empty>
        </PreviewCanvas>
      );
    case "skeleton":
      return (
        <PreviewCanvas compact>
          <div className="mx-auto flex max-w-md flex-col gap-4"><div className="flex items-center gap-4"><Skeleton className="size-12 rounded-2xl" /><div className="flex flex-1 flex-col gap-2"><Skeleton className="h-4 w-2/5" /><Skeleton className="h-3 w-4/5" /></div></div><Skeleton className="h-28 w-full rounded-2xl" /></div>
        </PreviewCanvas>
      );
    case "separator":
      return (
        <PreviewCanvas compact>
          <div className="mx-auto max-w-md"><p className="text-sm font-medium">Overview</p><Separator className="my-4" /><p className="text-sm text-muted-foreground">Separator keeps adjacent regions visually distinct.</p></div>
        </PreviewCanvas>
      );
    case "settings":
      return (
        <PreviewCanvas>
          <SettingsContainer class_name="mx-auto max-w-xl"><SettingSection title="Editor" description="State remains owned by the host."><SettingGroup><SettingItem label="Live preview" description="Update the preview while editing."><Switch defaultChecked aria-label="Enable live preview" /></SettingItem><InfoRow label="UI package">@downcity/ui</InfoRow></SettingGroup></SettingSection></SettingsContainer>
        </PreviewCanvas>
      );
    case "shell-layout":
      return <PreviewCanvas><ShellLayoutPreview /></PreviewCanvas>;
    case "shell-panel":
      return <PreviewCanvas><ShellPanelPreview /></PreviewCanvas>;
    case "panel-resize-handle":
      return <PreviewCanvas><PanelResizeHandlePreview /></PreviewCanvas>;
    case "main-view":
      return <PreviewCanvas><MainViewPreview /></PreviewCanvas>;
    case "baybar-layout":
      return <PreviewCanvas><BaybarLayoutPreview /></PreviewCanvas>;
    case "sidebar-layout":
      return <PreviewCanvas><SidebarLayoutPreview /></PreviewCanvas>;
    case "dropdown-menu":
      return (
        <PreviewCanvas compact>
          <div className="flex justify-center"><DropdownMenu><DropdownMenuTrigger render={<Button variant="outline" />}>Open menu</DropdownMenuTrigger><DropdownMenuContent><DropdownMenuGroup><DropdownMenuLabel>Project</DropdownMenuLabel><DropdownMenuItem>Open preview<DropdownMenuShortcut>⌘O</DropdownMenuShortcut></DropdownMenuItem><DropdownMenuItem>Duplicate</DropdownMenuItem></DropdownMenuGroup><DropdownMenuSeparator /><DropdownMenuGroup><DropdownMenuItem variant="destructive">Delete</DropdownMenuItem></DropdownMenuGroup></DropdownMenuContent></DropdownMenu></div>
        </PreviewCanvas>
      );
    case "context-menu":
      return (
        <PreviewCanvas compact>
          <ContextMenu><ContextMenuTrigger render={<div tabIndex={0} className="mx-auto flex min-h-36 max-w-sm cursor-context-menu items-center justify-center rounded-xl border border-dashed border-border-subtle text-sm text-muted-foreground outline-none focus-visible:ring-[3px] focus-visible:ring-ring/30" />}>Right click this area</ContextMenuTrigger><ContextMenuContent><ContextMenuGroup><ContextMenuItem>Open component<ContextMenuShortcut>↵</ContextMenuShortcut></ContextMenuItem><ContextMenuItem>Copy import</ContextMenuItem></ContextMenuGroup><ContextMenuSeparator /><ContextMenuGroup><ContextMenuItem variant="destructive">Remove</ContextMenuItem></ContextMenuGroup></ContextMenuContent></ContextMenu>
        </PreviewCanvas>
      );
    case "popover":
      return (
        <PreviewCanvas compact>
          <div className="flex justify-center"><Popover><PopoverTrigger render={<Button variant="outline" />}>Open popover</PopoverTrigger><PopoverContent className="w-72 [--section_padding:calc(var(--ui-spacing)*4)]"><section className="dc-container-section"><p className="font-medium">Lightweight context</p><p className="mt-1 text-sm leading-6 text-muted-foreground">Suitable for filters, explanations, and small settings.</p></section></PopoverContent></Popover></div>
        </PreviewCanvas>
      );
    case "dialog":
      return (
        <PreviewCanvas compact>
          <div className="flex justify-center"><Dialog><DialogTrigger render={<Button variant="outline" />}>Open dialog</DialogTrigger><DialogContent><DialogHeader><DialogTitle>Publish showcase?</DialogTitle><DialogDescription>This action makes the latest component examples available.</DialogDescription></DialogHeader><DialogFooter><DialogClose render={<Button variant="ghost" />}>Cancel</DialogClose><DialogClose render={<Button />}>Publish</DialogClose></DialogFooter></DialogContent></Dialog></div>
        </PreviewCanvas>
      );
    case "sheet":
      return (
        <PreviewCanvas compact>
          <div className="flex justify-center"><Sheet><SheetTrigger render={<Button variant="outline" />}>Open sheet</SheetTrigger><SheetContent side="right"><SheetHeader><SheetTitle>Showcase settings</SheetTitle><SheetDescription>Sheets support longer configuration workflows.</SheetDescription></SheetHeader><div className="px-4"><Label htmlFor="theme_name">Theme name</Label><Input id="theme_name" className="mt-2" defaultValue="Downcity Light" /></div><SheetFooter><SheetClose render={<Button />}>Save</SheetClose></SheetFooter></SheetContent></Sheet></div>
        </PreviewCanvas>
      );
    case "tooltip":
      return (
        <PreviewCanvas compact>
          <div className="flex justify-center"><Tooltip><TooltipTrigger render={<Button variant="outline" />}>Hover me</TooltipTrigger><TooltipContent>Short contextual hint</TooltipContent></Tooltip></div>
        </PreviewCanvas>
      );
    case "command":
      return (
        <PreviewCanvas>
          <Command className="mx-auto max-w-xl border border-border-subtle"><CommandInput placeholder="Search components..." /><CommandList><CommandEmpty>No components found.</CommandEmpty><CommandGroup heading="Components"><CommandItem value="command">Command<CommandShortcut>⌘K</CommandShortcut></CommandItem><CommandItem value="context-menu">Context menu</CommandItem><CommandItem value="empty">Empty state</CommandItem></CommandGroup></CommandList></Command>
        </PreviewCanvas>
      );
    case "toaster":
      return (
        <PreviewCanvas compact>
          <Card className="mx-auto max-w-md"><CardHeader><CardTitle>Application feedback</CardTitle><CardDescription>The Toaster is mounted once at the showcase root and inherits the shared theme tokens.</CardDescription></CardHeader><CardContent><Badge emphasis="outline">Mounted globally</Badge></CardContent></Card>
        </PreviewCanvas>
      );
    case "menu":
      return <PreviewCanvas compact><MenuSurface className="mx-auto w-56"><MenuGroup><MenuLabel>Project</MenuLabel><button type="button" className="w-full rounded-lg px-2 py-1.5 text-left text-xs hover:bg-interaction-hover">Open preview</button><button type="button" className="w-full rounded-lg px-2 py-1.5 text-left text-xs hover:bg-interaction-hover">Duplicate</button></MenuGroup><MenuSeparator /><MenuEmpty>More actions appear here.</MenuEmpty></MenuSurface></PreviewCanvas>;
    case "image-preview":
      return <PreviewCanvas compact><ImagePreviewDemo /></PreviewCanvas>;
    case "chat":
      return <ChatPreviewDemo />;
    case "workboard":
      return (
        <div className="overflow-hidden rounded-2xl border border-border-subtle"><Workboard board={demo_board} selectedAgentId={selected_agent_id} onSelectAgent={set_selected_agent_id} onRefresh={() => undefined} /></div>
      );
  }
}

/** 供可信 MDX 文档嵌入的交互组件预览。 */
export function ComponentDemo({ component_id }: ComponentDemoProps) {
  const [editor_width, set_editor_width] = useState(72);
  const [selected_agent_id, set_selected_agent_id] = useState("ui-builder");

  if (component_id === "typography" || component_id === "chat") {
    return (
      <div className="not-prose">
        {render_component_example(
          component_id,
          editor_width,
          set_editor_width,
          selected_agent_id,
          set_selected_agent_id,
        )}
      </div>
    );
  }

  return (
    <div className="not-prose grid gap-3 xl:grid-cols-2">
      {([
        { label: "Neutral light", variant: "neutral", mode: "light" },
        { label: "Neutral dark", variant: "neutral", mode: "dark" },
        { label: "Blue light", variant: "blue", mode: "light" },
        { label: "Blue dark", variant: "blue", mode: "dark" },
      ] as const).map((theme) => (
        <ThemeContainer
          key={theme.label}
          variant={theme.variant}
          mode={theme.mode}
          className="overflow-hidden rounded-xl border border-divider"
        >
          <div className="border-b border-divider px-4 py-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
            {theme.label}
          </div>
          {render_component_example(
            component_id,
            editor_width,
            set_editor_width,
            selected_agent_id,
            set_selected_agent_id,
          )}
        </ThemeContainer>
      ))}
    </div>
  );
}
