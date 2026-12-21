/**
 * @downcity/city/power 主入口。
 *
 * 该入口只定义 Power 与 City 之间的最小协议，不包含 Agent 或 Electron 实现。
 * Power 模块声明能力，City 统一编译工具、装配检查点并管理生命周期。
 */

export { create_action } from "./runtime.js";
export { builtin_power, power_origin } from "./PowerOrigin.js";
export type { PowerActionRef } from "@downcity/agent";
export type * from "./types/PowerWatch.js";
export { PowerResources } from "./PowerResources.js";
export { DESKTOP_REACT_RENDERER_PROTOCOL, DESKTOP_RENDERER_PROTOCOLS, select_power_renderer, validate_power_renderers, power_renderer_files } from "./RendererBindings.js";
export type { PowerRendererBinding, PowerRendererBindings, PowerRendererSelection } from "./types/PowerRendererBinding.js";
export { export_prompt_power } from "./PromptPower.js";
export type { PromptPower, PromptPowerAction, PromptPowerCallContext } from "@downcity/type";

export type {
  PowerJsonObject,
  PowerJsonPrimitive,
  PowerJsonValue,
} from "./types/Json.js";

export type {
  PowerNotificationTarget,
  PowerNotificationSessionTarget,
  PowerNotificationGroupTarget,
  PowerNotificationPowerTarget,
  PowerNotificationKind,
  PowerNotificationScope,
  PowerNotificationOutcome,
  PowerNotificationAvailability,
  PowerNotificationFact,
  PowerNotificationResolution,
  PowerNotificationInput,
  PowerNotificationSource,
  PowerNotificationReceiver,
  PowerNotificationPublisher,
  PowerNotificationTopicInput,
  PowerRendererNotification,
} from "./types/PowerNotification.js";
export type { PowerInteractionHost, PowerInteractionReference, PowerInteractionResponse } from "./types/PowerInteraction.js";

export type {
  PowerAgentHandle,
  PowerAgentModel,
  PowerCityHandle,
  PowerCityPowers,
  PowerContext,
  PowerLogger,
  PowerLogDetails,
  PowerLogLevel,
  PowerSessionCollection,
  PowerSessionHandle,
  PowerSessionMutation,
  PowerSessionPromptContent,
  PowerSessionTurnHandle,
  PowerSessionTurnResult,
  PowerStorage,
  PowerTurnHandle,
  PowerWorkspaceHandle,
} from "./types/PowerContext.js";
export type { PowerSessionAddress, PowerSessionArchiveInput, PowerSessionArchiveResult, PowerSessionListInput, PowerSessionMetadata, PowerSessionPage } from "./types/PowerSessionManagement.js";

export type {
  AnyPowerActionResult,
  CreatePowerActionOptions,
} from "./runtime.js";

export type {
  CityPowerRegistration,
  PowerDefinition,
  PowerAction,
  PowerActionApi,
  PowerActionCommand,
  PowerActionCommandInput,
  PowerActionExample,
  PowerActionInputSchema,
  PowerActionMessage,
  PowerActionReadView,
  PowerActionResult,
  PowerActions,
  PowerAvailability,
  PowerEffectHook,
  PowerGuardHook,
  PowerSessionHooks,
  PowerHttpDefinition,
  PowerHttpRegistration,
  PowerPipelineHook,
  PowerReadView,
  PowerRuntimeOrigin,
  PowerResolveHook,
  PowerResolves,
  PowerSessionExecutionScope,
  PowerSnapshot,
  PowerState,
  PowerView,
} from "./types/PowerRuntime.js";
export { PowerCall, create_power_call } from "./types/PowerCall.js";
export { StepSnapshot } from "./types/StepSnapshot.js";
export type {
  PowerCallSite,
  PowerRuntimeHost,
} from "./types/PowerCallSite.js";

export type {
  PowerConfigAction,
  PowerConfigActionContext,
  PowerHostAction,
  PowerHostAgent,
  PowerHostSessionTurn,
  PowerHostSystem,
  PowerHostWorkspace,
  PowerConfigStore,
  PowerSelf,
  PowerLifecycleContext,
} from "./types/PowerHost.js";
export type {
  PowerExecutionProfile,
  PowerHostSessionState,
  PowerHostSessionMessagePage,
} from "./types/PowerExecutionProfile.js";
export type { PowerTown } from "./types/PowerTown.js";
export type { PowerInteractionActor, PowerInteractionIdentity, PowerInteractionRecipient, PowerInteractionManagementGrant, PowerInteractionManagementSnapshot, PowerInteractionPresentation, PowerInteractionManagementHost, PowerInteractionManagementAuthority } from "./types/PowerInteractionManagement.js";


export type {
  AgentPowerRuntime,
} from "./types/PowerExecutionRuntime.js";

export { CronTriggerEngine } from "../clock/CronTrigger.js";
export type { CronEngine, CronTriggerDefinition } from "../types/clock/Cron.js";
export type { PowerProject } from "./projects/PowerProject.js";
