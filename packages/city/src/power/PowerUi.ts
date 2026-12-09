/**
 * Product-independent React Power host. One resolver handles product overrides,
 * default definitions and controlled dynamic ESM. Every dynamic module is checked
 * against its declaration; the final selected definition owns its visible slots.
 * Gateways keep the registration captured by this page, never a later generation.
 */
import { createElement, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import type { PowerJsonObject, PowerJsonValue } from "./types/Json.js";
import type { PowerRendererDefinition, PowerRendererUi } from "./types/PowerRenderer.js";
import type { PowerRendererNotification } from "./types/PowerNotification.js";
import { mount_power_ui_styles } from "./PowerUiStyles.js";
import { get_power_renderer_definition_error } from "./react.js";

const definition_identities = new WeakMap<PowerRendererDefinition, string>();
/** Stable cache identity follows the selected renderer and its backend run. */
export function power_ui_definition_identity(definition: PowerRendererDefinition): string | undefined { return definition_identities.get(definition); }

/** Immutable backend registration captured when a page opens. */
export interface PowerUiRegistration {
  /** Directory, tool and backend identity. */
  readonly power_id: string;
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
  /** Declared sidebar capability for external ESM validation. */
  readonly has_sidebar?: boolean;
  /** Declared mainview capability for external ESM validation. */
  readonly has_mainview?: boolean;
  /** Declared config capability for external ESM validation. */
  readonly has_config?: boolean;
  /** Declared message component capability for external ESM validation. */
  readonly has_message?: boolean;
}

/** Product integration ports; no business navigation or global window assumptions. */
export interface PowerUiOptions {
  /** Browser-safe default definitions, keyed by Power ID. */
  readonly default_renderers?: Readonly<Record<string, PowerRendererDefinition>>;
  /** Complete product overrides; selected definitions determine their own capabilities. */
  readonly renderers?: Readonly<Record<string, PowerRendererDefinition>>;
  /** Explicit config action ownership for product renderer replacements, keyed by Power ID. */
  readonly action_channels?: Readonly<Record<string, {
    /** Config UI invokes this backend channel; defaults to config. */
    readonly config?: "mainview" | "config";
  }>>;
  /** Invoke the backend using the page's exact registration and explicit action channel. */
  invoke(registration: PowerUiRegistration, surface: "mainview" | "config", action_id: string, input?: PowerJsonValue): Promise<PowerJsonValue>;
}

/** UI surfaces supported by the common host. */
export type PowerUiSlot = "sidebar" | "mainview" | "config" | "agent_config" | "view";

/** Common host props; product state stays in the injected UI and navigation ports. */
export interface PowerUiHostProps {
  /** Page-bound backend registration. */
  readonly registration: PowerUiRegistration;
  /** Surface selected by the product. */
  readonly slot: PowerUiSlot;
  /** Optional explicit product-selected definition. */
  readonly renderer?: PowerRendererDefinition;
  /** Shared UI SDK component adapters and product services. */
  readonly ui: PowerRendererUi;
  /** Current product route within this Power. */
  readonly route?: PowerJsonObject;
  /** Navigate within this Power; the product retains actual routing ownership. */
  navigate?(route: PowerJsonObject): void;
  /** Current read-only notification collection. */
  readonly notifications?: readonly PowerRendererNotification[];
  /** Agent target for the agent_config slot. */
  readonly agent_id?: string;
  /** Registered independent resource view identity. */
  readonly view_id?: string;
  /** Resource identity and input for an independent view. */
  readonly view_input?: PowerJsonObject;
  /** Whether the resource view is actually visible. */
  readonly view_visible?: boolean;
  /** Product-localized loading text. */
  readonly loading_label?: string;
  /** Product-localized missing surface text. */
  readonly missing_label?: string;
  /** Product navigation header retained when a sidebar cannot render. */
  readonly sidebar_fallback?: ReactNode;
}

/** Derive visible surface flags from the final selected UI, including product overrides. */
export function power_ui_capabilities(definition: PowerRendererDefinition) {
  return { has_sidebar: Boolean(definition.sidebar), has_mainview: Boolean(definition.mainview), has_config: Boolean(definition.config), has_message: Boolean(definition.view) };
}

/** Check declared external slots after loading the exact ESM entry. */
export function get_power_ui_definition_error(value: unknown, declaration?: PowerUiRegistration): string | undefined {
  const error = get_power_renderer_definition_error(value);
  if (error) return error;
  if (!declaration) return undefined;
  const actual = power_ui_capabilities(value as PowerRendererDefinition);
  for (const key of ["has_sidebar", "has_mainview", "has_config", "has_message"] as const) {
    if (declaration[key] !== undefined && declaration[key] !== actual[key]) return `${key} does not match its renderer declaration`;
  }
  return undefined;
}

/** Build a complete React host and resolver once per product integration. */
export function create_power_ui(options: PowerUiOptions) {
  const definitions = { ...options.default_renderers, ...options.renderers };
  const modules = new Map<string, Promise<PowerRendererDefinition>>();
  const validate = (value: unknown, registration?: PowerUiRegistration): PowerRendererDefinition => {
    const error = get_power_ui_definition_error(value, registration);
    if (error) throw new Error(`Power renderer definition is invalid: ${error}`);
    return value as PowerRendererDefinition;
  };
  const resolve = async (registration: PowerUiRegistration, renderer?: PowerRendererDefinition): Promise<PowerRendererDefinition | undefined> => {
    const selected = renderer ?? options.renderers?.[registration.power_id];
    if (selected) { const definition = validate(selected); definition_identities.set(definition, registration.renderer_generation ?? `builtin:${registration.power_id}`); return definition; }
    if (!registration.renderer_url) {
      const definition = definitions[registration.power_id];
      if (definition) definition_identities.set(validate(definition), `builtin:${registration.power_id}`);
      return definition;
    }
    if (!registration.renderer_protocol || !registration.renderer_generation) throw new Error("Dynamic renderer requires its protocol and backend generation");
    const url = registration.renderer_url;
    const key = `${registration.power_id}:${registration.renderer_protocol}:${registration.renderer_generation}:${url}`;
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

  function power_ui_generation(props: PowerUiHostProps) {
    const [definition, set_definition] = useState<PowerRendererDefinition>();
    const [error, set_error] = useState("");
    const [resolved, set_resolved] = useState(false);
    const registration = props.registration;
    useEffect(() => {
      let active = true;
      set_definition(undefined); set_error(""); set_resolved(false);
      void resolve(registration, props.renderer).then((value) => { if (active) { set_definition(() => value); set_resolved(true); } }, (reason: unknown) => { if (active) set_error(reason instanceof Error ? reason.message : String(reason)); });
      return () => { active = false; };
    }, [registration.power_id, registration.renderer_generation, registration.renderer_protocol, registration.renderer_url, props.renderer]);
    useEffect(() => {
      if (options.renderers?.[registration.power_id]) return;
      return mount_power_ui_styles(registration.renderer_styles ?? []);
    }, [registration.renderer_generation, registration.renderer_styles, registration.power_id, props.renderer]);
    const invoke = useCallback((surface: "mainview" | "config", action_id: string, input?: PowerJsonValue) => options.invoke(registration, surface === "config" ? options.action_channels?.[registration.power_id]?.config ?? "config" : surface, action_id, input), [registration]);
    const power = useMemo(() => ({ invoke: async <Result = PowerJsonValue>(action_id: string, input?: PowerJsonValue): Promise<Result> => await invoke("mainview", action_id, input) as Result }), [invoke]);
    const config = useMemo(() => ({ invoke: async <Result = PowerJsonValue>(action_id: string, input?: PowerJsonValue): Promise<Result> => await invoke("config", action_id, input) as Result }), [invoke]);
    const navigation = useMemo(() => ({ route: props.route ?? {}, navigate: (route: PowerJsonObject) => props.navigate?.(route) }), [props.route, props.navigate]);
    const ui = props.ui;
    let content: ReactNode;
    if (error) content = createElement(ui.components.Callout, { tone: "danger", children: error });
    else if (!resolved) content = createElement(ui.components.LoadingState, { label: props.loading_label });
    else if (!definition) content = createElement(ui.components.EmptyState, { title: props.missing_label ?? props.slot, size: "compact" });
    else {
      const View = definition.views?.find((view) => view.id === props.view_id)?.component;
      const AgentConfig = definition.agent_config?.component;
      const Workspace = props.slot === "sidebar" ? definition.sidebar : definition.mainview;
      if (props.slot === "view" && View) content = createElement(View, { power, ui, input: props.view_input ?? {}, visible: props.view_visible });
      else if (props.slot === "agent_config" && AgentConfig && props.agent_id) content = createElement(AgentConfig, { power, ui, agent_id: props.agent_id });
      else if (props.slot === "config" && definition.config) content = createElement(definition.config, { config, ui });
      else if ((props.slot === "sidebar" || props.slot === "mainview") && Workspace) content = createElement(Workspace, { power, ui, navigation, notifications: props.notifications ?? [] });
      else content = createElement(ui.components.EmptyState, { title: props.missing_label ?? props.slot, size: "compact" });
    }
    return createElement("div", { className: "relative flex min-h-0 min-w-0 flex-1 flex-col" }, props.slot === "sidebar" && (error || !definition?.sidebar) ? props.sidebar_fallback : null, content);
  }

  function power_ui_host(props: PowerUiHostProps) {
    const registration = props.registration;
    return createElement(power_ui_generation, { ...props, key: `${registration.power_id}:${registration.renderer_protocol ?? ""}:${registration.renderer_generation ?? registration.renderer_url ?? ""}` });
  }
  return { host: power_ui_host, resolve, project: async (registration: PowerUiRegistration) => {
    const renderer = await resolve(registration);
    return renderer ? { ...registration, ...power_ui_capabilities(renderer) } : registration;
  }, definition: (power_id: string) => definitions[power_id] };
}
