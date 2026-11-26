/** Task 与 Memory 共用的模型配置管理投影；不携带连接凭据。 */
import type { CityModelDescriptor, ModelReference } from "@downcity/type";

/** 一次执行或显式配置持有的非秘密模型身份。 */
export interface PowerModelBinding {
  /** 完整模型引用，包含来源及原始模型标识。 */
  model: ModelReference;
  /** 与来源账户身份绑定的不透明标识，不包含凭据。 */
  binding_id: string;
}

/** 仅供共享选择器展示的 Town 文本模型。 */
export interface PowerModelOption extends Pick<CityModelDescriptor, "id" | "name" | "description" | "modalities" | "tags"> {
  /** Town 中的结构化模型引用。 */
  model: ModelReference;
  /** 用于展示来源，不参与引用比较。 */
  source_name: string;
  /** 非秘密身份绑定；保存时必须与当前 Town 目录匹配。 */
  binding_id: string;
}
/** 模型配置和目录的单次管理快照。 */
export interface PowerModelSnapshot {
  /** 缺省表示跟随执行 Agent；不可用的显式引用仍保留。 */
  model?: ModelReference;
  /** 显式模型持久保存的身份绑定。 */
  binding_id?: string;
  /** 当前显式引用是否可用且身份匹配；跟随 Agent 时为 true。 */
  available: boolean;
  /** 当前可选择的 Town 文本模型，不含凭据。 */
  models: PowerModelOption[];
}
