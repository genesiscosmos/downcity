/** City 使用者资料：每个内存 City 独立持有；记录后端按逻辑作用域隔离。 */
import type { CityEnvironment, CityUserProfile } from "../types/CityEnvironment.js";
import type { LocalUser } from "../../local/types/LocalUser.js";

/** 不从路径猜测持久化介质。显式注入的环境可在此默认行为之外提供自己的资料端口。 */
export function create_city_user(storage: NonNullable<CityEnvironment["storage"]>): CityUserProfile {
  if (storage.user_profile) return storage.user_profile;
  const records = storage.records?.("city", "users");
  if (!records) {
    const now = new Date().toISOString();
    const user: LocalUser = { user_id: "local", display_name: "", created_at: now, updated_at: now };
    return {
      read: async () => ({ ...user }),
      update: async display_name => {
        user.display_name = display_name;
        user.updated_at = new Date().toISOString();
        return { ...user };
      },
    };
  }
  const access = async (display_name?: string): Promise<LocalUser> => {
    const now = new Date().toISOString();
    const existing = await records.get("profiles", "local");
    const value = existing !== undefined ? existing : await records.ensure("profiles", {
      key: "local", value: { user_id: "local", display_name: "", created_at: now, updated_at: now },
    });
    if (!value || typeof value !== "object" || Array.isArray(value) || value.user_id !== "local"
        || typeof value.display_name !== "string" || typeof value.created_at !== "string" || typeof value.updated_at !== "string") {
      throw new Error("Invalid local user information");
    }
    const profile: LocalUser = { user_id: "local", display_name: display_name ?? value.display_name,
      created_at: value.created_at, updated_at: display_name !== undefined ? new Date().toISOString() : value.updated_at };
    if (display_name !== undefined) await records.atomic([{ table: "profiles", mutation: { type: "set", key: "local", value: { ...profile } } }]);
    return profile;
  };
  return { read: () => access(), update: display_name => access(display_name) };
}
