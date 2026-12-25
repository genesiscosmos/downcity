/** 离线夹具：仅替换宿主上下文，路由、校验、审批与取消仍由 City 执行。 */
import { BlockRegistry } from "../../../city/bin/block/core/BlockRegistry.js";

export async function run_action(block, action, { context, input }) {
  const registry = new BlockRegistry();
  await registry.register(block);
  return registry.run_action({
    block: block.name, action, payload: input,
    site: { abort_signal: context.abort_signal },
    host: { context_for: (_, site) => ({ ...context, abort_signal: site.abort_signal }) },
  });
}
