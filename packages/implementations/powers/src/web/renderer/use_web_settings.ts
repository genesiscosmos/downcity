/** Web 分类页共享表单生命周期：分类切换保留草稿，保存和测试只处理本页，秘密输入不落浏览器存储。 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { PowerMainviewComponentProps } from "@downcity/city/power/react";
import type { PowerJsonObject } from "@downcity/city/power";
import type { WebConfigView, WebConfigTestResult } from "../types/WebPowerConfig.js";
import type { WebPageSnapshot, WebPageSessionsResult, WebProviderCapability } from "../types/WebPage.js";
import { create_web_draft, reconcile_web_draft, web_draft_dirty, web_settings_patch, type WebSettingsDraft, type WebSecretKey } from "./WebSettingsModel.js";

import type { WebSettingsCategory } from "./WebSettingsOptions.js";

/** 受信宿主在导航提交前等待检查；表单只暴露是否允许离开，不传递秘密值。 */
export interface WebRendererOptions {
  /** leaving=false 表示工作区内切分类，只检查提交锁；真正离开时再检查未保存内容。 */
  register_leave_guard?: (guard: (leaving: boolean) => boolean | Promise<boolean>) => () => void;
}

/** 快照与编辑基线分开：正在编辑时只更新已保存状态，不擅自覆盖本轮补丁基线。 */
export function use_web_settings({ power, ui }: Pick<PowerMainviewComponentProps, "power" | "ui">, options: WebRendererOptions, category: WebSettingsCategory) {
  const [snapshot, set_snapshot] = useState<WebPageSnapshot>();
  const [sessions, set_sessions] = useState<WebPageSessionsResult>();
  const [draft, set_draft] = useState<WebSettingsDraft>();
  const current = useRef<{ /** 当前表单原值。 */ draft?: WebSettingsDraft; /** 用户开始修改时的配置基线。 */ baseline?: WebConfigView }>({});
  const [loading, set_loading] = useState(true);
  const [error, set_error] = useState("");
  const [session_error, set_session_error] = useState("");
  const [busy, set_busy] = useState<"save" | WebProviderCapability>();
  const busy_ref = useRef(false);
  const [saving, set_saving] = useState(false);
  const [secret_commits, set_secret_commits] = useState<Partial<Record<WebSecretKey, number>>>({});
  const [test_results, set_test_results] = useState<Partial<Record<WebProviderCapability, WebConfigTestResult>>>({});
  const [revision, set_revision] = useState(0);
  const generation = useRef(0);
  const mounted = useRef(false);
  const confirm = useRef(ui.confirm);
  confirm.current = ui.confirm;
  const is_dirty = () => !!current.current.draft && !!current.current.baseline && web_draft_dirty(current.current.draft, current.current.baseline);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; generation.current++; }; }, []);
  useEffect(() => {
    const request = ++generation.current;
    set_loading(true); set_error("");
    void power.invoke<WebPageSnapshot>("web.snapshot").then((next) => {
      if (request !== generation.current || !mounted.current) return;
      set_snapshot(next);
      if (!is_dirty() && !busy_ref.current) {
        const next_draft = create_web_draft(next.config);
        current.current = { draft: next_draft, baseline: next.config };
        set_draft(next_draft);
      }
    }).catch(() => { if (request === generation.current && mounted.current) set_error("暂时无法读取 Web 配置，请重试。"); })
      .finally(() => { if (request === generation.current && mounted.current) set_loading(false); });
  }, [power, ui.revision, revision]);
  useEffect(() => {
    if (category !== "browser") return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      if (document.hidden) return;
      try {
        const result = await power.invoke<WebPageSessionsResult>("web.sessions");
        if (disposed) return;
        set_sessions(result); set_session_error("");
      } catch { if (!disposed) set_session_error("浏览器会话暂未更新"); }
      finally { if (!disposed) timer = setTimeout(() => void load(), 5000); }
    };
    const visible = () => { if (document.hidden) return; if (timer) clearTimeout(timer); void load(); };
    void load();
    document.addEventListener("visibilitychange", visible);
    return () => { disposed = true; if (timer) clearTimeout(timer); document.removeEventListener("visibilitychange", visible); };
  }, [power, category, ui.revision, revision]);
  useEffect(() => { set_error(""); }, [category]);
  useEffect(() => options.register_leave_guard?.((leaving) => {
    if (busy_ref.current) return false;
    if (!leaving || !is_dirty()) return true;
    return confirm.current({ title: "放弃未保存的 Web 配置？", description: "离开后将清除当前未保存的输入。", action: "放弃并离开" })
      .then((allowed) => allowed && !busy_ref.current);
  }), [options]);
  useEffect(() => {
    const before_unload = (event: BeforeUnloadEvent) => {
      if (!busy_ref.current && !is_dirty()) return;
      event.preventDefault(); event.returnValue = "";
    };
    window.addEventListener("beforeunload", before_unload);
    return () => window.removeEventListener("beforeunload", before_unload);
  }, []);
  const update = (next: WebSettingsDraft) => {
    if (busy_ref.current) return;
    current.current = { ...current.current, draft: next };
    set_draft(next); set_test_results({}); set_error("");
  };
  const execute = async (capability?: WebProviderCapability) => {
    if (busy_ref.current || !current.current.draft || !current.current.baseline) return;
    const pending = web_draft_dirty(current.current.draft, current.current.baseline, category);
    if (!capability && !pending) return;
    busy_ref.current = true; set_busy(capability ?? "save"); set_error("");
    try {
      const patch = web_settings_patch(current.current.draft, current.current.baseline, category);
      if (pending) {
        set_saving(true);
        const saved = await power.invoke<WebConfigView>("web.config.save", patch as unknown as PowerJsonObject);
        if (!mounted.current) return;
        generation.current++;
        const next = reconcile_web_draft(current.current.draft, current.current.baseline, saved, category);
        current.current = next;
        set_saving(false);
        set_secret_commits((previous) => {
          const revisions = { ...previous };
          for (const key of Object.keys(next.draft.secrets) as WebSecretKey[]) {
            if (Object.hasOwn(patch, key) || Object.hasOwn(patch, `clear_${key}`)) revisions[key] = (previous[key] ?? 0) + 1;
          }
          return revisions;
        });
        const pending_status = { provider: "", available: false, note: "配置已保存，状态更新中" };
        set_draft(next.draft); set_snapshot((previous) => previous ? { ...previous, config: saved, search: pending_status, document: pending_status, browser: pending_status } : previous); set_test_results({});
        ui.toast({ type: "success", message: "Web 配置已保存" });
      }
      if (capability) {
        try {
          const result = await power.invoke<WebConfigTestResult>("web.config.test", { capability });
          if (mounted.current) set_test_results((previous) => ({ ...previous, [capability]: result }));
        } catch { if (mounted.current) set_test_results((previous) => ({ ...previous, [capability]: { success: false, message: "连接测试失败，请重试。" } })); }
      }
      if (mounted.current) ui.invalidate();
    } catch (reason) {
      // 只显示本地校验错误；网关异常可能带有提交 payload，固定文案避免回显凭据。
      if (mounted.current) set_error(reason instanceof Error && /需为|请选择有效服务商/.test(reason.message) ? reason.message : "未能保存 Web 配置，请重试。输入仍保留在当前页面。");
    } finally {
      busy_ref.current = false;
      if (mounted.current) { set_busy(undefined); set_saving(false); set_loading(false); }
    }
  };
  const refresh = useCallback(() => set_revision((value) => value + 1), []);
  return { snapshot, sessions, session_error, draft, update, loading, error, busy, saving, secret_commits, dirty: !!draft && !!current.current.baseline && web_draft_dirty(draft, current.current.baseline, category), test_results, save: () => execute(), test: (capability: WebProviderCapability) => execute(capability), refresh };
}
