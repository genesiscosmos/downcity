/** 离线流适配器。用同一个租约接收所有响应帧；stdout 仅承载帧，客户端断开时取消未完成的请求。 */
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import type { TownResponseOpen, TownResponseChunk } from '@downcity/city/local';
import { with_cli_town } from './resources/TownClient.js';

const controller = new AbortController();
const { signal } = controller;
for (const name of ['SIGINT', 'SIGTERM'] as const) process.once(name, () => controller.abort());
process.stdout.on('error', () => controller.abort());
async function frame(data: object) {
  signal.throwIfAborted();
  if (!process.stdout.write(JSON.stringify(data) + '\n')) await once(process.stdout, 'drain', { signal });
}
try {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const { service_id, action_id, raw_input } = JSON.parse(Buffer.concat(chunks).toString());
  let downtown_id: string | undefined;
  const request_id = randomUUID();
  await with_cli_town(undefined, async call => {
    let handle: string | undefined;
    let completed = false;
    try {
      const response = await call('downtown.call.open', { request_id, service_id, action_id, raw_input }, signal) as TownResponseOpen;
      if (response.request_id !== request_id || !response.downtown_id || !response.handle) throw Error('Invalid response lease');
      downtown_id = response.downtown_id;
      handle = response.handle;
      await frame({ status: response.status });
      for (;;) {
        const chunk = await call('downtown.call.next', { request_id, downtown_id, handle }, signal) as TownResponseChunk;
        if (chunk.done) { completed = true; break; }
        if (chunk.data !== undefined) await frame({ data: chunk.data });
      }
    } finally {
      if (!completed) await call('downtown.call.cancel', { request_id, downtown_id, handle }).catch(() => {});
    }
  });
  await frame({ done: true });
} catch { process.exitCode = 1; }
