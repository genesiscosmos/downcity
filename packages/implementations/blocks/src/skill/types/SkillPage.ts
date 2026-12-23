/** 共享技能资源和详情。 */

/** Host-resolved identity shared by entries pointing at the same real directory. */
export interface SkillPageResource {
  /** Opaque identity derived from the canonical directory; never accepted as a read path. */
  readonly resource_id: string;
  /** Installed entry's absolute directory path, for source display only. */
  readonly source_path: string;
}

/** 用户目录或 City 中的一条共享技能。 */
export interface SkillPageAvailableItem extends SkillPageResource {
  /**
   * Skill 的稳定目录 ID。
   */
  readonly id: string;

  /**
   * Skill 的用户可见名称。
   */
  readonly name: string;

  /**
   * Skill front matter 中的简要说明。
   */
  readonly description: string;

  /** 技能的共享来源。 */
  readonly source: import("./SkillRoot.js").SkillRootSource;
}

/**
 * Skill 功能页刷新得到的完整快照。
 */
export interface SkillPageSnapshot {
  /**
   * 表示本次快照已经完整生成。
   */
  readonly success: true;

  /**
   * City 和用户目录中共享的 Skill。
   */
  readonly available: SkillPageAvailableItem[];
}

/**
 * 读取一个 Skill 的输入。
 */
export interface SkillPageReadInput {
  /** 当前聊天绑定的宿主 Workspace 标识，仅允许在登记的 Workspace 中发现项目技能。 */
  readonly workspace_id?: string;
  /** lookup 生产头中的路径；只有与重新发现的同 ID 技能路径一致时才可读取。 */
  readonly expected_path?: string;
  /**
   * 待读取 Skill 的稳定 ID。
   */
  readonly skill_id: string;
}

/**
 * 读取一个 Skill 的结果。
 */
export interface SkillPageReadResult {
  /**
   * 是否成功定位并读取 Skill。
   */
  readonly success: boolean;

  /**
   * 成功时返回的完整 `SKILL.md` 正文。
   */
  readonly content?: string;

  /**
   * 失败时返回的用户可见原因。
   */
  readonly error?: string;
}
