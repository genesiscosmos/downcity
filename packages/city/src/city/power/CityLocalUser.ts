/** City 基础资料端口。每次调用持有短连接；根租约由组合宿主持有。 */
import path from "node:path";
import { LocalDatabase } from "../../local/database/LocalDatabase.js";
import { ensure_local_schema } from "../../local/database/LocalSchema.js";
import { UserRepository } from "../../local/repositories/UserRepository.js";
import { assert_current_data_layout } from "../../local/runtime/LocalDataLayout.js";
import type { LocalUser } from "../../local/types/LocalUser.js";

/** 不向 Power 暴露数据库或账号；只提供本机身份资料。 */
export function access_local_user(root_path: string, update?: { /** 明确请求的显示名称。 */ display_name: string }): LocalUser {
  if (!path.isAbsolute(root_path)) throw new Error("Local user requires a persistent local data root");
  assert_current_data_layout(root_path);
  const database = new LocalDatabase({ filename: path.join(root_path, "downcity.db") });
  try {
    ensure_local_schema(database);
    const users = new UserRepository(database);
    return update ? users.update(update) : users.get();
  } finally { database.close(); }
}
