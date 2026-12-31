/** Downtown 首页动作的运行时边界。每次执行前固定登记快照，操作结束后重新读取。 */
import { select_dashboard, show_page } from './tui/NativeTerminal.js';
import { show, showError, showSuccess } from './core/ui.js';
import { updateCli } from './core/update.js';
import { setCliLocale, t } from '@/shared/CliLocale.js';
import { CliError } from '@/shared/CliError.js';
import { readConfig, writePersistedCliLocale } from './core/session.js';
import { create_downtown_project } from './create/commands/create.js';
import { deploy_downtown_project } from './deploy/commands/deploy.js';
import { prompt_add_downtown_server } from './server/DowntownServerManager.js';
import { open_downtown_server_workspace } from './server/DowntownServerWorkspace.js';

export async function run_dashboard(): Promise<void> {
  for (;;) {
    const { servers } = readConfig();
    const action = await select_dashboard(servers);
    try {
      if (typeof action === 'number' && Number.isInteger(action) && servers[action]) {
        if (await open_downtown_server_workspace(servers[action].base_url) === 'quit') return;
        continue;
      }
      switch (action) {
        case 'quit': return;
        case 'add': await prompt_add_downtown_server(); break;
        case 'create': await create_downtown_project('.', { force: false }); break;
        case 'deploy': await deploy_downtown_project('.', {}); break;
        case 'en': case 'zh':
          writePersistedCliLocale(action);
          setCliLocale(action);
          break;
        case 'update': return run_self_update();
        default: throw Error('Invalid Downtown action');
      }
    } catch (error) {
      await show_page('Downcity Downtown', error instanceof CliError ? error.message : t({ zh: '操作失败', en: 'Operation failed' }));
    }
  }
}

/**
 * 执行 CLI 自更新，并提示用户重新启动。
 */
async function run_self_update(): Promise<void> {
  try {
    show(t({
      zh: "正在更新 downcity CLI...",
      en: "Updating downcity CLI...",
    }));
    const result = await updateCli();
    showSuccess(t({
      zh: `CLI 已通过 ${result.mode} 模式更新到 v${result.version}`,
      en: `CLI updated via ${result.mode} mode -> v${result.version}`,
    }));
    show(t({
      zh: "请重新运行 `downcity` 以使用更新后的 CLI。",
      en: "Please run `downcity` again to use the updated CLI.",
    }));
  } catch (error) {
    showError(error instanceof Error ? error.message : String(error));
  }
}
