/** 日报竞争测试的单个交付方。使用真实 Outbox，平台接收只返回固定回执。 */
import { once } from "node:events";
import { parentPort, workerData } from "node:worker_threads";
import { MessengerStore } from "../../bin/messenger/storage/MessengerStore.js";

/** 分别同步冷启动与提交，避免先完成初始化的一方提前交付。 */
async function wait_for_peer(phase) {
  const resume = once(parentPort, "message");
  parentPort.postMessage(phase);
  await resume;
}

await wait_for_peer("ready");
const store = new MessengerStore(workerData.path);
let result;
try {
  await wait_for_peer("opened");
  const saved = store.insert_outbound(workerData.entry);
  const delivery = store.lease_next_outbound(10000);
  if (delivery) store.complete_outbound(delivery.delivery_id, "receipt");
  result = { saved: saved.payload.content[0].text, claimed: Boolean(delivery) };
} finally { store.close(); }
parentPort.postMessage(result);
