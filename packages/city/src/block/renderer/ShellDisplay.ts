/** Shell 展示前的回显与私密输入过滤。宿主和渲染端共用，不依赖 React。 */
import type { BlockActivityProps } from "../types/BlockActivityRenderer.js";
import { action_id, failure_text, input_args, is_chinese, output_data, text_value } from "./Activity.js";

/** 原始输入可能经私密替换；无法确定回显可公开时隐藏 send 输出。 */
export function private_send(props: BlockActivityProps): boolean {
  if (action_id(props) !== "session_send") return false;
  const input = text_value(input_args(props).input);
  return !input || input.length > 4096 || /\$\{secrets\.|\[redacted\]|\[private\]|<redacted>|\*{3,}/i.test(input);
}

/** 清除终端控制序列与已知 send 回显；私密占位输入无法与实际值比对时隐藏全部原文。 */
export function safe_terminal_text(props: BlockActivityProps, text: string): string {
  if (private_send(props)) return "";
  // 多取一个最大输入长度的余量，先清除完整回显再截断，避免截断处漏出半段输入。
  let output = text.slice(0, 28_096).replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "");
  if (action_id(props) === "session_send") {
    const input = text_value(input_args(props).input).trim();
    // 逐行处理 PTY 的 CRLF 回显；同时移除不带换行的整段已知输入。
    for (const fragment of [input, ...input.split(/\r?\n/)].filter(Boolean)) {
      output = output.split(fragment).join(is_chinese(props.locale) ? "[输入已隐藏]" : "[input hidden]");
    }
  }
  return output.slice(0, 24_000);
}

/** 宿主在跨进程前复用相同的回显保护；不向展示端发送真实 stdin。 */
export function shell_send_display(tool: BlockActivityProps["tool"]) {
  const props = { tool, locale: "en" };
  const output = safe_terminal_text(props, text_value(output_data(props).output));
  const error = safe_terminal_text(props, failure_text(props));
  return {
    input: { action: "session_send", args: { input: "[input hidden]" } },
    ...(output ? { output: { data: { output } } } : {}),
    ...(error ? { error } : {}),
  };
}

