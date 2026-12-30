/** Downtown 本机运行时：接收 Go 校验后的项目、实例与管理操作。项目锁、数据库恢复确认及管理工作区仍由 Downtown 持有。 */
import { run_terminal_operation } from './tui/NativeTerminal.js';
import { resolveCliLocale, setCliLocale } from '../shared/CliLocale.js';
import { runDowntownApp } from "@/downtown/app.js";
import { readPersistedCliLocale } from "@/downtown/core/session.js";
import { setCliVerbosity } from "@/shared/CliReporter.js";
import { deploy_downtown_project } from "@/downtown/deploy/commands/deploy.js";
import { create_downtown_project } from "@/downtown/create/commands/create.js";
import { run_downtown_query_command } from "@/downtown/query/commands/query.js";
import { prompt_add_downtown_server } from "@/downtown/server/DowntownServerManager.js";
import { resolve_downtown_target } from "@/downtown/server/DowntownTarget.js";
import { run_downtown_instance_command } from "@/downtown/server/DowntownInstanceCommands.js";
import { run_downtown_backup, run_downtown_restore } from "@/downtown/server/DowntownDatabaseCommands.js";
import { run_downtown_clean } from "@/downtown/deploy/release/LocalReleaseCleaner.js";
import { open_downtown_server_workspace } from "@/downtown/server/DowntownServerWorkspace.js";
import { CliError } from "@/shared/CliError.js";

async function run_operation(request: string): Promise<void> {
  const { operation, args, options, locale, verbosity } = JSON.parse(request);
  if (!options || typeof options !== 'object' || Array.isArray(options)) throw Error('Invalid operation');
  setCliLocale(locale === 'zh' || locale === 'en' ? locale : resolveCliLocale({ argv: [], persisted_locale: readPersistedCliLocale() }));
  if (verbosity === 'quiet' || verbosity === 'verbose') setCliVerbosity(verbosity);
  switch (operation) {
    case 'dashboard': return runDowntownApp([]);
    case 'manage': {
      const server = await resolve_downtown_target(options);
      if (server) await open_downtown_server_workspace(server.base_url);
      return;
    }
    case 'server add': await prompt_add_downtown_server(); return;
    case 'create': return create_downtown_project(options.path, options);
    case 'deploy': return deploy_downtown_project(options.path, options);
    case 'backup': return run_downtown_backup(options);
    case 'restore': return run_downtown_restore({ ...options, dry_run: options.dryRun });
    case 'clean': return run_downtown_clean({ ...options, dry_run: options.dryRun });
    case 'status': case 'logs': case 'stop': case 'restart':
      return run_downtown_instance_command(operation, options);
    case 'query':
      if (!Array.isArray(args) || args.length !== 2 || !args.every(value => typeof value === 'string')) throw Error('Invalid request');
      return run_downtown_query_command(args[0], args[1], options);
    default: throw Error('Unsupported Downtown operation');
  }
}

try {
  await run_terminal_operation(run_operation);
} catch (error) {
  if (error instanceof CliError) {
    console.error(error.message);
    if (error.note) console.error(error.note);
    if (error.fix) console.error(`fix: ${error.fix}`);
    process.exitCode = error.exitCode;
  } else {
    console.error('Downtown operation failed');
    process.exitCode = 1;
  }
}
