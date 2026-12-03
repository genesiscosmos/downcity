/**
 * 本地单用户信息中心。一个平台数据根只有一个本地使用者，独立于 Downtown
 * 账号与外部聊天身份；这里只管理身份和基础资料，不读写 Memory 正文。
 */
import type { LocalDatabase } from "../database/LocalDatabase.js";
import type { LocalUser } from "../types/LocalUser.js";
export type { LocalUser } from "../types/LocalUser.js";

/** 单用户稳定标识，不随登录、退出或切换服务账号变化。 */
export const LOCAL_USER_ID = "local";

/** 全局本地用户仓储，不依赖登录服务或 Workspace。 */
export class UserRepository {
  constructor(private readonly database: LocalDatabase) {}

  /** 读取唯一使用者，不存在时排他创建；损坏时失败而不是重置身份。 */
  get(): LocalUser {
    const now = new Date().toISOString();
    this.database.prepare("INSERT OR IGNORE INTO local_user (user_id, display_name, created_at, updated_at) VALUES (?, '', ?, ?)").run(LOCAL_USER_ID, now, now);
    const user = this.database.prepare("SELECT user_id, display_name, created_at, updated_at FROM local_user WHERE user_id = ?").get(LOCAL_USER_ID) as unknown as LocalUser;
    if (user.user_id !== LOCAL_USER_ID || typeof user.display_name !== "string" || !user.created_at || !user.updated_at) {
      throw new Error("Invalid local user information");
    }
    return user;
  }

  /** 仅修改基础资料，不能由调用方替换身份。 */
  update(input: { /** 本地使用者的显示名称。 */ display_name: string }): LocalUser {
    return this.database.transaction(() => {
      this.get();
      this.database.prepare("UPDATE local_user SET display_name = ?, updated_at = ? WHERE user_id = ?")
        .run(input.display_name.trim(), new Date().toISOString(), LOCAL_USER_ID);
      return this.get();
    });
  }
}
