/** 日报竞争测试的单个交付方。使用真实 Outbox，平台接收只返回固定回执。 */
import { parentPort, workerData } from "node:worker_threads";
import { MessengerStore } from "../../bin/messenger/storage/MessengerStore.js";

const store = new MessengerStore(workerData.path);
parentPort.once("message", () => {
  let result;
  try {
    const saved = store.insert_outbound(workerData.entry);
    const delivery = store.lease_next_outbound(10000);
    if (delivery) store.complete_outbound(delivery.delivery_id, "receipt");
    result = { saved: saved.payload.content[0].text, claimed: Boolean(delivery) };
  } finally { store.close(); }
  parentPort.postMessage(result);
});
parentPort.postMessage("ready");
