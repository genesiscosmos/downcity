/** 离线流适配器。用同一个租约接收所有响应帧；stdout 仅承载帧，客户端断开时取消未完成的请求。 */
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { create_downtown_id } from '@downcity/city';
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
  const { address, service_id, action_id, raw_input } = JSON.parse(Buffer.concat(chunks).toString());
  const downtown_id = create_downtown_id(address);
  const request_id = randomUUID();
  await with_cli_town(undefined, async call => {
    let handle: string | undefined;
    let completed = false;
    try {
      const response = await call('town.call.open', { request_id, downtown_id, service_id, action_id, raw_input }, signal) as TownResponseOpen;
      if (response.request_id !== request_id || response.downtown_id !== downtown_id || !response.handle) throw Error('Invalid response lease');
      handle = response.handle;
      await frame({ status: response.status });
      for (;;) {
        const chunk = await call('town.call.next', { request_id, downtown_id, handle }, signal) as TownResponseChunk;
        if (chunk.done) { completed = true; break; }
        if (chunk.data !== undefined) await frame({ data: chunk.data });
      }
    } finally {
      if (!completed) await call('town.call.cancel', { request_id, downtown_id, handle }).catch(() => {});
    }
  });
  await frame({ done: true });
} catch { process.exitCode = 1; }
