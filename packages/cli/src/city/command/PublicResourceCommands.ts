/** 公开资源共用 Commander 定义和 SDK 调用。本机另提供管理字段、离线读取与执行等待。 */
import { randomUUID } from "node:crypto";
import { t } from "@/shared/CliLocale.js";
import type { Command, OptionValues } from 'commander';
import type { CityAPI as City } from '@downcity/client';
import { with_resource_city, type CityTargets } from '../resources/CityTargets.js';
import { read_session_files, save_session_file } from '../resources/SessionFiles.js';
import { LocalCityOffline } from '../resources/ResourceClient.js';
import { execute_resource_command, resource_options } from '../resources/ResourceOutput.js';
import { display, report } from './TargetCommand.js';

/** 拒绝无效页参数，防止 SDK 静默替换为默认值。 */
function positive(value?: string): number | undefined {
  if (value === undefined) return undefined;
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < 1) throw new Error('Invalid number');
  return Number(value);
}

const catalog_queries = {
  'target.capabilities': (city: City) => city.capabilities(),
  'block.list': (city: City) => city.blocks.list(),
  'towns.services': (city: City) => city.downtown.services.catalog(),
};

/** 两种目标共享在线目录。只有本机在连接前确认离线时可使用原有管理查询。 */
async function query_catalog(name: keyof typeof catalog_queries, target: CityTargets, offline?: () => Promise<void>) {
  const controller = new AbortController();
  try { display(name, await with_resource_city<unknown>(target, catalog_queries[name], controller.signal)); }
  catch (error) {
    if (target.current === 'local' && error instanceof LocalCityOffline && offline) return offline();
    report(name, 'Check the City connection and current grants.');
  }
}

/** 本机目录保留原管理选项和离线读取，默认只调用公开目录。 */
export function local_catalog(command: Command, name: 'block.list' | 'towns.services', manage: (options: OptionValues) => Promise<void>) {
  command.option('--details', 'Include local management fields').action((options: OptionValues) => {
    const management = () => manage(options);
    if (options.details || options.root !== undefined || options.downtown !== undefined) return management();
    return query_catalog(name, { current: 'local', targets: {} }, management);
  });
}

/** 只在 local 目标上注册管理参数；公开操作不读取管理参数指定的文件或数据根。 */
export function register_public_resources(program: Command, target: CityTargets) {
  const local = target.current === 'local';
  const agent = program.command('agent').description('Browse Agents');
  const workspace = program.command('workspace').description('Browse Workspaces');
  const session = program.command('session').description('Browse and manage Agent-owned Sessions');

  function bind(command: Command, extend: ((command: Command) => void) | null,
    operation: (city: City, options: OptionValues, id: string) => Promise<unknown>) {
    const name = `${command.parent!.name()}.${command.name()}`;
    const managed = local && (extend !== null || name === 'session.receipt');
    const public_count = command.options.length;
    if (managed) {
      resource_options(command);
      extend?.(command);
    } else command.option('--json');
    const management_keys = command.options.slice(public_count).map(option => option.attributeName())
      .filter(key => key !== 'json' && key !== 'wait');
    command.action(async () => {
      const options = { ...command.opts() };
      const [id] = command.args;
      const run_management = () => {
        const parameters = { ...command.opts() };
        delete parameters.details;
        delete parameters.wait;
        return execute_resource_command(name, parameters, {
          ...(id !== undefined && command.parent === session ? { session_id: id } : {}),
          ...(name === 'session.list' || name === 'session.create' ? { kind: options.kind ?? 'work' } : {}),
          ...(name === 'session.list' || name === 'session.history' ? { archived: Boolean(options.archived) } : {}),
          ...(name === 'session.send' ? { no_wait: options.wait === false } : {}),
        });
      };
      // 只有实际使用本机选项或本机缺省地址才走管理入口。
      const needs_management = managed && (management_keys.some(key => options[key] !== undefined)
        || options.wait === true || (name === 'agent.create' && options.id === undefined)
        || (command.parent === session && options.type === undefined && !['session.list', 'session.history'].includes(name)));
      if (needs_management) {
        if (options.file) return report(name, 'Attachments require --type and public send options.');
        return run_management();
      }
      if (name === 'agent.create' && (!options.id?.trim() || !options.name?.trim())) return report(name, 'Specify --id and --name.');
      if (command.parent === session && !options.agent?.trim()) return report(name, 'Specify --agent <id>.');
      const write = ['agent.create', 'session.create', 'session.send', 'session.fork', 'session.archive', 'session.restore', 'session.stop', 'session.retry'].includes(name);
      if (command.parent === session && (options.type !== undefined || !['session.list', 'session.history'].includes(name))
        && !['chat', 'work'].includes(options.type)) return report(name, 'Specify --type chat or work.');
      if ([id, options.turnId, options.messageId, options.errorPartId, options.partId, options.output].some(value => value !== undefined && !value.trim())) {
        return report(name, 'Specify nonempty identifiers and paths.');
      }
      if (name === 'session.create' && (options.type === 'work' ? !options.workspace?.trim() : options.workspace !== undefined)) {
        return report(name, 'Choose chat without a workspace or work with --workspace <id>.');
      }
      if (name === 'session.send' && (!options.message?.trim() || options.requestId?.trim() === '')) {
        return report(name, 'Specify a nonempty message and request ID if supplied.');
      }
      if (name === 'session.restore') {
        // 版本来自用户选中的归档记录，不能替换成最新时间或重新查询后重试。
        if (!/^\d+$/.test(options.archivedAt) || !Number.isSafeInteger(Number(options.archivedAt))) {
          return report(name, 'Copy the exact archived_at integer from session list --archived.');
        }
        options.archivedAt = Number(options.archivedAt);
      }
      if (name === 'session.receipt' && !options.requestId.trim()) return report(name, 'Specify a nonempty request ID.');
      if (name === 'session.send') options.requestId ??= randomUUID();
      const controller = new AbortController();
      const interrupt = () => controller.abort();
      let started = false;
      try {
        if (options.file) {
          try { options.files = await read_session_files(options.file, controller.signal); }
          catch { return report(name, 'Specify up to 8 readable nonempty files, 180 KiB total.'); }
        }
        if (options.limit !== undefined) options.limit = positive(options.limit);
        if (options.beforeSequence !== undefined) options.beforeSequence = positive(options.beforeSequence);
        const data = await with_resource_city(target, city => {
          // 连接码输入完成后才监听中断，避免与终端密码提示争用信号。
          process.once('SIGINT', interrupt);
          started = true;
          return operation(city, options, id);
        }, controller.signal);
        controller.signal.throwIfAborted();
        display(name, data);
      } catch (error) {
        if (!started && managed && error instanceof LocalCityOffline && !controller.signal.aborted && !options.file) {
          return run_management();
        }
        if (name === 'session.restore') {
          report(name, 'Restore unconfirmed. Check active and archived lists; do not replay the request.');
        } else if (name === 'session.read-file') {
          report(name, 'Check attachment access and specify a new writable output path.');
        } else if (name === 'agent.create') {
          report(name, 'Could not confirm creation. Check the Agent list before retrying.');
        } else if (name === 'session.send') {
          report(name, 'Could not confirm submission. Check session receipt before retrying.', options.requestId);
        } else report(name, write ? 'Could not confirm submission. Check the session list or history before retrying.' : 'City request failed. Check the connection, authorization and resource.');
        if (controller.signal.aborted) process.exitCode = 130;
      } finally {
        process.off('SIGINT', interrupt);
      }
    });
  }

  // 公开目录按当前目标查询，帮助和解析不触发连接。
  program.commands.find(item => item.name() === 'target')!.command('capabilities').option('--json')
    .action(() => query_catalog('target.capabilities', target));
  const details = (command: Command) => command.option('--details', 'Include local management fields');
  bind(program.command('group').command('list'), details, city => city.groups.list());
  if (!local) {
    program.command('block').command('list').option('--json').action(() => query_catalog('block.list', target));
    program.command('towns').command('services').option('--json').action(() => query_catalog('towns.services', target));
  }

  bind(agent.command('create').option('--id <id>').requiredOption('--name <name>').option('--description <text>'),
    command => details(command).option('--role <role...>').option('--model <model_id>')
      .option('--approval-mode <mode>', 'ask or always-allow').option('--definition-id <definition_id>').option('--instruction-file <path>'),
    async (city, options) => {
      const { id, name, description } = await city.agents.create({ id: options.id, name: options.name, description: options.description });
      return { id, name, description };
    });
  bind(agent.command('list').description(t({ zh: '查看 Agent', en: 'List agents' })), command => details(command)
    .option('--query <text>', t({ zh: '按 ID、名称、角色或简介搜索', en: 'Search ID, name, roles or description' }))
    .option('--loaded', t({ zh: '仅显示已加载的 Agent', en: 'Only agents loaded by the host' })).option('--unloaded', t({ zh: '仅显示未加载的 Agent', en: 'Only unloaded agents' })),
    city => city.agents.list());
  bind(workspace.command('list').description(t({ zh: '查看工作区', en: 'List workspaces' })), command => details(command)
    .option('--query <text>', t({ zh: '按 ID、名称或路径搜索', en: 'Search ID, name or path' })).option('--include-internal', t({ zh: '包含 Agent 内部工作区', en: 'Include internal agent workspaces' })),
    city => city.workspaces.list());

  const common = (name: string) => session.command(name).option('--agent <agent_id>').option('--type <type>', 'chat or work');
  const page = (name: string) => common(name).option('--archived', name === 'list' ? 'List archived sessions with archived_at versions' : 'Read archived messages').option('--limit <number>');
  bind(page('list').option('--kind <kind>').option('--query <text>').option('--cursor <opaque>'),
    command => details(command).option('--workspace <id>'),
    (city, options) => city.agents.ref(options.agent).sessions.list({
      type: options.type, kind: options.kind, archived: Boolean(options.archived),
      limit: options.limit, cursor: options.cursor, query: options.query,
    }));
  bind(page('history <session_id>').option('--before-sequence <number>'),
    command => details(command).option('--include-internal'),
    (city, options, id) => city.agents.ref(options.agent).sessions.ref(id, options.type, { archived: Boolean(options.archived) })
      .messages({ limit: options.limit, before_sequence: options.beforeSequence }));
  bind(common('create').option('--workspace <id>'),
    command => details(command).option('--kind <kind>', 'Session purpose').option('--workspace-path <path>'),
    async (city, options) => {
      const created = await city.agents.ref(options.agent).sessions.create({ type: options.type, workspace_id: options.workspace });
      return { id: created.id, type: created.type, workspace_id: created.workspace_id };
    });
  async function resolve_session(city: City, options: OptionValues, id: string) {
    const view = await city.agents.ref(options.agent).sessions.get(id, options.type);
    if (!view || view.id !== id || view.type !== options.type) throw new Error('Session unavailable');
    return view;
  }
  bind(common('fork <session_id>').requiredOption('--message-id <id>').option('--title <title>')
    .description('Create a branch through the selected message'), null,
    async (city, options, id) => {
      const source = await resolve_session(city, options, id);
      const branch = await source.fork(options.messageId, options.title);
      return { id: branch.id, type: branch.type, workspace_id: branch.workspace_id };
    });
  bind(common('archive <session_id>'),
    command => details(command).option('--operation-id <uuid>', 'Resume an archive plan').option('--root-session-id <uuid>'),
    (city, options, id) => city.agents.ref(options.agent).sessions.archive({ id, type: options.type }));
  bind(common('restore <session_id>').requiredOption('--archived-at <integer>', 'Exact archived_at from session list --archived')
    .description('Restore the selected archive version once'), null,
    (city, options, id) => city.agents.ref(options.agent).sessions.restore(id, options.archivedAt, options.type));
  bind(common('stop <session_id>').requiredOption('--turn-id <id>'), details,
    async (city, options, id) => {
      const view = await resolve_session(city, options, id);
      return view.stop(options.turnId);
    });
  bind(common('retry <session_id>').requiredOption('--message-id <id>').requiredOption('--error-part-id <id>'), null,
    async (city, options, id) => {
      const view = await resolve_session(city, options, id);
      return view.retry(options.messageId, options.errorPartId);
    });
  bind(common('read-file <session_id>').requiredOption('--message-id <id>').requiredOption('--part-id <id>')
    .requiredOption('--output <path>', 'New local file; never overwrite'), null,
    async (city, options, id) => {
      const view = await resolve_session(city, options, id);
      const file = await view.read_file(options.messageId, options.partId);
      return save_session_file(options.output, file.content_base64);
    });
  bind(common('send <session_id>').option('--file <paths...>', 'Up to 8 local files, 180 KiB total').option('--message <text>').option('--request-id <id>'),
    command => command.option('--message-file <path-or-dash>').option('--wait', 'Wait for local text execution').option('--no-wait').option('--workspace <id>').option('--workspace-path <path>'),
    async (city, options, id) => {
      const view = await resolve_session(city, options, id);
      if (options.files) return view.send_files(options.message, options.files, options.requestId);
      return view.send(options.message, options.requestId);
    });
  bind(common('receipt <session_id>').requiredOption('--request-id <id>').description('Check a previous submission without resending'), null,
    async (city, options, id) => {
      const view = await resolve_session(city, options, id);
      return view.receipt(options.requestId);
    });
  return { agent, workspace, session };
}
