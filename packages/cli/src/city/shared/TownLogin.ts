/** 终端与引导页共用的显式登录。由现有登录组件收集输入，提交时校验连接版本。 */
import { create_downtown_id } from "@downcity/city";
import type { TownConnection } from "@downcity/city/local";
import type { UserSessionCredentials } from "@downcity/downtown";
import { call_cli_town } from "../resources/TownClient.js";
import { perform_downtown_user_login } from "./DowntownUserLogin.js";

/** 只针对明确选择的服务登录，不切换其他连接。 */
export async function login_town_connection(url: string, root: string | undefined, terminal: import('../types/DowntownAuth.js').LoginTerminal) {
  const downtown_id = create_downtown_id(url);
  if (!terminal && (!process.stdin.isTTY || !process.stdout.isTTY)) throw new Error("Interactive sign in requires a terminal");
  const connection = await call_cli_town("model_imports.connections.get", { downtown_id }, root) as TownConnection;
  if (connection.status !== "active") throw new Error("Restore this connection before signing in");
  let credentials: UserSessionCredentials | undefined;
  const session = await perform_downtown_user_login({ terminal, downtown_url: connection.url, accept_credentials: (value) => { credentials = value; } });
  if (!session || !credentials) return { status: "cancelled", downtown_id };
  return await call_cli_town("model_imports.connections.login", { downtown_id, url: connection.url, revision: connection.revision, credentials }, root);
}
