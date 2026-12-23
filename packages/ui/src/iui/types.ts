/** Serializable IUI contract. Callback closures never travel through the Worker channel. */
import type { ComponentName } from './catalog';

/** 已发布按钮的静态声明。宿主决定可调用的动作及其授权方式。 */
export type IUIButtonAction = {
  /** 用户点击时看到的完整按钮文本。 */
  label: string;
  /** 由宿主注册的能力标识。 */
  power: string;
  /** 对应能力内的动作名。 */
  action: string;
  /** 静态文本参数，不能从表单、表达式或本地状态拼接。 */
  input: Record<string, string>;
};

export type IUIAction = {
  /** Visible intent declared on the activated Submit control. */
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
