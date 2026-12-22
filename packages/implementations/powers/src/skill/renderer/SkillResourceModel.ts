/** Resource projections keep canonical sharing separate from source-owned navigation and reads. */
import type { SkillPageSnapshot } from "@/skill/types/SkillPage.js";

/** A distinct physical Skill with one stable, validated source used for navigation and reads. */
export interface SkillResource {
  /** Source-owned route key; contains no filesystem path and is never used directly to read. */
  readonly route_id: string;
  /** Canonical directory identity supplied by the host for shared usage comparison. */
  readonly resource_id: string;
  /** Exact directory ID passed to the source's read action. */
  readonly skill_id: string;
  /** Human-readable owner label for disambiguating identical Skill names. */
  readonly source_label: string;
  /** Display-only directory path supplied by the host. */
  readonly source_path: string;
  /** Skill frontmatter title. */
  readonly name: string;
  /** Skill frontmatter description. */
  readonly description: string;
}

/** 路由只携带宿主重新解析的资源身份。 */
export function collect_skills(snapshot?: SkillPageSnapshot): SkillResource[] {
  return (snapshot?.available ?? []).map(skill => ({
    ...skill, skill_id: skill.id, source_label: skill.source === "city" ? "City" : "用户目录",
    route_id: `${skill.source}:${encodeURIComponent(skill.id)}`,
  }));
}

/** 从刷新后的共享清单重新确认来源。 */
export function find_skill_resource(snapshot: SkillPageSnapshot | undefined, route_id: string): SkillResource | undefined {
  return collect_skills(snapshot).find(skill => skill.route_id === route_id);
}
