/**
 * @downcity/city/block 主入口。
 *
 * 该入口只定义 Block 与 City 之间的最小协议，不包含 Agent 或 Electron 实现。
 * Block 模块声明能力，City 统一编译工具、装配检查点并管理生命周期。
 */

export { Event, event } from "./authoring/Event.js";
export { hook, type HookInput } from "./authoring/Hook.js";
/** 当前 City 可调用的 Block 目录，由构建期生成的模块声明扩充。 */
export interface CityBlockActions {}

export { Block, action } from "./authoring/Block.js";
export { create_action } from "./runtime.js";
export { builtin_block, block_origin } from "./BlockOrigin.js";
export type { BlockActionRef } from "@downcity/agent/contracts";
export type * from "./types/BlockWatch.js";
export { create_event } from "./BlockEvent.js";
export { BlockResources } from "./BlockResources.js";
export { DESKTOP_REACT_RENDERER_PROTOCOL, DESKTOP_RENDERER_PROTOCOLS, select_block_renderer, validate_block_renderers, block_renderer_files } from "./RendererBindings.js";
export type { BlockRendererBinding, BlockRendererBindings, BlockRendererSelection } from "./types/BlockRendererBinding.js";
export { export_prompt_block } from "./PromptBlock.js";
export type { PromptBlock, PromptBlockAction, PromptBlockCallContext } from "@downcity/type";

export type {
  BlockJsonObject,
  BlockJsonPrimitive,
  BlockJsonValue,
} from "./types/Json.js";

export type {
  BlockNotificationTarget,
  BlockNotificationSessionTarget,
  BlockNotificationGroupTarget,
  BlockNotificationBlockTarget,
  BlockNotificationKind,
  BlockNotificationScope,
  BlockNotificationOutcome,
  BlockNotificationAvailability,
  BlockNotificationFact,
  BlockNotificationResolution,
  BlockNotificationInput,
  BlockNotificationSource,
  BlockNotificationReceiver,
  BlockNotificationPublisher,
  BlockNotificationTopicInput,
  BlockRendererNotification,
} from "./types/BlockNotification.js";
export type { ChannelInteraction, ChannelInteractionItem, BlockInteractionHost, BlockInteractionReference, BlockInteractionResponse } from "./types/BlockInteraction.js";

export type {
  BlockAgentHandle,
  BlockAgentModel,
  BlockCityHandle,
  BlockCityBlocks,
  BlockContext,
  BlockLogger,
  BlockLogDetails,
  BlockLogLevel,
  BlockSessionCollection,
  BlockSessionHandle,
  BlockSessionMutation,
  BlockSessionPromptContent,
  BlockSessionTurnHandle,
  BlockSessionTurnResult,
  BlockStorage,
  BlockTurnHandle,
  BlockWorkspaceHandle,
} from "./types/BlockContext.js";
export type { BlockSessionAddress, BlockSessionArchiveInput, BlockSessionArchiveResult, BlockSessionListInput, BlockSessionMetadata, BlockSessionPage } from "./types/BlockSessionManagement.js";

export type {
  AnyBlockActionResult,
  CreateBlockActionOptions,
} from "./runtime.js";

export type {
  CityBlockRegistration,
  BlockDefinition,
  BlockAction,
  BlockActionApi,
  BlockActionCommand,
  BlockActionCommandInput,
  BlockActionExample,
  BlockActionInputSchema,
  BlockActionMessage,
  BlockActionReadView,
  BlockActionResult,
  BlockActions,
  BlockAvailability,
  BlockEffectHook,
  BlockGuardHook,
  BlockSessionHooks,
  BlockHttpDefinition,
  BlockHttpRegistration,
  BlockPipelineHook,
  BlockReadView,
  BlockRuntimeOrigin,
  BlockResolveHook,
  BlockResolves,
  BlockSessionExecutionScope,
  BlockSnapshot,
  BlockState,
  BlockView,
} from "./types/BlockRuntime.js";
export { BlockCall, create_block_call } from "./types/BlockCall.js";
export { StepSnapshot } from "./types/StepSnapshot.js";
export type {
  BlockCallSite,
  BlockRuntimeHost,
} from "./types/BlockCallSite.js";

export type {
  BlockConfigAction,
  BlockConfigActionContext,
  BlockHostAction,
  HostCredentials,
  BlockHostAgent,
  BlockHostSessionTurn,
  BlockHostSystem,
  BlockHostWorkspace,
  BlockConfigStore,
  BlockSelf,
  BlockLifecycleContext,
} from "./types/BlockHost.js";
export type {
  BlockExecutionProfile,
  BlockHostSessionState,
  BlockHostSessionMessagePage,
} from "./types/BlockExecutionProfile.js";
export type { BlockDowntown } from "./types/BlockDowntown.js";
export type { BlockInteractionActor, BlockInteractionIdentity, BlockInteractionRecipient, BlockInteractionManagementGrant, BlockInteractionManagementSnapshot, BlockInteractionPresentation, BlockInteractionManagementHost, BlockInteractionManagementAuthority } from "./types/BlockInteractionManagement.js";


export type {
  AgentBlockRuntime,
} from "./types/BlockExecutionRuntime.js";

export { CronTriggerEngine } from "../clock/CronTrigger.js";
export type { CronEngine, CronTriggerDefinition } from "../types/clock/Cron.js";
export type { BlockProject } from "./projects/BlockProject.js";

export type { InstanceInteraction, InstanceSecrets, SecretVault } from "./authoring/InstanceSecrets.js";
export type { InstanceStorage } from "./authoring/InstanceStorage.js";

export type { InstanceCity } from "./authoring/Block.js";
export type { InstanceSessions, InstanceSession } from "./authoring/InstanceSessions.js";

/** 实例资源归属与本地不透明标识。 */
export type { AgentResourceOwner, AgentResourceFinding } from "../city/types/AgentResourceOwner.js";
export { generate_id } from "../utils/Id.js";
