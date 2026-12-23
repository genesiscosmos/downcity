/** Web 单页表单：所有能力共享提交锁和编辑基线；测试只针对指定能力，凭据只保留在内存中。 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { BlockMainviewComponentProps } from "@downcity/city/block/react";
import type { WebConfigView, WebConfigTestResult } from "../types/WebBlockConfig.js";
import type { WebPageSnapshot, WebPageSessionsResult, WebProviderCapability } from "../types/WebPage.js";
import { create_web_draft, pending_web_secrets, web_draft_dirty, web_settings_patch, type WebSettingsDraft, type WebSecretKey } from "./WebSettingsModel.js";

/** 受信宿主在导航提交前等待检查；表单只暴露是否允许离开，不传递秘密值。 */
export interface WebRendererOptions {
  /** 宿主离开联网工作区前，检查提交锁与整页未保存输入。 */
  register_leave_guard?: (guard: () => boolean | Promise<boolean>) => () => void;
}

/** 快照与编辑基线分开：正在编辑时只更新已保存状态，不擅自覆盖本轮补丁基线。 */
export function use_web_settings({ block, ui }: Pick<BlockMainviewComponentProps, "block" | "ui">, options: WebRendererOptions) {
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
    void block.invoke<WebPageSnapshot>("web.snapshot").then((next) => {
      if (request !== generation.current || !mounted.current) return;
      set_snapshot(next);
      if (!is_dirty() && !busy_ref.current) {
        const next_draft = create_web_draft(next.config);
        current.current = { draft: next_draft, baseline: next.config };
        set_draft(next_draft);
      }
    }).catch(() => { if (request === generation.current && mounted.current) set_error("暂时无法读取 Web 配置，请重试。"); })
      .finally(() => { if (request === generation.current && mounted.current) set_loading(false); });
  }, [block, ui.revision, revision]);
  // 只跟踪已保存的浏览器服务商，草稿中的切换不改变会话来源。
  const browser_provider = snapshot?.config.browser_provider;
  useEffect(() => {
    set_sessions(undefined);
    set_session_error("");
  }, [browser_provider]);
  useEffect(() => {
    if (!browser_provider || browser_provider === "disabled") return;
    let disposed = false;
    let reading = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      if (document.hidden || reading) return;
      reading = true;
      try {
        const result = await block.invoke<WebPageSessionsResult>("web.sessions");
        if (disposed) return;
        set_sessions(result); set_session_error("");
      } catch { if (!disposed) set_session_error("浏览器会话暂未更新"); }
      finally {
        reading = false;
        if (!disposed && !document.hidden) timer = setTimeout(load, 5000);
      }
    };
    const visible = () => { if (timer) clearTimeout(timer); void load(); };
    void load();
    document.addEventListener("visibilitychange", visible);
    return () => { disposed = true; if (timer) clearTimeout(timer); document.removeEventListener("visibilitychange", visible); };
  }, [block, browser_provider, ui.revision, revision]);
  useEffect(() => options.register_leave_guard?.(() => {
    if (busy_ref.current) return false;
    if (!is_dirty()) return true;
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
    const { draft: editing, baseline } = current.current;
    if (busy_ref.current || !editing || !baseline || loading) return;
    if (capability && !editing.capabilities[capability].enabled) return;
    const pending = web_draft_dirty(editing, baseline);
    if (!capability && !pending) return;
    let patch;
    try {
      if (pending) patch = web_settings_patch(editing, baseline);
    } catch (reason) {
      set_error(reason instanceof Error ? reason.message : "请检查 Web 配置。");
      return;
    }
    busy_ref.current = true; set_busy(capability ?? "save"); set_error("");
    try {
      if (patch) {
        set_saving(true);
        const saved = await block.invoke<WebConfigView>("web.config.save", { ...patch });
        if (!mounted.current) return;
        generation.current++;
        const next = create_web_draft(saved);
        current.current = { draft: next, baseline: saved };
        set_saving(false);
        const committed = pending_web_secrets(editing);
        set_secret_commits((previous) => {
          const revisions = { ...previous };
          for (const key of committed) revisions[key] = (previous[key] ?? 0) + 1;
          return revisions;
        });
        set_draft(next);
        set_snapshot((previous) => previous ? { ...previous, config: saved, warnings: [] } : previous);
        set_test_results({});
        ui.toast({ type: "success", message: "Web 配置已保存" });
      }
      if (capability) {
        try {
          const result = await block.invoke<WebConfigTestResult>("web.config.test", { capability });
          if (mounted.current) set_test_results((previous) => ({ ...previous, [capability]: result }));
        } catch { if (mounted.current) set_test_results((previous) => ({ ...previous, [capability]: { success: false, message: "连接测试失败，请重试。" } })); }
      }
      if (mounted.current) ui.invalidate();
    } catch {
      // 网关异常可能带有提交内容，固定文案避免回显凭据。
      if (mounted.current) set_error("未能保存 Web 配置，请重试。输入仍保留在当前页面。");
    } finally {
      busy_ref.current = false;
      if (mounted.current) { set_busy(undefined); set_saving(false); set_loading(false); }
    }
  };
  const refresh = useCallback(() => set_revision((value) => value + 1), []);
  return { snapshot, sessions, session_error, draft, update, loading, error, busy, saving, secret_commits,
    dirty: is_dirty(), test_results, save: () => execute(), test: (capability: WebProviderCapability) => execute(capability), refresh };
}
