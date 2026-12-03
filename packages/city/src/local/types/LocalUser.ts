/** 本机稳定用户资料；登录账号和 Memory 正文分别由各自领域管理。 */
export interface LocalUser {
  /** 数据根内唯一的本地身份，不随登录变化。 */
  user_id: "local";
  /** 可编辑展示名，不参与鉴权或路径定位。 */
  display_name: string;
  /** 初次建立身份的 ISO 8601 时间。 */
  created_at: string;
  /** 最近更新基础资料的 ISO 8601 时间。 */
  updated_at: string;
}
