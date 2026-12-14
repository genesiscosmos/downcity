/** 无本地 SQLite 的部署必须由宿主提供 Session 存储，不能悄悄丢弃历史。 */
export async function acquire_agent_session_storage(): Promise<never> {
  throw new Error("session_persistence_required: provide persistence.sessions when constructing City");
}
