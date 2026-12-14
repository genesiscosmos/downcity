/**
 * City 构造时借用的环境能力。它们是普通参数，不引入第二个运行时。
 * 文件存储交给 City 释放，Session 集合交给对应 Agent 释放，共享数据库由宿主关闭。
 */
import type { SessionStore } from "@downcity/agent";
import type { StorageProvider, WorkspaceRuntime } from "@downcity/type/workspace";
import type { LocalUser } from "../../local/types/LocalUser.js";

/** 资料端口只管理本 City 的单一使用者，禁止通过更新修改身份。 */
export interface CityUserProfile {
  /** 读取当前资料；首次读取允许建立默认资料。 */
  read(): Promise<LocalUser>;
  /** 原子修改当前使用者的显示名称，返回提交后的完整资料。 */
  update(display_name: string): Promise<LocalUser>;
}

/** 持久资源只在首次使用时解析；一个 Agent 获得独立的集合租约。 */
export interface CityPersistence {
  /** 按 Agent 稳定标识打开会话集合。宿主负责隔离，连接可在实现内部惰性建立。 */
  readonly sessions?: (agent_id: string) => SessionStore;
  /** 当前 City 的使用者资料。由 City 执行调用方权限校验。 */
  readonly user?: CityUserProfile;
}

/** 宿主可直接展开至 CityOptions 的最小环境选项。 */
export interface CityEnvironment {
  /** 作用域文件与可选记录能力；未指定时使用内存。 */
  readonly storage?: StorageProvider & {
    /** 与既有数据根绑定的资料来源；不依赖本机目录的环境可以省略。 */
    readonly user_profile?: CityUserProfile;
  };
  /** 领域持久化能力，未指定的项目使用当前存储提供的默认实现。 */
  readonly persistence?: CityPersistence;
  /** 为本次加入的 Workspace 选择运行目录和挂载授权；已自行装配的 Workspace 无需提供。 */
  readonly workspace_binding?: (workspace_id: string) => Parameters<NonNullable<WorkspaceRuntime["bind_runtime"]>>[0];
}
