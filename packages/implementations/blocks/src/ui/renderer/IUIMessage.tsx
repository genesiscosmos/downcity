/** Connect an IUI document to its canonical message. Only the host can submit a user action. */
import { useEffect, useRef, useState } from "react";
import { InteractionalUI, type IUIAction } from "@downcity/ui/iui";
import type { BlockViewMessageComponentProps } from "@downcity/city/block/react";
import type { JsonObject } from "@downcity/type";
import { resolve_ui_resource } from "./UIMedia.js";

type IUIMessageProps = {
  /** Session-bound persistence and submission capabilities. */
  host: BlockViewMessageComponentProps;
  /** Stable across preview, saved message, and BayBar. */
  identity: string;
  /** Decoded IUI input; never inferred from ordinary Markdown. */
  source: string;
};

export function IUIMessage({ host, identity, source }: IUIMessageProps) {
  const { part, preview, read_state, save_state, resource_failure } = host;
  const reported = useRef(new Set<string>());
  function resolve_image(image: string) {
    return resolve_ui_resource(image, host.resolve_resource) || null;
  }
  // The SDK reports the original declaration, never the resolved Desktop URL or form values.
  function on_image_error(image: string) {
    if (preview || !resource_failure || reported.current.has(image)) return;
    reported.current.add(image);
    void resource_failure({ source: image, values: {} }).catch(() => reported.current.delete(image));
  }
  function read() {
    const saved = read_state();
    return saved?.view_part_id === part.part_id ? saved : null;
  }
  const [initial] = useState(() => preview ? undefined : read()?.values as JsonObject | undefined);
  const values = useRef<JsonObject>(initial ?? {});
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  function save(pending = read()?.pending_action ?? null) {
    clearTimeout(timer.current);
    timer.current = undefined;
    if (preview) return;
    const state = { view_part_id: part.part_id, values: values.current, pending_action: pending };
    if (new TextEncoder().encode(JSON.stringify(state)).length > 64 * 1024) state.values = {};
    save_state(state);
  }
  useEffect(() => () => { if (timer.current) save(); }, [part.part_id, preview]);
  function remember(next: Record<string, unknown>) {
    if (preview) return;
    values.current = next as JsonObject;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => save(), 180);
  }
  async function submit({ label, data }: IUIAction) {
    if (preview) throw Error("Unpublished view");
    const payload = { context: data as JsonObject };
    const previous = read()?.pending_action as JsonObject | null;
    const retry = previous?.label === label && JSON.stringify(previous.payload) === JSON.stringify(payload);
    const request_id = retry && typeof previous.request_id === "string" ? previous.request_id : crypto.randomUUID();
    const action = { label, intent: label, request_id, payload };
    save(action);
    await host.submit_action(action);
    if ((read()?.pending_action as JsonObject | null)?.request_id === request_id) save(null);
  }
  return <InteractionalUI session_key={identity} source={source} streaming={preview} initial_state={initial}
    resolve_image={preview ? undefined : resolve_image} on_image_error={preview ? undefined : on_image_error}
    on_render_error={preview || part.source_tool_call_id || !resource_failure ? undefined : render_failure => {
      void resource_failure({ render_failure }).catch(() => undefined);
    }}
    on_button_action={preview || !host.activate_button ? undefined : action => host.activate_button!({ ...action })}
    on_state_change={remember} on_action={preview ? undefined : submit} fallback={part.fallback_text} />;
}
