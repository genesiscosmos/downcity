/**
 * 后台 Input 的独立只读展示协议。describe 可隐藏内部事件；detail 在展开时挂载。
 * 宿主提供安全正文和附件阅读端口，不注入执行网关，不改变 canonical 输入。
 */
import type { ComponentType, ReactNode } from "react";
import type { SessionAgentInputPart, SessionModelUserContent } from "@downcity/type";
import type { BlockActivityDescription } from "./BlockActivityRenderer.js";

/** 轻量投影只读取事件快照与当前语言。 */
export interface BlockInputProps {
  /** 完整 canonical 事件；嵌套内容同样只读。 */
  readonly input: Readonly<SessionAgentInputPart>;
  /** 当前界面语言；切换时重新投影，不重新执行业务。 */
  readonly locale: string;
}

/** 正文端口只在展开后注入，不授予新的资源访问权限。 */
export interface BlockInputDetailProps extends BlockInputProps {
  /** 通过宿主现有安全 Markdown 组件显示有界可读正文。 */
  readonly render_text: (text: string) => ReactNode;
  /** 通过宿主现有附件组件显示已持久化的文件。 */
  readonly render_file: (file: Extract<SessionModelUserContent, { type: "file" }>) => ReactNode;
}

/** 技能文件身份；宿主按所属 Agent 重新发现文件，不直接读取事件提供的路径。 */
export interface BlockInputFile {
  /** 资源领域，目前仅支持允许发现的 Skill。 */
  readonly kind: "skill";
  /** Skill 发现器生成的稳定标识。 */
  readonly skill_id: string;
  /** 入口显示的技能名。 */
  readonly label: string;
  /** 生产时的 SKILL.md 路径，用于核对与展示，不是读取权限。 */
  readonly path: string;
}

/** Input 行的受控文件入口。 */
export interface BlockInputDescription extends BlockActivityDescription {
  /** 宿主必须按当前可信 Agent 及资源标识校验的文件。 */
  readonly file?: BlockInputFile;
}

/** 所属 Block 自己决定业务事件是否可见及其详情。 */
export interface BlockInputRenderer {
  /** 轻量纯函数；返回 null 表示该事件不占用户消息。 */
  readonly describe: (props: BlockInputProps) => BlockInputDescription | null;
  /** 按需正文；收起即卸载，不能自动执行业务操作。 */
  readonly detail?: ComponentType<BlockInputDetailProps>;
}
