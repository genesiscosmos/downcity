/** Serializable IUI contract. Callback closures never travel through the Worker channel. */
import type { ComponentName } from './catalog';

/** 按钮只传递可序列化的静态 JSON，不携带事件回调或视图状态引用。 */
export type IUIButtonValue = string | number | boolean | null | IUIButtonValue[] | {
  /** 静态对象字段，递归遵守相同的 JSON 约束。 */
  [key: string]: IUIButtonValue;
};

/** 已发布按钮的静态声明。宿主决定可调用的动作及其授权方式。 */
export type IUIButtonAction = {
  /** 用户点击时看到的完整按钮文本。 */
  label: string;
  /** 正式消息指定的 Block 注册名。 */
  block: string;
  /** 该 Block 公开的 Action 名称。 */
  action: string;
  /** 编译时固定的完整参数对象，由宿主按 Action 的参数定义校验。 */
  input: Record<string, IUIButtonValue>;
};

export type IUIAction = {
  /** Visible intent declared on the activated submit button. */
  label: string;
  /** Explicit JSON fields supplied by this control, excluding other local state. */
  data: Record<string, unknown>;
};

/** A single table edit stays attached to its row even when it moves. */
export type CellEdit = {
  /** Stable document-defined row identifier, independent of row position. */
  id: string;
  /** Zero-based position within the declared column list. */
  column: number;
  /** Current text of the cell, including an empty string when cleared. */
  value: string;
};

/** Controls report normalized JSON only, never DOM events. */
export type ControlValue = number | boolean | string | string[] | CellEdit;
export type Command = {
  /** Cumulative Markdown, JS and JSX for one response. */
  source: string;
  /** Accept incomplete trailing syntax only in preview. */
  streaming: boolean;
  /** Restored values passed once when creating a realm. */
  initial?: Record<string, unknown>;
} | {
  /** Path of the control in the last displayed frame. */
  id: string;
  /** Only normalized control values are passed to model callbacks. */
  value?: ControlValue;
};

/** Closed diagnostics only. Guest exception messages never cross the Worker boundary. */
export type RenderFailure = 'duplicate_key' | 'invalid_frame';
/** A waiting acknowledgement leaves the last validated frame and its bindings live. */
export type WorkerReply = Frame | 'waiting' | 'unchanged' | RenderFailure | null;

export type ViewNode = {
  /** Identity for rendering and event dispatch. */
  id: string;
  /** Registered component; never a DOM tag. */
  tag: ComponentName | 'Markdown' | 'Invalid';
  /** Validated attributes; the adapter explicitly maps individual fields. */
  props: Record<string, unknown>;
  /** Nested nodes or escaped text. */
  children: Tree;
};
export type Tree = (ViewNode | string)[];
export type Frame = {
  /** A rejected component was replaced by a host-owned placeholder. */
  incomplete?: boolean;
  /** Validated root list. */
  tree: Tree;
  /** JSON-only state for this document. */
  values: Record<string, unknown>;
};
