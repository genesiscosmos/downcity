/** 共享协议交互表单的展示和提交属性。 */
import type { ReactNode } from "react";
import type { RespondSessionInteractionInput, SessionAgentInteraction, SessionInteractionQuestion } from "@downcity/type";
import type { ChatControlMessages } from "./chat-controls";
/** 表单的展示上下文；只影响排版和重复标题，不改变 canonical 交互行为。 */
export interface InteractionPresentation {
  /** chat 保留聊天与状态面板布局；input 使用 Inbox 独立表单的间距和标准操作区。 */
  presentation?: "chat" | "input";
  /** 宿主已经展示的标题；表单省略相同标题时仍关联该标题供辅助技术读取。 */
  external_heading?: {
    /** 宿主标题元素的稳定 DOM 标识。 */
    title_id: string;
    /** 宿主已显示的标题文字，用于判断当前问题是否需要单独展示。 */
    title: string;
  };
}


/** 完整交互表单，既可展示待处理表单，也可只读展示结果。 */
export interface AgentInteractionProps extends InteractionPresentation, ChatControlMessages {
  /** 宿主解析的真实 Agent 身份标签，显示在审批标题旁；不从请求载荷推断头像。 */ approval_identity?: ReactNode;
  /** canonical 交互快照。 */ part: SessionAgentInteraction;
  /** 私密问题通过额外标记交给宿主选择提交入口。 */ respond(input: RespondSessionInteractionInput, private_question?: boolean): Promise<void>;
  /** 暂时不可响应时禁用表单但保留本地输入；不改变 canonical 生命周期。 */ disabled?: boolean;
  /** 强制显示结果摘要，不呈现编辑表单。 */ read_only?: boolean;
  /** 成功提交后原位显示安全的响应回执，直到 canonical 终态到达；默认由待处理区移除。 */ retain_result?: boolean;
  /** 普通问题的输入提示；私密输入不使用该提示。 */ answer_placeholder?: string;
}

/** 单个问题的可控输入字段。 */
export interface QuestionFieldProps {
  /** Use the input density when rendered in the standalone Inbox form. */
  presentation?: InteractionPresentation["presentation"];
  /** 普通文字提示，不用于私密字段。 */ placeholder?: string;
  /** 共享问题定义。 */ question: SessionInteractionQuestion;
  /** 当前回答，多选使用数组。 */ value?: string | string[];
  /** 提交期间禁止修改。 */ disabled: boolean;
  /** 对应问题提示的 DOM 标识。 */ labelled_by: string;
  /** 向表单拥有者回传回答。 */ set_value(value: string | string[]): void;
}

/** 审批与提问共用操作区；说明状态由当前交互持有。 */
export interface InteractionFooterProps {
  /** 未提供时隐藏说明入口，私密问题不接受备注。 */ note?: string;
  /** 更新当前交互的补充说明。 */ set_note(value: string): void;
  /** 提交时禁止编辑。 */ disabled: boolean;
  /** 提交错误，空字符串时不占位。 */ error: string;
  /** 翻页和提交，或审批操作。 */ children: ReactNode;
}
