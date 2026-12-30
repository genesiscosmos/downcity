/** 模型控件展示协议；价格、推理与能力字段复用共享 City 目录类型。 */
import type { ModelReference } from "@downcity/type";
import type { CityModelDescriptor } from "@downcity/type";
import type { ReactNode } from "react";
import type { ChatControlMessages } from "./chat-controls";

/** 宿主模型目录的轻量投影；保留目录中的结构化 model 与原始 id。 */
export interface ModelSummary extends Pick<CityModelDescriptor, "name" | "description" | "modalities" | "context_window" | "tags" | "reasoning"> {
  /** 宿主执行模型请求时使用的结构化引用。 */ model: ModelReference;
  /** 一个或多个共享协议价格方案。 */ pricing?: CityModelDescriptor["pricing"];
  /** 稳定来源 ID；同名不同来源永不合并。 */ source_id?: string;
  /** 宿主提供的账户绑定标识，换号后应视作不同详情。 */ binding_id?: string;
  /** 服务端原始模型 ID，仅用于搜索和展示，不用于提交选择。 */ id: string;
  /** 来源展示名，不写入模型名称。 */ source_name?: string;
}
/** 模型与推理设置，只包含菜单真正需要的配置。 */
export interface ModelConfiguration {
  /** 当前模型引用，缺省或 null 表示尚未选择。 */ model?: ModelReference | null;
  /** 当前显式推理档位；省略时由模型使用默认值。 */ reasoning_effort?: string;
}
/** 单个模型每百万 token 的美元单价。 */
export interface ModelPricingPoint {
  /** 图表内部条目键。 */ model_id: string;
  /** 面向用户的模型名称。 */ model_name: string;
  /** 每百万输入 token 的美元价格。 */ input_usd_per_1m: number;
  /** 每百万输出 token 的美元价格。 */ output_usd_per_1m: number;
}
/** 品牌识别图标。 */
export interface LLMModelIconProps {
  /** 原始模型 ID，用于品牌识别。 */ model_id: string;
  /** 名称补充品牌识别。 */ model_name?: string;
  /** 标签补充品牌识别。 */ tags?: readonly string[];
  /** 图标尺寸类名。 */ size_class?: string;
}
/** 宿主提供的显示偏好，控件不访问持久仓储或改变执行绑定。 */
export interface ModelDisplayPreferences {
  /** 用户显式加入常用的模型引用。 */ favorite_models?: readonly ModelReference[];
  /** 按最近成功执行时间排列的模型引用，控件最多展示五个。 */ recent_models?: readonly ModelReference[];
}
/** 与具体模型互斥的用途状态，由宿主提供显示文案与写入行为。 */
/** 表单模型选择器。 */
export interface ModelSelectorProps extends ChatControlMessages, ModelDisplayPreferences {
  /** 当前生效的模型，默认状态下仍可展示其名称与推理档位。 */ selected_model?: ModelReference | null;
  /** 模型名称旁的来源或默认状态提示。 */ trigger_hint?: string;
  /** 宿主写入期间阻止操作。 */ disabled?: boolean;
  /** 重置本层选择的入口。 */ default_option?: ChatModelSelectorProps["inherited_option"];
  /** 收藏变更由宿主持久化。 */ on_toggle_favorite?(model: ModelReference): void;
  /** 当前显式推理档位 ID；省略时使用模型默认值，仅展示当前模型声明支持的档位。 */ reasoning_effort?: string;
  /** 宿主提供的模型目录，表单不限制模型能力。 */ models: readonly ModelSummary[];
  /** 目录是否正在加载。 */ loading?: boolean;
  /** 空目录提示。 */ empty_text?: string;
  /** 尚未选择时的触发器文字。 */ trigger_label?: string;
  /** 提交选择，由宿主保存并处理异常。 */ on_select_model(model: ModelReference): void | Promise<void>;
  /** 可选推理保存回调，支持同步或异步；提供后仅在当前模型声明可用档位时显示强度子菜单。参数为档位 ID，undefined 表示使用模型默认值；宿主负责保存、异常处理及切换模型后的档位重置。 */ on_select_reasoning_effort?(reasoning_effort?: string): void | Promise<void>;
  /** 浮层对齐方向。 */ align?: "start" | "center" | "end";
  /** 浮层优先方向。 */ side?: "top" | "right" | "bottom" | "left";
  /** 触发按钮附加类名。 */ class_name?: string;
  /** 默认使用表单字段；ghost 与设置行的透明 Select 触发器共享按钮样式。 */ trigger_variant?: "field" | "ghost";
  /** 单行高度分别为 24、32、36px。 */ control_size?: "compact" | "default" | "large";
}
/** 聊天模型与推理菜单。 */
export interface ChatModelSelectorProps extends ChatControlMessages, ModelDisplayPreferences {
  on_toggle_favorite?(model: ModelReference): void;
  /** 不提供时仅展示选模列表。未配置默认模型时，先选具体模型再提交。 */
  inherited_option?: {
    /** 宿主的默认模型，独立于会话当前的自定义选择。 */
    default_model?: ModelReference | null;
    /** 宿主提供的默认值描述，包含未配置或不可用状态。 */ default_name?: string;
    /** 默认模型所属对象的头像。 */ avatar?: ReactNode;
    /** 默认选项的名称。 */ label: string;
    /** 描述默认值的来源。 */ hint?: string;
    /** 仅在跟随默认值时选中。 */ selected: boolean;
    /** 临时禁止恢复默认值。 */ disabled?: boolean;
    /** 清除会话独立选择和推理参数。 */ on_select(): void;
  };
  /** 当前实际模型与推理配置。 */ configuration: ModelConfiguration;
  /** 模型目录，聊天自动筛选文字模型。 */ models: readonly ModelSummary[];
  /** 目录加载状态。 */ models_loading: boolean;
  /** 保存模型选择，由宿主处理异常。 */ set_model(model: ModelReference): Promise<void>;
  /** 可选推理保存能力；没有提供时不显示推理菜单。 */ set_reasoning_effort?(reasoning_effort?: string): Promise<void>;
}
/** 可独用的目录搜索与选择列表。 */
export interface ModelOptionsProps extends ChatControlMessages, ModelDisplayPreferences {
  /** 展示候选，不改变宿主数组。 */ models: readonly ModelSummary[];
  /** 当前模型决定目录打开时的来源与排序。 */ selected_model?: ModelReference | null;
  /** 默认值由单独选项标记时，目录仍定位到当前模型，但不标记为显式选择。 */ inherited?: boolean;
  /** 目录是否加载中。 */ loading: boolean;
  /** 选择候选。 */ on_select(model: ModelReference): void | Promise<void>;
  /** 自定义空结果文案。 */ empty_text?: string;
  /** menu 使用聊天目录行；field 使用表单紧凑行，搜索与详情能力保持一致。 */ variant?: "menu" | "field";
}
/** 详情与推理子菜单的入口。 */
export interface SelectorSubmenuProps {
  /** 分类名称。 */ label: string;
  /** 当前显示值。 */ value: string;
  /** 展开内容。 */ children: ReactNode;
}
/** 可独用的推理档位列表。 */
export interface ReasoningOptionsProps extends ChatControlMessages {
  /** 模型声明的可用档位，顺序保持不变。 */ efforts: NonNullable<CityModelDescriptor["reasoning"]>["efforts"];
  /** 当前显式档位；省略表示自动。 */ selected_effort?: string;
  /** 保存选择，undefined 表示自动。 */ on_select(reasoning_effort?: string): Promise<void>;
}
/** SVG 输入输出价格对比图。 */
export interface ModelPricingChartProps extends ChatControlMessages {
  /** 每百万 token 的美元价格数据。 */ data: readonly ModelPricingPoint[];
  /** 数字格式化使用的 locale，默认跟随浏览器。 */ locale?: string;
}

/** 独立模型详情。 */
export interface ModelDetailsProps extends ChatControlMessages {
  /** preview 包含名称与标签；catalog 用于已有标题的详情区域，包含独立的价格区。 */
  variant?: "preview" | "catalog";
  /** 共享目录投影中的模型信息。 */ model: ModelSummary;
}

/** 详情卡内的单个字段。 */
export interface ModelDetailProps {
  /** 面向用户的字段名称。 */ label: string;
  /** 已格式化的字段内容。 */ value: string;
}

/** 一个模型来源的折叠列表。目录只负责查看和收藏，默认值由模型选择器管理。 */
export interface ModelCatalogProps extends ChatControlMessages, Pick<ModelDisplayPreferences, "favorite_models"> {
  /** 来源显示名称。 */ label: string;
  /** 来源图标。 */ leading?: ReactNode;
  /** 来源菜单，独立于展开操作。 */ action?: ReactNode;
  /** 来源不可用或没有模型时替代数量的提示。 */ status?: ReactNode;
  /** 作为主目录时可关闭折叠，始终显示匹配列表。 */ collapsible?: boolean;
  /** 由宿主打开详情；提供时不打开内置对话框。 */ on_open?(model: ModelSummary): void;
  /** 跨来源搜索时展开匹配项，结束后恢复用户的折叠状态。 */ searching?: boolean;
  /** 当前来源下的可见模型。 */ models: readonly ModelSummary[];
  /** 识别品牌用的上游模型名，不影响模型身份。 */ icon_id?(model: ModelSummary): string;
  /** 直接切换收藏，独立于模型详情操作。 */ on_toggle_favorite?(model: ModelReference): void;
  /** 在详情后提供业务操作，例如决策模型验证。 */ render_actions?(model: ModelSummary): ReactNode;
}
