/** 公开资源共用 Commander 定义和 SDK 调用。本机另提供管理字段、离线读取与执行等待。 */
import { randomUUID } from "node:crypto";
import { t } from "@/shared/CliLocale.js";
import type { Command, OptionValues } from 'commander';
import type { City } from '@downcity/city';
import type { CityTargets } from '../resources/CityTargets.js';
import { with_resource_city } from '../resources/ResourceClient.js';
import { local_management_view, resource_options } from '../resources/ResourceOutput.js';
import { display, report } from './TargetCommand.js';

/** 拒绝无效页参数，防止 SDK 静默替换为默认值。 */
function positive(value?: string): number | undefined {
  if (value === undefined) return undefined;
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < 1) throw new Error('Invalid number');
  return Number(value);
}

/** 只在 local 目标上注册管理参数；公开操作不读取管理参数指定的文件或数据根。 */
export function register_public_resources(program: Command, target: CityTargets) {
  const local = target.current === 'local';
  const agent = program.command('agent').description('Browse Agents');
  const workspace = program.command('workspace').description('Browse Workspaces');
  const session = program.command('session').description('Browse and manage Agent-owned Sessions');

  function bind(command: Command, extend: ((command: Command) => void) | null,
    operation: (city: City | ReturnType<typeof local_management_view>, options: OptionValues, id: string) => Promise<unknown>) {
    const name = `${command.parent!.name()}.${command.name()}`;
    if (local) {
      resource_options(command);
      extend?.(command);
    } else command.option('--json');
    command.action(async () => {
      const options = { ...command.opts() };
      const [id] = command.args;
      if (local && (extend || options.root !== undefined || options.timeout !== undefined)) {
        await operation(local_management_view(options), options, id);
        return;
      }
      if (command.parent === session && !options.agent?.trim()) return report(name, 'Specify --agent <id>.');
      const write = name === 'session.create' || name === 'session.send';
      if ((write || name === 'session.receipt') && !['chat', 'work'].includes(options.type)) return report(name, 'Specify --type chat or work.');
      if (name === 'session.create' && (options.type === 'work' ? !options.workspace?.trim() : options.workspace !== undefined)) {
        return report(name, 'Choose chat without a workspace or work with --workspace <id>.');
      }
      if (name === 'session.send' && (!options.message?.trim() || options.requestId?.trim() === '')) {
        return report(name, 'Specify a nonempty message and request ID if supplied.');
      }
      if (name === 'session.receipt' && !options.requestId.trim()) return report(name, 'Specify a nonempty request ID.');
      if (name === 'session.send') options.requestId ??= randomUUID();
      const controller = new AbortController();
      const interrupt = () => controller.abort();
      try {
        options.limit = positive(options.limit);
        options.beforeSequence = positive(options.beforeSequence);
        const data = await with_resource_city(target, city => {
          // 连接码输入完成后才监听中断，避免与终端密码提示争用信号。
          process.once('SIGINT', interrupt);
          return operation(city, options, id);
        }, controller.signal);
        controller.signal.throwIfAborted();
        display(name, data);
      } catch {
        if (name === 'session.send') {
          report(name, 'Could not confirm submission. Check session receipt before retrying.', options.requestId);
        } else report(name, write ? 'Could not confirm submission. Check the session list or history before retrying.' : 'City request failed. Check the connection, authorization and resource.');
        if (controller.signal.aborted) process.exitCode = 130;
      } finally {
        process.off('SIGINT', interrupt);
      }
    });
  }

  // 本机详细目录由管理命令提供。公开目录按当前目标查询，帮助和解析不触发连接。
  function query(parent: Command, verb: string, read: (city: City) => Promise<unknown>) {
    const name = `${parent.name()}.${verb}`;
    parent.command(verb).option('--json').action(async () => {
      const controller = new AbortController();
      try { display(name, await with_resource_city(target, read, controller.signal)); }
      catch { report(name, 'Check the City connection and current grants.'); }
    });
  }
  query(program.commands.find(item => item.name() === 'target')!, 'capabilities', city => city.capabilities());
  if (!local) {
    query(program.command('group'), 'list', city => city.groups.list());
    query(program.command('block'), 'list', city => city.blocks.list());
    query(program.command('towns'), 'services', city => city.town.services.catalog());
  }

  bind(agent.command('list').description(t({ zh: local ? '查看 Agent、运行状态和默认模型' : '查看 Agent', en: local ? 'List agents, runtime state and default models' : 'List agents' })), command => command
    .option('--query <text>', t({ zh: '按 ID、名称、角色或简介搜索', en: 'Search ID, name, roles or description' }))
    .option('--loaded', t({ zh: '仅显示已加载的 Agent', en: 'Only agents loaded by the host' })).option('--unloaded', t({ zh: '仅显示未加载的 Agent', en: 'Only unloaded agents' })),
    city => city.agents.list());
  bind(workspace.command('list').description(t({ zh: local ? '查看工作区 ID 和路径' : '查看工作区', en: local ? 'List workspace IDs and paths' : 'List workspaces' })), command => command
    .option('--query <text>', t({ zh: '按 ID、名称或路径搜索', en: 'Search ID, name or path' })).option('--include-internal', t({ zh: '包含 Agent 内部工作区', en: 'Include internal agent workspaces' })),
    city => city.workspaces.list());

  const common = (name: string) => session.command(name).option('--agent <agent_id>').option('--type <type>', 'chat or work');
  const page = (name: string) => common(name).option('--archived').option('--limit <number>');
  bind(page('list').option('--kind <kind>').option('--query <text>').option('--cursor <opaque>'),
    command => command.option('--workspace <id>'),
    (city, options) => city.agents.ref(options.agent).sessions.list({
      type: options.type, kind: options.kind, archived: Boolean(options.archived),
      limit: options.limit, cursor: options.cursor, query: options.query,
    }));
  bind(page('history <session_id>').option('--before-sequence <number>'),
    command => command.option('--include-internal'),
    (city, options, id) => city.agents.ref(options.agent).sessions.ref(id, options.type, { archived: Boolean(options.archived) })
      .messages({ limit: options.limit, before_sequence: options.beforeSequence }));
  bind(common('create').option('--workspace <id>'),
    command => command.option('--kind <kind>', 'Session purpose').option('--workspace-path <path>'),
    async (city, options) => {
      const created = await city.agents.ref(options.agent).sessions.create({ type: options.type, workspace_id: options.workspace });
      if (created) return { id: created.id, type: created.type, workspace_id: created.workspace_id };
    });
  bind(common('send <session_id>').option('--message <text>').option('--request-id <id>'),
    command => command.option('--message-file <path-or-dash>').option('--no-wait').option('--workspace <id>').option('--workspace-path <path>'),
    async (city, options, id) => {
      const view = await city.agents.ref(options.agent).sessions.get(id, options.type);
      if (!view || view.id !== id || view.type !== options.type) throw new Error('Session unavailable');
      return view.send(options.message, options.requestId);
    });
  bind(common('receipt <session_id>').requiredOption('--request-id <id>').description('Check a previous submission without resending'), null,
    async (city, options, id) => {
      const view = await city.agents.ref(options.agent).sessions.get(id, options.type);
      if (!view || view.id !== id || view.type !== options.type) throw new Error('Session unavailable');
      return view.receipt(options.requestId);
    });
  return { agent, workspace, session };
}
