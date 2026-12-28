/** 本机页面确认只在发起请求的连接上往返一次。宿主保留原事务、页面代次和待写入内容。 */
import { randomUUID } from 'node:crypto';
import type { Socket } from 'node:net';
import type { PageHost } from '../../block/projects/ProjectPageRuntime.js';
import { decode_management_frame, encode_management_frame } from './WindowsManagementAuth.js';

/** 仅交给用户客户端的确认端口，不进入请求 JSON。 */
export type PageConfirmation = PageHost['confirm'];

/** 连接提前关闭、宿主关闭、超时或回复无法核验时都视为拒绝。 */
export function page_confirmation(socket: Socket, id: string, closing: AbortSignal, key?: Buffer): PageConfirmation {
  const send = request_confirmation(socket, id, closing, key);
  return (operation, details) => send({ operation, details });
}

/** 页面审批和窗口调用共用单次挑战；业务参数由各自的类型约束。 */
export function request_confirmation(socket: Socket, id: string, closing: AbortSignal, key?: Buffer) {
  let sent = false;
  return async (request: object) => {
    if (sent || closing.aborted || socket.destroyed || !socket.writable) return false;
    sent = true;
    const challenge = randomUUID();
    const frame = encode_management_frame({ id, success: true, confirmation: { ...request, challenge } }, key);
    return new Promise<boolean>(resolve => {
      let buffer = '';
      const timer = setTimeout(cancel, 120_000);
      function finish(accepted: boolean) {
        clearTimeout(timer);
        socket.off('data', receive);
        socket.off('close', cancel);
        closing.removeEventListener('abort', cancel);
        resolve(accepted);
      }
      function cancel() { finish(false); }
      function receive(chunk: string) {
        buffer += chunk;
        if (buffer.length > 4096) return cancel();
        if (!buffer.includes('\n')) return;
        try {
          const answer = decode_management_frame(buffer, key) as Record<string, unknown>;
          finish(answer.id === id && answer.challenge === challenge && answer.accepted === true);
        } catch { cancel(); }
      }
      socket.on('data', receive);
      socket.once('close', cancel);
      closing.addEventListener('abort', cancel, { once: true });
      socket.write(`${frame}\n`, error => { if (error) cancel(); });
    });
  };
}
