/** canonical Session 正文的窄读取协议；不投影工具、附件、context 或模型输出字段。 */

/** 单个可追溯正文片段；偏移统一采用 JavaScript UTF-16 单元。 */
export interface SessionText {
  /** 正文所属 canonical Session。 */
  session_id: string;
  /** 原消息的稳定身份。 */
  message_id: string;
  /** 原消息在 Session 中的顺序。 */
  message_sequence: number;
  /** 原消息所属 Turn，供当前输入的精确定位。 */
  turn_id: string;
  /** 原 Part 的稳定身份；Input 的子文本仍保留其父 Part 身份。 */
  part_id: string;
  /** 原 Part 在消息内的稳定顺序。 */
  part_sequence: number;
  /** 普通正文为 text，Input 子文本为 content.<index>.text。 */
  field: string;
  /** 宿主按 Message.meta 或 Input.meta 确认的来源身份。 */
  role: "user" | "agent";
  /** 本次返回的连续原文，不拼接不同字段。 */
  text: string;
  /** 返回片段在字段中的 UTF-16 起点，包含。 */
  start_offset: number;
  /** 返回片段在字段中的 UTF-16 终点，不包含。 */
  end_offset: number;
}

/** 精确来源选择；角色和身份不由调用方提供。 */
export interface SessionTextRead {
  /** 当前 Session 内的原消息身份。 */
  message_id: string;
  /** 多个正文 Part 时必须明确选择的 Part 身份。 */
  part_id?: string;
  /** 多个 Input 子文本时必须明确选择的正文字段。 */
  field?: string;
  /** 连续匹配的摘录，与数值范围互斥。 */
  excerpt?: string;
  /** UTF-16 起点，必须与 end_offset 一起提供。 */
  start_offset?: number;
  /** UTF-16 终点，必须落在完整 Unicode 字符边界。 */
  end_offset?: number;
  /** 实际返回正文的 UTF-8 字节上限，最大 1 MiB。 */
  max_bytes?: number;
}

/** SQLite 内部正文定位投影，不包含完整正文或 Part JSON。 */
export interface SessionTextRow {
  /** 原消息稳定身份。 */
  message_id: string;
  /** 原消息在 Session 中的顺序。 */
  message_sequence: number;
  /** 原消息所属 Turn。 */
  turn_id: string;
  /** 正文所属 Part 稳定身份。 */
  part_id: string;
  /** 正文所属 Part 顺序。 */
  part_sequence: number;
  /** Input 子文本数组下标；普通正文为 -1。 */
  content_index: number;
  /** 获准读取的正文路径。 */
  field: string;
  /** 根据存储记账生成的可信身份。 */
  role: "user" | "agent";
  /** 正文字段的 UTF-8 字节数，用于在装载前拒绝超限整段。 */
  text_bytes: number;
}

/** 固定窗口中的一个消息水位；后续追加不会扩大捕获范围。 */
export interface SessionTextBoundary {
  /** 窗口消息的稳定身份。 */
  message_id: string;
  /** 窗口消息的原始顺序，用于防止截断后身份漂移。 */
  sequence: number;
  /** 窗口创建时的消息版本；User 正文更新后拒绝继续旧窗口。 */
  revision: number;
  /** Agent 正文的不可变前缀水位；User 消息使用完整 Part 水位。 */
  stable_part_sequence: number;
  /** 初次读取时最后一个正文或已接收 Input 的水位，不纳入后续追加。 */
  through_part_sequence: number;
}

/** 正文分页位置，固定消息窗口并允许在长字段中继续。 */
export interface SessionTextCursor {
  /** 游标所属 Session，不能跨会话复用。 */
  session_id: string;
  /** 初次读取时固定的有界消息及稳定 Part 水位，最多 100 条。 */
  window: SessionTextBoundary[];
  /** 当前窗口消息下标。 */
  message_index: number;
  /** 当前消息内已到达的 Part 顺序。 */
  part_sequence: number;
  /** 普通正文为 -1，Input 为 content 数组下标。 */
  content_index: number;
  /** 字段 UTF-8 字节偏移，始终落在完整字符边界，供 SQLite BLOB 范围续读。 */
  byte_offset: number;
  /** 同一字段内部对应的 UTF-16 偏移，作为来源范围输出。 */
  text_offset: number;
}

/** 首次窗口选择或后续分页；工具内容不参与任何正文预算。 */
export interface SessionTextPageInput {
  /** 首次读取最多选择最近多少条消息，默认 30，最大 100。 */
  max_messages?: number;
  /** 可选的固定 Turn；用于 Agreement 精确查询当前真实用户输入。 */
  turn_id?: string;
  /** 仅返回宿主认证的用户正文，用于 Agreement 证据捕获。 */
  user_only?: boolean;
  /** 每页实际返回的 UTF-8 正文字节上限，默认 64 KiB，最大 1 MiB。 */
  max_bytes?: number;
  /** 每页片段数上限，默认 100，最大 100。 */
  limit?: number;
  /** 上一页的固定窗口与正文位置；省略时建立窗口。 */
  cursor?: SessionTextCursor;
}

/** 有界正文页；完整与否必须通过 next_cursor 显式判定。 */
export interface SessionTextPage {
  /** 依原消息、Part、字段顺序排列的原文片段。 */
  items: SessionText[];
  /** items 中正文实际占用的 UTF-8 字节数。 */
  bytes: number;
  /** 固定窗口的消息与稳定 Part 水位，空窗口返回空数组。 */
  window: SessionTextBoundary[];
  /** 仍有正文时返回精确续读位置，不能把有游标的页当作完整窗口。 */
  next_cursor?: SessionTextCursor;
}
