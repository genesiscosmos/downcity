/** 本机用户资料由本机数据库持有。每次借用短连接，不能从虚拟文件根推导数据库。 */
import { ensure_local_schema } from "../database/LocalSchema.js";
import { UserRepository } from "../repositories/UserRepository.js";
import { get_local_database_path } from "./LocalPaths.js";
import { assert_current_data_layout } from "./LocalDataLayout.js";
import type { CityUserProfile } from "../../city/types/CityEnvironment.js";

/** 保持本机资料与 CLI / Desktop 使用同一个用户仓储。 */
export function local_user_profile(root_path: string): CityUserProfile {
  const access = async (display_name?: string) => {
    assert_current_data_layout(root_path);
    const { LocalDatabase } = await import("../database/LocalDatabase.js");
    const database = new LocalDatabase({ filename: get_local_database_path(root_path) });
    try {
      ensure_local_schema(database);
      const users = new UserRepository(database);
      return display_name === undefined ? users.get() : users.update({ display_name });
    } finally { database.close(); }
  };
  return { read: () => access(), update: display_name => access(display_name) };
}
