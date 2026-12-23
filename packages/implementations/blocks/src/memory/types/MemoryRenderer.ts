/** Memory 记录界面的宿主依赖与固定范围。 */
import type { BlockMainviewComponentProps } from "@downcity/city/block/react";
import type { BlockJsonObject } from "@downcity/city/block";
import type { MemoryKind, MemoryScopeType } from "./MemoryRecord.js";

/** 同一界面只绑定一个真实管理对象和种类。 */
export interface MemoryRecordsViewProps {
  /** 可信宿主 action gateway。 */
  block: BlockMainviewComponentProps["block"];
  /** 现有主题与共享组件。 */
  ui: BlockMainviewComponentProps["ui"];
  /** 内嵌分类已由宿主页签命名，隐藏集合内重复标题。 */
  readonly embedded?: boolean;
  /** 是否提供记录搜索；Agent 内嵌入口默认开启，主分类列表关闭。 */
  readonly searchable?: boolean;
  /** 数据归属类别。 */
  scope: MemoryScopeType;
  /** 当前视图的内容种类。 */
  kind: MemoryKind;
  /** Agent 私有入口的真实身份。 */
  agent_id?: string;
  /** Workspace 入口的真实项目身份。 */
  workspace_id?: string;
  /** 当前集合的分页和排序参数，主页面由宿主路由持有。 */
  collection?: BlockJsonObject;
  /** 更新当前分类的浏览位置。 */
  on_collection_change?(patch: BlockJsonObject): void;
  /** 将当前查询的总数交给分类选择器，不额外发起计数请求。 */
  on_total?(total: number): void;
  /** 集合滚动位置缓存，只保留界面状态。 */
  scroll_positions?: Map<string, number>;
  /** 返回集合后保留的选中记忆。 */
  selected_memory_id?: string;
  /** 取消创建后释放当前草稿 tab；未提供时保留独立创建入口。 */
  on_cancel_create?(): void;
  /** 新记录提交成功后，导航到已保存的原记录。 */
  on_created?(memory_id: string): void;
  /** 独立资源 tab 可直接打开一条记录。 */
  initial_memory_id?: string;
  /** 独立创建视图的初始编辑状态。 */
  initial_create?: boolean;
}
