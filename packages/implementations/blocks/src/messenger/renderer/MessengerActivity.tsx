/** Messenger 发送回执描述 Outbox 的真实阶段；入队不等于平台送达。 */
import { action_sentences, preparing_sentence } from "./MessengerCopy.js";
import { with_activity_error } from "@downcity/city/block/react";
import type { BlockActivityDescription, BlockActivityProps, BlockActivityRenderer } from "@downcity/city/block/react";
import { ActivityText, action_of, call_tone, chinese, data_of, error_of, items, preview, record, text } from "@/builtin/renderer/ActivityContent.js";


/** canonical 历史只选 text part，不显示路由、工具参数、内部 context 或 reasoning。 */
function history_texts(props: BlockActivityProps): string[] {
  if (action_of(props) !== "history") return [];
  const data = data_of(props);
  return items(data.kind === "json" ? data.value : record(props.tool.output).data).flatMap(message => items(message.parts)
    .filter(part => part.type === "text" && text(part.text).trim()).map(part => text(part.text)));
}

/** 展示平台发送结果，不推断收件人已读或重复展示消息正文。 */
function describe(props: BlockActivityProps): BlockActivityDescription {
  const action = action_of(props);
  const data = data_of(props);
  let tone = call_tone(props);
  let sentence = (action_sentences[action] ?? action_sentences.unknown)![tone];
  if (tone === "complete" && action === "send") {
    if (data.status === "delivered") sentence = ["已发送消息", "Message sent"];
    else if (data.outcome === "queued") sentence = ["等待连接后发送", "Queued until connected"];
    else if (data.outcome === "unknown") sentence = ["发送结果未知", "Send result unknown"];
    else if (data.outcome === "unconfirmed") {
      tone = "failed";
      sentence = ["发送未确认，请核对", "Send unconfirmed · check before retrying"];
    }
  }
  if (tone === "complete" && action === "react" && data.status === "delivered") sentence = ["已添加回应", "Added reaction"];
  if (props.tool.state === "input-streaming") sentence = preparing_sentence;
  return { title: sentence[chinese(props.locale) ? 0 : 1]!, tone, summary: action === "context" ? preview(data.title) : undefined,
    has_detail: action !== "list" && action !== "" && Boolean(history_texts(props).length || error_of(props)) };
}
/** 在展开后截取正文，保持历史原有顺序。 */
function detail(props: BlockActivityProps) { return <ActivityText render_text={props.render_text} body={history_texts(props).map(body => body.slice(0, 4_000)).join("\n\n")} />; }
/** Messenger 自有活动插槽。 */
export const MESSENGER_ACTIVITY_RENDERER: BlockActivityRenderer = with_activity_error({ describe, detail });
