/**
 * 将模型的正文事件按独立 Markdown 围栏切分。每个上游 text 块独立跟踪，
 * 仅缓存尚不能判定的行首，正文和 JSX 增量继续走原有 text delta 通道。
 * 不处理历史、用户消息、工具、推理或任意 Markdown 组件。
 */
import { is_closed_iui_fence, type ModelFinishReason, type ModelStreamEvent, type SessionAgentMessagePart } from '@downcity/type';
import type { SessionStepExecutionInput } from '@/types/session/SessionExecution.js';
import { generate_id } from '@/utils/Id.js';

/** 本地标记不属于模型协议，Provider 传来的同名 JSON 字段不能授予预览权限。 */
const iui_start = Symbol('iui_start');
const iui_opening = /^(`{3,})iui[ \t]*\r?\n/;

/** 仅 Session 内部的增量分段可以开启预览。 */
export function is_iui_start(event: ModelStreamEvent): boolean {
  return event.type === 'text_start' && iui_start in event;
}

/** 一个上游正文块的分段状态。普通代码围栏内即使出现独占行的 iui 示例也不激活。 */
class FencedText {
  private active?: string;
  private fence = '';
  private interactive = false;
  private pending = '';
  private in_line = false;

  push(delta: string, finish: boolean): ModelStreamEvent[] {
    const events: ModelStreamEvent[] = [];
    const close = () => {
      if (this.active) events.push({ type: 'text_finish', content_id: this.active });
      this.active = undefined;
    };
    const write = (text: string) => {
      if (!text) return;
      if (!this.active) {
        this.active = generate_id();
        events.push({ type: 'text_start', content_id: this.active, ...(this.interactive ? { [iui_start]: true } : {}) });
      }
      const previous = events.at(-1);
      if (previous?.type === 'text_delta') previous.delta += text;
      else events.push({ type: 'text_delta', content_id: this.active, delta: text });
    };
    const source = this.pending + delta;
    this.pending = '';
    let start = 0;
    while (start < source.length) {
      const newline = source.indexOf('\n', start);
      const end = newline < 0 ? source.length : newline + 1;
      const line = source.slice(start, end);
      start = end;
      if (!this.in_line && /^ {0,3}(?:[`~]|\r?$)/.test(line)) {
        if (newline < 0 && !finish) {
          this.pending = line;
          break;
        }
        const marker = /^ {0,3}(`{3,}|~{3,})([^\n]*)/.exec(line);
        if (marker) {
          const [, run, info] = marker;
          if (!this.fence && !(run[0] === '`' && info.includes('`'))) {
            this.fence = run;
            this.interactive = iui_opening.test(line);
            if (this.interactive) close();
          } else if (this.fence && run.startsWith(this.fence) && !info.trim() && (!this.interactive || line.startsWith('`'))) {
            write(line);
            if (this.interactive) close();
            this.interactive = false;
            this.fence = '';
            continue;
          }
        }
      }
      write(line);
      this.in_line = newline < 0;
    }
    if (finish) close();
    return events;
  }
}

/** 每个请求尝试有自己的解析状态；失败重试不继承上一条未闭合围栏。 */
export class IUIStream {
  private readonly streams = new Map<string, FencedText>();

  accept(event: ModelStreamEvent): ModelStreamEvent[] {
    if (event.type === 'text_start') {
      this.streams.set(event.content_id, new FencedText());
      return [];
    }
    if (event.type !== 'text_delta' && event.type !== 'text_finish') return [event];
    const stream = this.streams.get(event.content_id);
    if (!stream) throw new Error('Missing model text start');
    if (event.type === 'text_delta') return stream.push(event.delta, false);
    this.streams.delete(event.content_id);
    return stream.push('', true);
  }
}

/** 发布和 Writer 复核共用同一份围栏原文。只补齐外层结束行，正文交给 IUI 编译器。 */
export function complete_iui_fence(markdown: string): string {
  if (is_closed_iui_fence(markdown)) return markdown;
  const opening = iui_opening.exec(markdown);
  if (!opening) throw new Error('Missing IUI opening fence');
  const newline = opening[0].endsWith('\r\n') ? '\r\n' : '\n';
  return markdown + (markdown.endsWith('\n') ? '' : newline) + opening[1];
}

/** 只有正常结束的模型回复可以补齐围栏。发布校验失败时保留模型原文。 */
export async function publish_iui_parts(
  parts: SessionAgentMessagePart[],
  resolve: NonNullable<SessionStepExecutionInput['resolve_iui']>,
  signal: AbortSignal,
  finish_reason: ModelFinishReason,
) {
  for (const [index, part] of parts.entries()) {
    if (part.type !== 'text' || part.preview !== 'iui') continue;
    delete part.preview;
    if (finish_reason !== 'stop' && !is_closed_iui_fence(part.text)) continue;
    signal.throwIfAborted();
    const view = await resolve(complete_iui_fence(part.text));
    signal.throwIfAborted();
    if (view) parts[index] = { ...view, part_id: part.part_id, sequence: part.sequence };
  }
}
