/**
 * 本地 Block 启动策略。
 *
 * City 负责单个 Block 生命周期。Interaction 由 City 内置并先于本地业务 Block 就绪，
 * 避免初始化阶段发布的更新落入缺失接收器；其他扩展失败仍逐项隔离。
 */

import type { CityBlockRegistration } from "../../block/index.js";

/** 初始化全部 本地 Block，并把失败隔离到对应 Block。 */
export async function initialize_local_blocks(input: {
  /** 当前宿主需要登记的全部 Block。 */
  readonly registrations: readonly CityBlockRegistration[];
  /** 把一个 Block 原子加入 City 的生命周期入口。 */
  readonly add: (registration: CityBlockRegistration) => Promise<void>;
  /** 记录单个 Block 初始化失败的宿主观察入口。 */
  readonly report_failure: (block_id: string, error: unknown) => void;
}): Promise<void> {
  const { registrations } = input;
  const results = await Promise.allSettled(
    registrations.map(async (registration) => {
      await input.add(registration);
    }),
  );
  for (const [index, result] of results.entries()) {
    if (result.status === "fulfilled") continue;
    input.report_failure(
      registrations[index]?.block.name || "unknown",
      result.reason,
    );
  }
}
