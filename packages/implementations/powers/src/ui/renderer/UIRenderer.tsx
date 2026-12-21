/** OpenUI 消息运行时：稳定实例、原生组件库、受限动作和本地状态恢复。 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Renderer, type ActionEvent } from "@openuidev/react-lang";
import type { OpenUIError } from "@openuidev/lang-core";
import type { PowerViewMessageComponentProps, PowerRendererDefinition } from "@downcity/city/power/react";
import { read_ui_action, type JsonObject, type JsonValue, type UIActionSubmission } from "@downcity/type";
import { UIActivationContext, explicit_ui_step, type UIActivation } from "./UIActions.js";
import { UIResourceObserver } from "./UIResourceObserver.js";
import { UIResourceContext } from "./UIMedia.js";
import { UIMarkdownContext } from "./UIMarkdown.js";
import { IUIMessage } from "./IUIMessage.js";
import { read_iui_content, read_ui_content } from "../ViewProtocol.js";
import { UI_LIBRARY } from "./UILibrary.js";
import { UIInteractionContext } from "./UIInteraction.js";
import { parse_ui_content } from "../OpenUICatalog.js";
import { preview_ui_tool } from "./UIPreview.js";
import { UI_ACTIVITY_RENDERER } from "@/builtin/renderer/BuiltinActivity.js";
import type { UIViewProps } from "../types/UI.js";

/** 校验协议版本，旧 json-render 历史交给宿主文字回退。 */
function UIViewMessage(props: PowerViewMessageComponentProps) {
  const source = read_iui_content(props.part);
  if (source !== undefined) {
    if (props.session_id === "static-export") return <>{props.part.fallback_text}</>;
    const identity = JSON.stringify([props.session_id, props.message_id, props.part.source_tool_call_id ?? props.part.part_id]);
    return <IUIMessage key={identity} host={props} identity={identity} source={source} />;
  }
  const content = read_ui_content(props.part);
  if (content === undefined) throw new Error("Unsupported UI version; this message requires OpenUI v2");
  return <UIView {...props} content={content} streaming={Boolean(props.preview)} />;
}

/** Renderer 身份与来源绑定；文本增量不会重挂载组件或覆盖用户状态。 */
function UIView(props: UIViewProps) {
  const { content, streaming } = props;
  const [saved_state] = useState(() => { const saved = props.read_state(); return saved?.view_part_id === props.part.part_id ? saved : null; });
  const [initial_state] = useState(() => saved_state?.values && typeof saved_state.values === "object" ? saved_state.values as JsonObject : {});
  const [initial_submission] = useState(() => read_ui_action({ type: "data", data_type: "ui_action", data: saved_state?.pending_action ? { ...saved_state.pending_action as JsonObject, schema_version: 1, source_message_id: props.message_id, source_part_id: props.part.part_id } : null }));
  const [error, set_error] = useState(initial_submission ? "上次操作尚未确认接收，可重试原操作。" : "");
  const [pending, set_pending] = useState(false);
  const pending_ref = useRef(false);
  const activation = useRef<UIActivation>({ label: "", actions: [] });
  const failed_submission = useRef<UIActionSubmission | null>(initial_submission ? { request_id: initial_submission.request_id, label: initial_submission.label, intent: initial_submission.intent, payload: initial_submission.payload } : null);
  const record_activation = useCallback((value: UIActivation) => { activation.current = value; }, []);
  const latest = useRef(props);
  latest.current = props;
  const values = useRef<JsonObject>(initial_state);
  const [resource_values, set_resource_values] = useState<JsonObject>(initial_state);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const save = useCallback(() => {
    const current = latest.current;
    if (current.streaming) return;
    const state: JsonObject = { view_part_id: current.part.part_id, values: values.current, pending_action: failed_submission.current ? JSON.parse(JSON.stringify(failed_submission.current)) : null };
    // 重试身份优先于可恢复的本地视图值；大界面仍遵守宿主缓存预算。
    if (new TextEncoder().encode(JSON.stringify(state)).byteLength > 64 * 1024) state.values = {};
    current.save_state(state);
  }, []);
  useEffect(() => () => { clearTimeout(timer.current); save(); }, [save]);
  const on_state_update = useCallback((state: Record<string, unknown>) => {
    values.current = JSON.parse(JSON.stringify(state)) as JsonObject;
    set_resource_values(values.current);
    clearTimeout(timer.current);
    timer.current = setTimeout(save, 250);
  }, [save]);
  /** 失败快照与幂等身份保留给显式重试；回执仅说明持久接收。 */
  const submit_snapshot = useCallback((submission: UIActionSubmission) => {
    if (latest.current.streaming || pending_ref.current) return;
    pending_ref.current = true;
    failed_submission.current = submission;
    save();
    set_pending(true); set_error("");
    void latest.current.submit_action(submission)
      .then(() => { failed_submission.current = null; save(); })
      .catch((reason) => set_error(reason instanceof Error ? reason.message : String(reason)))
      .finally(() => { pending_ref.current = false; set_pending(false); });
  }, [save]);
  const on_action = useCallback((event: ActionEvent) => {
    if (latest.current.streaming || pending_ref.current) return;
    const intent = event.humanFriendlyMessage?.trim() ?? "";
    const step = explicit_ui_step(activation.current.actions, event.humanFriendlyMessage ?? "");
    if (event.type !== "continue_conversation" || !step || !activation.current.label) { set_error("An explicit @ToAssistant action and control label are required"); return; }
    const payload = JSON.parse(JSON.stringify({
      ...(step.context === undefined ? {} : { context: step.context as JsonValue }),
      // 固定版 formState 含 store/字段包装且遗漏绑定值；只使用实际挂载表单的字段快照。
      ...(activation.current.form_values ? { form_values: activation.current.form_values } : {}),
    }));
    if (new TextEncoder().encode(JSON.stringify(payload)).byteLength > 16 * 1024) { set_error("Parameters exceed 16 KiB"); return; }
    submit_snapshot({ request_id: crypto.randomUUID(), label: activation.current.label, intent, payload });
  }, [submit_snapshot]);
  const on_error = useCallback((errors: OpenUIError[]) => {
    const failure = errors.filter((item) => item.severity !== "warning");
    if (failure.length) set_error(failure.slice(0, 3).map((item) => item.message).join("; "));
  }, []);
  // 正式内容必须完整校验；预览只接收已通过局部检查的前缀。
  useMemo(() => parse_ui_content(content, !streaming), [content, streaming]);
  return <section className="downcity-openui" aria-busy={streaming || pending}>
    {streaming && <p className="text-xs text-muted-foreground" role="status">正在生成可视化…</p>}
    {/* disabled 只冻结表单操作；inert 会连正文选择与辅助技术访问一起禁用。 */}
    <UIResourceObserver content={content} values={resource_values} host={props}>
    <fieldset disabled={streaming || pending} className="downcity-ui-power-controls">
      <UIInteractionContext.Provider value={streaming || pending}>
      <UIActivationContext.Provider value={record_activation}>
        <UIResourceContext.Provider value={props.resolve_resource}><UIMarkdownContext.Provider value={props.render_markdown}>
          {/* 上游交互控件同样消费 isStreaming；提交等待期间也统一冻结本地动作。 */}
          <Renderer library={UI_LIBRARY} response={content} isStreaming={streaming || pending} initialState={initial_state} onStateUpdate={on_state_update} onAction={on_action} onError={on_error} />
        </UIMarkdownContext.Provider></UIResourceContext.Provider>
      </UIActivationContext.Provider>
      </UIInteractionContext.Provider>
    </fieldset>
    </UIResourceObserver>
    {error && <p className="text-xs text-destructive" role="alert">{error}</p>}
    {error && failed_submission.current && <button type="button" disabled={pending || streaming} className="text-xs text-muted-foreground underline outline-none focus:outline-none" onClick={() => { if (failed_submission.current) submit_snapshot(failed_submission.current); }}>重试接收</button>}
  </section>;
}

/** 消息与预览共享同一组件和目录。 */
export const UI_POWER_RENDERER: PowerRendererDefinition = { activity: UI_ACTIVITY_RENDERER, view: UIViewMessage, preview: preview_ui_tool };
