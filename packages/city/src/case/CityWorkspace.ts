/**
 * Workspace 应用 facade。资源协议继续只供 Agent/工具使用，Case 存储由 City 端口承担。
 * 与资源集合 City.workspaces 明确区分：宿主通过 City.workspace(id) 取得此应用视图。
 */
import type { WorkspaceRuntime } from "@downcity/type";
import type { CaseRuntime } from "./CaseRuntime.js";
import type { CaseActor } from "./types/Case.js";
import type { CaseCallInput, CaseCallOptions } from "./types/CaseCall.js";
import type { CaseCore } from "./CaseCore.js";
import { case_command } from "./CaseCall.js";

/** 工作项目的应用视图，既不改变 SSH/File/Shell Adapter，也不把 Case 塞入 Agent。 */
export class CityWorkspace {
  constructor(readonly resources: WorkspaceRuntime, private readonly runtime: CaseRuntime) {}
  /** 稳定资源归属。 */
  get id(): string { return this.resources.id; }
  /** 可信本地宿主绑定 Human；此方法不暴露为远程/模型参数。 */
  sessions(user_id = "local") {
    const actor: CaseActor = { kind: "human", id: user_id };
    const workspace_id = this.id;
    return {
      /** 创建 Human 意图根；普通调用自动生成键，跨调用恢复使用可选调用选项。 */
      create: (input: CaseCallInput<Parameters<CaseCore["create"]>[2]>, options?: CaseCallOptions) => {
        this.runtime.assert_open();
        const receipt = this.runtime.core.create(workspace_id, actor, case_command(input, options));
        this.runtime.notify();
        return this.runtime.session(workspace_id, receipt.session_id, actor);
      },
      /** 按稳定 ID 获取已授权 Case 应用对象。 */
      get: (session_id: string) => this.runtime.session(workspace_id, session_id, actor),
      /** 只列当前 Human 有权读取的 Case。 */
      list: () => this.runtime.list(workspace_id, actor),
    };
  }
}
