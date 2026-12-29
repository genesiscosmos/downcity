/**
 * Downcity UI SDK 导出入口。
 *
 * 关键说明（中文）
 * - 默认导出可复用的基础 UI 原语。
 * - `styles.css` 作为独立样式入口，由宿主应用按需引入。
 */

export { Panel } from "./components/panel";
export type { PanelProps, PanelPartProps, PanelBodyProps, PanelDensity } from "./components/panel";
export { cn, font_size_scale } from "./lib/utils";
export type { FieldSize, FieldSizing, FieldInputProps, FieldTextareaProps, FieldGroupProps, FieldAddonProps } from "./types/field";
export { Activity } from "./components/activity";
export { ActivityItem } from "./components/activity-item";
export { ActivityHeader } from "./components/activity-header";
export { ActivityDetailPanel } from "./components/activity-detail-panel";
export type { ActivityProps, ActivityItemProps, ActivityHeaderProps, ActivityDetailPanelProps } from "./types/activity-components";
export { BlockControls } from "./components/block-controls";
export { ModelSelector } from "./components/model/ModelSelector";
export { ModelDetails } from "./components/model/ModelDetails";
export { ModelCatalog } from "./components/model/ModelCatalog";
export { ChatModelSelector, ModelOptions, ReasoningOptions, SelectorSubmenu } from "./components/model/ChatModelSelector";
export { LLMModelIcon } from "./components/model/LLMModelIcon";
export { ModelPricingChart } from "./components/model/ModelPricingChart";
export { format_token_count, format_usd_price, format_credit_amount, format_compact_number } from "./lib/model/model_format";
export { build_model_pricing } from "./lib/model/model_pricing";
export { format_model_reasoning, format_default_model_reasoning, get_default_model_reasoning } from "./lib/model/model_reasoning";
export { is_text_model } from "./lib/model/model_selection";
export { StatusPanel } from "./components/status-panel/StatusPanel";
export { StatusPanelHeader } from "./components/status-panel/StatusPanelHeader";
export { StatusPanelButton } from "./components/status-panel/status-panel-button";
export type { StatusPanelButtonProps } from "./types/status-panel-button";
export { MessageQueue } from "./components/status-panel/MessageQueue";
export { QueuedMessageResources } from "./components/status-panel/QueuedMessageResources";
export { PendingInteractionArea } from "./components/status-panel/PendingInteractionArea";
export { AgentInteraction, ApprovalInteractionCard, QuestionInteractionCard, QuestionField, resolve_agent_interaction_title } from "./components/status-panel/AgentInteraction";
export { ShellList } from "./components/status-panel/ShellList";
export { SubSessionList } from "./components/status-panel/SubSessionList";
export { SubSessionStatusIcon } from "./components/status-panel/SubSessionStatusIcon";
export { Selector, SelectorItem } from "./components/selector";
export type { ChatControlTranslate, ChatControlMessages } from "./types/chat-controls";
export type { ModelSummary, ModelDisplayPreferences, ModelCatalogProps, ModelDetailsProps, ModelConfiguration, ModelPricingPoint, LLMModelIconProps, ModelSelectorProps, ChatModelSelectorProps, ModelOptionsProps, ReasoningOptionsProps, SelectorSubmenuProps, ModelPricingChartProps } from "./types/model-controls";
export type { StatusComposerPage, StatusPanelShellItem, ShellListProps, StatusPanelProps, QueuedMessageResourcesProps, StatusPanelHeaderProps, MessageQueueProps, QueuedChatMessage, PendingInteractionItem, PendingInteractionAreaProps, SubSessionItem, SubSessionListProps, SubSessionStatus, SubSessionStatusIconProps } from "./types/status-panel";
export type { AgentInteractionProps, InteractionPresentation, QuestionFieldProps } from "./types/agent-interaction";
export type { SelectorProps, SelectorItemProps, SelectorLayoutProps } from "./components/selector";
export { MarkdownView } from "./components/markdown/MarkdownView";
export { MermaidDiagram } from "./components/markdown/mermaid/MermaidDiagram";
export type { MermaidDiagramProps } from "./components/markdown/mermaid/types/MermaidDiagramProps";
export { MarkdownViewProvider, use_markdown_text_size } from "./components/markdown/markdown_host_context";
export { MarkdownExportContext } from "./components/markdown/markdown_export_context";
export { get_markdown_text_size } from "./components/markdown/markdown_text_size";
export type { MarkdownViewTextSize } from "./components/markdown/markdown_text_size";
export type { MarkdownViewProps, MarkdownViewProviderProps } from "./components/markdown/markdown_view_types";
export {
  ShortcutProvider,
  detect_shortcut_platform,
  format_shortcut_display,
  get_shortcut_context,
  list_registered_shortcut_definitions,
  list_registered_shortcuts,
  matches_shortcut,
  normalize_shortcut_key,
  register_shortcuts,
  shortcut_priority_value,
  use_register_shortcuts,
} from "./shortcuts";
export type { ShortcutContext, ShortcutDefinition, ShortcutFocus, ShortcutPlatform, ShortcutPriority, ShortcutScope } from "./shortcuts";
export type {
  DowncityChatAttachment,
  DowncityChatContentPart,
  DowncityChatMessage,
  DowncityChatMessagePart,
  DowncityChatMessagePartType,
  ChatHistoryProps,
  DowncityChatMessageRenderProps,
  DowncityChatQuestion,
  DowncityChatQuestionOption,
  DowncityChatOperation,
  DowncityChatChangedFile,
  DowncityChatChangedFileSummary,
  DowncityChatModelOption,
  DowncityChatMessageRole,
  DowncityChatPanelProps,
  DowncityChatStatus,
  DowncityChatSubmitInput,
  DowncityChatSubmitMode,
  DowncityChatThread,
} from "./types/chat";
export type { DowncityChatInputContent, DowncityChatInputPart, DowncityChatInputSource } from "./types/chat-runtime-input";
export { ChatComposer, ChatHistory, ChatMessage, ChatMessageList, ChatPanel } from "./components/chat";
export { session_jsonl_to_chat_messages, session_message_to_chat_message, session_part_to_chat_part } from "./lib/session-message";
export { DowncityChatRuntime, create_chat_runtime } from "./lib/chat-runtime";
export { is_single_plain_text_paragraph, resolve_chat_composer_enter_action } from "./lib/chat-composer-keymap";
export type { DowncityChatComposerEnterAction, DowncityChatComposerEnterContext, DowncityChatComposerEnterKey } from "./lib/chat-composer-keymap";
export { build_chat_composer_newline_commands, ChatComposerNewline } from "./lib/chat-composer-newline";
export type { DowncityChatComposerNewlineCommands } from "./lib/chat-composer-newline";
export {
  ChatComposerCodeLanguage,
  chat_composer_code_fence_line,
  chat_composer_document_to_text,
  parse_fenced_paste,
  read_chat_composer_code_fence,
  read_chat_composer_code_language,
  serialize_chat_composer_code_block,
} from "./lib/chat-composer-code-fence";
export type { DowncityChatQueuedInput, DowncityChatRuntimeListener, DowncityChatRuntimeOptions, DowncityChatRuntimeSnapshot } from "./types/chat-runtime";
export type {
  DowncityAnnotationProps,
  DowncityAnnotationTone,
  DowncityButtonSize,
  DowncityButtonVariant,
  DowncityCardSize,
  DowncityCodeBlockProps,
  DowncityDefinitionDescriptionProps,
  DowncityDefinitionListProps,
  DowncityDefinitionTermProps,
  DowncityFootnoteItemProps,
  DowncityFootnoteReferenceProps,
  DowncityFootnotesProps,
  DowncityButtonGroupOrientation,
  DowncityButtonGroupProps,
  DowncityFileUploadProps,
  DowncityDataTableColumn,
  DowncityDataTableProps,
  DowncityImagePreviewProps,
  DowncityCommandInputProps,
  DowncityDropdownMenuItemVariant,
  DowncityInfoRowProps,
  DowncitySettingSectionProps,
  DowncitySettingsContainerProps,
  DowncitySliderProps,
  DowncitySpinnerSize,
  DowncitySpinnerProps,
  DowncityToasterProps,
  DowncityThemeContainerProps,
  DowncityThemeMode,
  DowncityThemeVariant,
  TextareaProps,
  DowncityToggleGroupProps,
  DowncityToggleGroupSize,
  DowncityToggleGroupVariant,
  DowncityTaskListItemProps,
  DowncityTypographyBlockquoteProps,
  DowncityTypographyHeadingProps,
  DowncityTypographyInlineCodeProps,
  DowncityTypographyListItemProps,
  DowncityTypographyOrderedListProps,
  DowncityTypographyParagraphProps,
  DowncityTypographySpanProps,
  DowncityTypographyUnorderedListProps,
} from "./types/components";

export { Button, button_variants } from "./components/button";
export { ButtonGroup } from "./components/button-group";
export { use_selection_indicator, selection_indicator_class_name, selection_indicator_control_class_name } from "./lib/use-selection-indicator";
export type { ThemeColors, SurfaceColors, NeutralColorKey, SemanticColorKey } from "./types/theme-colors";
export type { SurfaceDefaults, SurfaceProviderProps } from "./types/surface";
export { downcity_surfaces, SurfaceProvider } from "./components/surface-provider";
export { ThemeContainer, use_theme_portal_container } from "./components/theme-container";
export type { AccordionProps, AccordionTriggerProps } from "./components/accordion";
export { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "./components/accordion";
export { Alert, AlertDescription, AlertTitle } from "./components/alert";
export { Avatar, AvatarFallback, AvatarImage } from "./components/avatar";
export { color } from "./lib/color";
export { Badge, badge_variants } from "./components/badge";
export type { BadgeProps, BadgeCountProps } from "./types/badge";
export {
  type CardProps,
  Card,
  CardAction,
  CardAvatar,
  CardMedia,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "./components/card";
export { Checkbox, NativeCheckbox, NativeRadio } from "./components/checkbox";
export type { CheckboxProps } from "./components/checkbox";
export { CheckboxGroup } from "./components/checkbox-group";
export type { CheckboxGroupProps } from "./components/checkbox-group";
export type { ChoiceContent, ChoiceOption, ChoiceType, ChoiceDensity, ChoiceGroupLayout } from "./types/choice-option";
export { CheckboxTree } from "./components/checkbox-tree";
export type { CheckboxTreeItem, CheckboxTreeProps } from "./types/checkbox-tree";
export { CodeBlock } from "./components/code-block";
export { DataTable } from "./components/data-table";
export { FileUpload } from "./components/file-upload";
export { ImagePreview } from "./components/image-preview";
export { EmptyPlaceholder } from "./components/empty-placeholder";
export type { EmptyPlaceholderProps } from "./components/empty-placeholder";
export { SelectionQuoteButton } from "./components/selection-quote-button";
export type { SelectionQuoteButtonProps } from "./components/selection-quote-button";
export { pill_action_surface_class_name, pill_action_button_class_name, pill_action_padding_px } from "./components/pill-action-styles";
export { FilterMenu } from "./components/filter-menu";
export type { FilterMenuGroup, FilterMenuProps } from "./types/filter-menu";
export { Menu } from "./components/menu";
export { menu_surface_class_name, menu_scroll_class_name, menu_item_shell_class_name, menu_item_base_class_name, menu_item_highlighted_class_name, menu_item_interaction_class_name, menu_label_class_name, menu_separator_class_name, menu_shortcut_class_name } from "./components/menu-surface";
export type {
  DropdownMenuProps as MenuProps,
  DropdownMenuPortalProps as MenuPortalProps,
  DropdownMenuTriggerProps as MenuTriggerProps,
  DropdownMenuContentProps as MenuContentProps,
  DropdownMenuItemProps as MenuItemProps,
  DropdownMenuCheckboxItemProps as MenuCheckboxItemProps,
  DropdownMenuRadioItemProps as MenuRadioItemProps,
  DropdownMenuSubmenuTriggerProps as MenuSubmenuTriggerProps,
  DropdownMenuLabelProps as MenuLabelProps,
  DropdownMenuGroupProps as MenuGroupProps,
  DropdownMenuSubmenuProps as MenuSubmenuProps,
  DropdownMenuRadioGroupProps as MenuRadioGroupProps,
  DropdownMenuSeparatorProps as MenuSeparatorProps,
  DropdownMenuShortcutProps as MenuShortcutProps,
  ContextMenuProps as MenuContextProps,
  ContextMenuTriggerProps as MenuContextTriggerProps,
  ContextMenuContentProps as MenuContextContentProps,
  ContextMenuItemProps as MenuContextItemProps,
  MenuSurfaceProps,
  MenuItemShellProps,
} from "./types/menu";
export type { PopoverProps, PopoverTriggerProps, PopoverContentProps } from "./types/popover";
export {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from "./components/command";
export { Dialog } from "./components/dialog";
export type { DialogContentProps, DialogHeaderProps, DialogIconTone, DialogSize } from "./components/dialog";
export { Input } from "./components/input";
export { input_control_class_name } from "./components/input_styles";
export type { InputChoiceProps } from "./types/field";
export type { ConfirmDialogProps } from "./types/confirm-dialog";
export { InputGroup, InputGroupAddon, InputGroupInput, InputGroupTextarea } from "./components/input-group";
export {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "./components/empty";
export { Kbd, KbdGroup } from "./components/kbd";
export { Label } from "./components/label";
export {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "./components/popover";
export type { PopoverPreviewContentProps } from "./components/popover";
export { Pagination, PaginationContent, PaginationEllipsis, PaginationItem, PaginationLink, PaginationNext, PaginationPrevious } from "./components/pagination";
export { Progress, ProgressIndicator, ProgressLabel, ProgressTrack, ProgressValue } from "./components/progress";
export { RadioGroup } from "./components/radio-group";
export type { RadioGroupProps } from "./components/radio-group";
export { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "./components/resizable";
export { ScrollArea, ScrollAreaContent, ScrollAreaScrollbar, ScrollAreaViewport } from "./components/scroll-area";
export { Separator } from "./components/separator";
export { Select } from "./components/select";
export type { SelectOption, SelectOptionGroup, SelectProps } from "./types/select";
export {
  InfoRow,
  SettingSection,
  SettingsContainer,
  SettingsHeader,
  SettingsMainContent,
} from "./components/settings";
export { List } from "./components/list";
export type { ListProps, ListPanelProps, ListItemProps, ListButtonProps, ListActionProps } from "./types/list";
export type { DowncitySettingsHeaderProps, DowncitySettingsMainContentProps } from "./types/settings-layout";
export { SidebarItem, SidebarRow, SidebarRowLabel, SidebarRowAction, SidebarSubText } from "./components/sidebar-item";
export { SidebarLeading } from "./components/sidebar-leading";
export * from "./lib/sidebar-row";
export type { SidebarPinProps, SidebarItemTone, SidebarItemProps, SidebarRowProps, SidebarRowLabelProps, SidebarRowActionProps, SidebarSubTextProps, SidebarLeadingProps, SidebarLeadingAction, SidebarTreeProps } from "./types/sidebar-item";
export {
  Sheet,
  SheetTrigger,
  SheetClose,
  SheetPortal,
  SheetOverlay,
  SheetContent,
  SheetHeader,
  SheetFooter,
  SheetTitle,
  SheetDescription,
} from "./components/sheet";
export { Skeleton } from "./components/skeleton";
export { Table, TableBody, TableCaption, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "./components/table";
export { MediaController, type MediaControls, type MediaTrack, type MediaSnapshot } from "./lib/media-controller";
export { MediaControl, MediaProvider } from "./components/media-control";
export { AudioPlayer, is_audio_file, type AudioPlayerProps } from "./components/audio-player";
export { Slider } from "./components/slider";
export { Spinner } from "./components/spinner";
export { Switch } from "./components/switch";
export { Tabs, TabsList, TabsTrigger, TabsContent, tabsListVariants } from "./components/tabs";
export { TagInput, type TagInputProps } from "./components/tag-input";
export { Textarea } from "./components/textarea";
export { Toaster } from "./components/sonner";
export { Toggle, toggleVariants } from "./components/toggle";
export { ToggleGroup, ToggleGroupItem } from "./components/toggle-group";
export { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider, create_tooltip_handle } from "./components/tooltip";
export { Typography } from "./components/typography";

// 消息与富文本输入的可复用表面及其文档协议。
export { AgentChatMessage, AgentWorkMessage, UserMessage, UserMessageBody } from "./components/chat-messages";
export { ChatInputHostProvider } from "./components/chat-input/host";
export { ComposerButton } from "./components/chat-input/ComposerButton";
export { ChatAttachmentBlock, ChatReferenceBlock } from "./components/chat-input/ChatResources";
export { PromptInput } from "./components/chat-input/PromptInput";
export { ChatInput } from "./components/chat-input/ChatInput";
export { WorkInput } from "./components/chat-input/WorkInput";
export { create_chat_composer_extensions } from "./components/chat-input/chatComposerExtensions";
export { read_agent_mention_ids, assert_text_composer } from "./components/chat-input/agentMentions";
export * from "./composer";
export type { AgentMessageProps, UserMessageProps, MessageIdentity } from "./types/chat-message";

export * from "./lib/message-layout";

export { connect_chat_session } from "./lib/chat-session";
export type { DowncityChatSession, DowncityChatConnection } from "./types/chat-session";

export { apply_session_mutation, apply_session_mutations, apply_indexed_session_mutations, create_session_message_index, merge_session_snapshot } from "./lib/session-mutation";

export { AgentAttachment, type AgentAttachmentProps } from "./components/agent-attachment";
export { FileDiff, type FileDiffProps, type FileDiffDisclosureProps } from "./components/file-diff";
export { ActivityDiff } from "./components/activity";
export { AgentMessageContent, UserMessageContent } from "./components/chat-message-content";
export type { AgentMessageAttachment, AgentMessageBlock, AgentActivityPart, AgentMessageContentProps, UserMessageContentProps } from "./types/chat-blocks";

export { build_user_message_preview, split_complete_blocks, user_message_collapse_over_chars, user_message_preview_chars, user_message_parts_text } from "./lib/user-message-preview";
export type { UserMessagePreview } from "./types/user-message-preview";

// 完整消息活动组件及宿主适配契约。
export { AgentActivity, ActivityProvider } from "./components/agent-activity";
export { ActivityRow } from "./components/activity-row";
export { ActivityReadableDetailView } from "./components/activity-readable";
export type { AgentActivityProps } from "./types/agent-activity-props";
export type { ActivityHost } from "./types/activity-host";
export type { ActivityRowProps, ActivityRowSummary } from "./types/activity-row";
export type { AgentActivityPresentation, AgentActivityDetail, AgentActivityTone, AgentActivityDiffStat, AgentActivityEditPair, AgentToolIdentity, AgentToolVisualKind, AgentActivityVisualKind, AgentActionVisualKind } from "./types/activity";
export type { ActivityReadableDetail, ActivityReadableBody, ActivityText, ActivityQuestion } from "./types/activity-readable";
export { resolve_agent_tool_presentation, resolve_agent_action_presentation, resolve_agent_reasoning_presentation, resolve_agent_tool_identity, resolve_chat_block_lookup, chat_block_names, read_streaming_input_values } from "./lib/activity/agent_activity_presentation";

// 已加载消息中待处理交互的无副作用投影，供状态来源适配器复用。
export { message_pending_interactions } from "./components/chat-status";

export { ActivityIcon } from "./components/activity-icon";
export { ActivityDetailBoundary } from "./components/activity-detail-boundary";
export { ActivityErrorContent } from "./components/activity-error-content";
export type { ActivityErrorContentProps } from "./types/activity-error-content";

// 宿主领域适配器复用相同的 canonical 错误与私密引用处理。
export { activity_call_failed, activity_error_original } from "./lib/activity/activity_error";
export { redact_private as redact_activity_private } from "./lib/activity/activity_detail_shared";

export { SessionErrorRecovery } from "./components/session-error-recovery";
export type { ChatRecoveryProps, SessionErrorRecoveryProps } from "./types/chat-recovery";

// Application layout primitives own presentation while hosts retain state and geometry.
export { BayBarTabStrip, type BayBarTabStripProps } from "./components/shell/baybar-tab-strip";
export { BayBarTabItem, type BayBarTabItemProps } from "./components/shell/baybar-tab-item";
export { Layout } from "./components/layout";
export type {
  LayoutMode, LayoutProps, LayoutPanelProps, LayoutSidebarProps, LayoutMainProps,
  LayoutHeaderProps, LayoutBayBarProps, LayoutResizeHandleProps,
} from "./types/layout";
export { WindowFrame, WindowControls } from "./components/window-frame";
export type { WindowFrameProps } from "./types/window-frame";

export { SourcePreview } from "./components/source-preview";
export type { SourcePreviewFile, SourcePreviewProps } from "./types/source-preview";

export { use_shell_layout } from "./components/shell/use-shell-layout";
export type { ShellGeometry } from "./types/shell-geometry";
