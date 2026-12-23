/**
 * Product-independent React Block host. One resolver handles product overrides,
 * default definitions and controlled dynamic ESM. Every dynamic module is checked
 * against its declaration; the final selected definition owns its visible slots.
 * Gateways keep the registration captured by this page, never a later generation.
 */
import { createElement, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import type { BlockJsonObject, BlockJsonValue } from "./types/Json.js";
import type { BlockRendererDefinition, BlockRendererUi } from "./types/BlockRenderer.js";
import type { BlockRendererNotification } from "./types/BlockNotification.js";
import { mount_block_ui_styles } from "./BlockUiStyles.js";
import { get_block_renderer_definition_error } from "./react.js";

const definition_identities = new WeakMap<BlockRendererDefinition, string>();
/** Stable cache identity follows the selected renderer and its backend run. */
export function block_ui_definition_identity(definition: BlockRendererDefinition): string | undefined { return definition_identities.get(definition); }

/** Immutable backend registration captured when a page opens. */
export interface BlockUiRegistration {
  /** Directory, tool and backend identity. */
  readonly block_id: string;
  /** Exact external host protocol, when dynamically loaded. */
  readonly renderer_protocol?: string;
  /** Actual backend run generation; build IDs are not execution identities. */
  readonly renderer_generation?: string;
  /** Host-issued page token, never manufactured from an ID. */
  readonly renderer_token?: string;
  /** Controlled ESM entry URL. */
  readonly renderer_url?: string;
  /** Styles owned by the mounted generation. */
  readonly renderer_styles?: readonly string[];
  /** Declared mainview capability for external ESM validation. */
  readonly has_mainview?: boolean;
  /** Declared config capability for external ESM validation. */
  readonly has_config?: boolean;
  /** Declared message component capability for external ESM validation. */
  readonly has_message?: boolean;
}

/** Product integration ports; no business navigation or global window assumptions. */
export interface BlockUiOptions {
  /** Browser-safe default definitions, keyed by Block ID. */
  readonly default_renderers?: Readonly<Record<string, BlockRendererDefinition>>;
  /** Complete product overrides; selected definitions determine their own capabilities. */
  readonly renderers?: Readonly<Record<string, BlockRendererDefinition>>;
  /** Explicit config action ownership for product renderer replacements, keyed by Block ID. */
  readonly action_channels?: Readonly<Record<string, {
    /** Config UI invokes this backend channel; defaults to config. */
    readonly config?: "mainview" | "config";
  }>>;
  /** Invoke the backend using the page's exact registration and explicit action channel. */
  invoke(registration: BlockUiRegistration, surface: "mainview" | "config", action_id: string, input?: BlockJsonValue): Promise<BlockJsonValue>;
}

/** UI surfaces supported by the common host. */
export type BlockUiSlot = "mainview" | "config" | "agent_config" | "view";

/** Common host props; product state stays in the injected UI and navigation ports. */
export interface BlockUiHostProps {
  /** Page-bound backend registration. */
  readonly registration: BlockUiRegistration;
  /** Surface selected by the product. */
  readonly slot: BlockUiSlot;
  /** Optional explicit product-selected definition. */
  readonly renderer?: BlockRendererDefinition;
  /** Shared UI SDK component adapters and product services. */
  readonly ui: BlockRendererUi;
  /** Collection state of the Block home, such as filters and pagination. */
  readonly route?: BlockJsonObject;
  /** Replace home collection state. Resource views open through ui.open_view. */
  navigate?(route: BlockJsonObject): void;
  /** Current read-only notification collection. */
  readonly notifications?: readonly BlockRendererNotification[];
  /** Agent target for the agent_config slot. */
  readonly agent_id?: string;
  /** Registered independent resource view identity. */
  readonly view_id?: string;
  /** Resource identity and input for an independent view. */
  readonly view_input?: BlockJsonObject;
  /** Whether the resource view is actually visible. */
  readonly view_visible?: boolean;
  /** Product-localized loading text. */
  readonly loading_label?: string;
  /** Product-localized missing surface text. */
  readonly missing_label?: string;
}

/** Derive visible surface flags from the final selected UI, including product overrides. */
export function block_ui_capabilities(definition: BlockRendererDefinition) {
  return { has_mainview: Boolean(definition.mainview), has_config: Boolean(definition.config), has_message: Boolean(definition.view) };
}

/** Check declared external slots after loading the exact ESM entry. */
export function get_block_ui_definition_error(value: unknown, declaration?: BlockUiRegistration): string | undefined {
  const error = get_block_renderer_definition_error(value);
  if (error) return error;
  if (!declaration) return undefined;
  const actual = block_ui_capabilities(value as BlockRendererDefinition);
  for (const key of ["has_mainview", "has_config", "has_message"] as const) {
    if (declaration[key] !== undefined && declaration[key] !== actual[key]) return `${key} does not match its renderer declaration`;
  }
  return undefined;
}

/** Build a complete React host and resolver once per product integration. */
export function create_block_ui(options: BlockUiOptions) {
  const definitions = { ...options.default_renderers, ...options.renderers };
  const modules = new Map<string, Promise<BlockRendererDefinition>>();
  const validate = (value: unknown, registration?: BlockUiRegistration): BlockRendererDefinition => {
    const error = get_block_ui_definition_error(value, registration);
    if (error) throw new Error(`Block renderer definition is invalid: ${error}`);
    return value as BlockRendererDefinition;
  };
  const resolve = async (registration: BlockUiRegistration, renderer?: BlockRendererDefinition): Promise<BlockRendererDefinition | undefined> => {
    const selected = renderer ?? options.renderers?.[registration.block_id];
    if (selected) { const definition = validate(selected); definition_identities.set(definition, registration.renderer_generation ?? `builtin:${registration.block_id}`); return definition; }
    if (!registration.renderer_url) {
      const definition = definitions[registration.block_id];
      if (definition) definition_identities.set(validate(definition), `builtin:${registration.block_id}`);
      return definition;
    }
    if (!registration.renderer_protocol || !registration.renderer_generation) throw new Error("Dynamic renderer requires its protocol and backend generation");
    const url = registration.renderer_url;
    const key = `${registration.block_id}:${registration.renderer_protocol}:${registration.renderer_generation}:${url}`;
    let loading = modules.get(key);
    if (!loading) {
      loading = import(/* @vite-ignore */ url).then((module: { /** Unique renderer default export. */ default?: unknown }) => validate(module.default, registration));
      modules.set(key, loading);
      void loading.catch(() => modules.delete(key));
    }
    const definition = await loading;
    definition_identities.set(definition, key);
    return definition;
  };

  function block_ui_generation(props: BlockUiHostProps) {
    const [definition, set_definition] = useState<BlockRendererDefinition>();
    const [error, set_error] = useState("");
    const [resolved, set_resolved] = useState(false);
    const registration = props.registration;
    useEffect(() => {
      let active = true;
      set_definition(undefined); set_error(""); set_resolved(false);
      void resolve(registration, props.renderer).then((value) => { if (active) { set_definition(() => value); set_resolved(true); } }, (reason: unknown) => { if (active) set_error(reason instanceof Error ? reason.message : String(reason)); });
      return () => { active = false; };
    }, [registration.block_id, registration.renderer_generation, registration.renderer_protocol, registration.renderer_url, props.renderer]);
    useEffect(() => {
      if (options.renderers?.[registration.block_id]) return;
      return mount_block_ui_styles(registration.renderer_styles ?? []);
    }, [registration.renderer_generation, registration.renderer_styles, registration.block_id, props.renderer]);
    const invoke = useCallback((surface: "mainview" | "config", action_id: string, input?: BlockJsonValue) => options.invoke(registration, surface === "config" ? options.action_channels?.[registration.block_id]?.config ?? "config" : surface, action_id, input), [registration]);
    const block = useMemo(() => ({ invoke: async <Result = BlockJsonValue>(action_id: string, input?: BlockJsonValue): Promise<Result> => await invoke("mainview", action_id, input) as Result }), [invoke]);
    const config = useMemo(() => ({ invoke: async <Result = BlockJsonValue>(action_id: string, input?: BlockJsonValue): Promise<Result> => await invoke("config", action_id, input) as Result }), [invoke]);
    const navigation = useMemo(() => ({ route: props.route ?? {}, navigate: (route: BlockJsonObject) => props.navigate?.(route) }), [props.route, props.navigate]);
    const ui = props.ui;
    let content: ReactNode;
    if (error) content = createElement(ui.components.Callout, { tone: "danger", children: error });
    else if (!resolved) content = createElement(ui.components.LoadingState, { label: props.loading_label });
    else if (!definition) content = createElement(ui.components.EmptyState, { title: props.missing_label ?? props.slot, size: "compact" });
    else {
      const View = definition.views?.find((view) => view.id === props.view_id)?.component;
      const AgentConfig = definition.agent_config?.component;
      const Workspace = definition.mainview;
      if (props.slot === "view" && View) content = createElement(View, { block, ui, input: props.view_input ?? {}, visible: props.view_visible });
      else if (props.slot === "agent_config" && AgentConfig && props.agent_id) content = createElement(AgentConfig, { block, ui, agent_id: props.agent_id });
      else if (props.slot === "config" && definition.config) content = createElement(definition.config, { config, ui });
      else if (props.slot === "mainview" && Workspace) content = createElement(Workspace, { block, ui, navigation, notifications: props.notifications ?? [] });
      else content = createElement(ui.components.EmptyState, { title: props.missing_label ?? props.slot, size: "compact" });
    }
    return createElement("div", { className: "relative flex min-h-0 min-w-0 flex-1 flex-col" }, content);
  }

  function block_ui_host(props: BlockUiHostProps) {
    const registration = props.registration;
    return createElement(block_ui_generation, { ...props, key: `${registration.block_id}:${registration.renderer_protocol ?? ""}:${registration.renderer_generation ?? registration.renderer_url ?? ""}` });
  }
  return { host: block_ui_host, resolve, project: async (registration: BlockUiRegistration) => {
    const renderer = await resolve(registration);
    return renderer ? { ...registration, ...block_ui_capabilities(renderer) } : registration;
  }, definition: (block_id: string) => definitions[block_id] };
}
