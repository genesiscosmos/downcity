/**
 * 前台 CLI City 进程入口。
 *
 * 信号处理只管理 City 宿主。运行资源由宿主统一释放。
 */

import type { CityDaemonOptions } from "@/city/process/daemon/Types.js";
import { start_local_host } from '@downcity/city/local/host';
import { create_builtin_block_registrations, read_block_agent_references, read_block_configuration_agent_ids } from '@downcity/blocks';
import { create_sandbox_provider } from '../sandbox/PlatformSandbox.js';
import { create_agent_http_gateway_app } from './AgentHttpGateway.js';
import { AuthService } from '../runtime/auth/AuthService.js';
import { read_city_remote_settings } from '../shared/CityRemoteConfig.js';
import { unregister_current_daemon_process } from "@/city/process/daemon/Manager.js";

/** 启动前台 City，并等待进程信号。 */
export async function run_city_foreground(options: CityDaemonOptions): Promise<void> {
  const host = options.host?.trim() || '127.0.0.1';
  const http_port = options.http_port ?? 5314;
  const rpc_port = options.rpc_port ?? 15314;
  const runtime = await start_local_host({
    create_builtin_block_registrations, read_block_agent_references, read_block_configuration_agent_ids,
    create_sandbox_provider, shutdown: () => { process.emit('SIGTERM'); },
    network: {
      host, http_port, rpc_port, instance_id: process.env.DOWNCITY_DAEMON_INSTANCE_ID?.trim(),
      http(data, get_city) {
        const remote_config = read_city_remote_settings(data.settings);
        return {
          ...data.city_tokens.http_permissions(),
          public_url: remote_config.public_url ?? undefined,
          allowed_origins: remote_config.allowed_origins,
          authorize_agent: ({ agent, request }) => {
            const auth = new AuthService({ agent_id: agent.id, repository: data.city_tokens });
            try {
              auth.authenticate_bearer_header(request.headers.get("authorization") ?? undefined);
              return true;
            } catch { return false; }
            finally { auth.close(); }
          },
          create_agent_extension: ({ agent, workspace, blocks, sdk_router }) => {
            const auth_service = new AuthService({
              agent_id: agent.id,
              repository: data.city_tokens,
            });
            const city = get_city();
            const data_path = city.storage.open_scope(["agents", agent.id]).root_path;
            return {
              router: create_agent_http_gateway_app({
                get_context: () => ({
                  agent,
                  workspace,
                  workspace_id: workspace.id,
                  data_path,
                  sessions: agent.sessions,
                  blocks,
                  id: agent.id,
                  list_block_states: () => city.blocks.snapshots(),
                  resolve_system_messages: (input) =>
                    agent.resolve_system_messages(workspace, input),
                  register_block_http_routes: (app) => {
                    city.blocks.register_http_routes(app, {
                      agent_id: agent.id,
                      workspace_id: workspace.id,
                    });
                  },
                }),
                sdk_router,
                auth_service,
              }),
              dispose: () => auth_service.close(),
            };
          },
        };
      },
    },
  });
  process.env.DC_CITY_HOST = host;
  process.env.DC_CITY_PORT = String(http_port);
  process.env.DC_CITY_RPC_HOST = '127.0.0.1';
  process.env.DC_CITY_RPC_PORT = String(rpc_port);
  let shutting_down = false;
  const shutdown = async (): Promise<void> => {
    if (shutting_down) return;
    shutting_down = true;
    let exit_code = 0;
    try {
      await runtime.stop();
    } catch (error) {
      exit_code = 1;
      console.error("City shutdown failed", error);
    } finally {
      await unregister_current_daemon_process();
      process.exit(exit_code);
    }
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
  console.log([
    `City running with ${runtime.agent_count} Agent(s)`,
    `HTTP: http://${host}:${http_port}`,
    `RPC: rpc://127.0.0.1:${rpc_port}/<agent_id>`,
  ].join("\n"));
}
