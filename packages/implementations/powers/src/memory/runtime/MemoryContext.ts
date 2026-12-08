/** 核心记忆的 Turn 基线版本与请求前更正；始终比较当前模型基线中的实际块。 */
import type { SessionSystemBlock, SessionHookContextBlock } from "@downcity/type";
import type { MemoryProfile } from "./MemoryAgreementProjection.js";
import type { ProfileScope } from "../types/Profile.js";

/** 向当前 Turn 的 Profile 块加入版本，供后续 Step 判断是否需要完整替换。 */
export function mark_profile_snapshot(block: SessionHookContextBlock): string {
  return `<!-- memory-profile-version:${block.version ?? "unknown"} -->\n${block.content}`;
}

/** 比较当前 Turn 的 User/Agent 版本，变化或缺失时提供完整当前投影。 */
export async function build_profile_updates(
  profile: MemoryProfile,
  agent_id: string,
  system_blocks: readonly SessionSystemBlock[],
): Promise<SessionHookContextBlock[]> {
  const scopes: ProfileScope[] = [{ scope: "user" }, { scope: "agent", agent_id }];
  const updates: SessionHookContextBlock[] = [];
  for (const scope of scopes) {
    const frozen = system_blocks.find((item) => item.name === `memory/core/${scope.scope}`);
    const current = await profile.context_block(scope);
    const previous_version = frozen?.content.match(/<!-- memory-profile-version:([a-f0-9]{64}) -->/u)?.[1];
    if (current.version === previous_version) continue;
    updates.push({ ...current, checkpoint_block: {
      source: "power", name: `memory/${current.name}`, content: mark_profile_snapshot(current),
      position: scope.scope === "agent" ? "after_instruction" : "before_session",
    }, name: `memory/update/${scope.scope}` });
  }
  return updates;
}
