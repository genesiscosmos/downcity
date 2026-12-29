/** 目标管理与启动时的目标快照。解析失败必须在构造任何本机资源客户端之前终止。 */
import { Command, CommanderError } from 'commander';
import { read_targets, save_targets, valid_target, with_target, type CityTargets } from '../resources/CityTargets.js';

export function report(command: string, message: string, request_id?: string): void {
  process.exitCode = 1;
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify({ schema_version: 1, success: false, command, data: null, error: { code: 'city_target_error', message, ...(request_id ? { details: { request_id } } : {}) } }));
  } else console.error(request_id ? `${message} (request_id: ${request_id})` : message);
}

export function display(command: string, data: unknown): void {
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify({ schema_version: 1, success: true, command, data }));
  } else console.log(JSON.stringify(data, null, 2));
}

export function register_target_commands(program: Command): void {
  const target = program.command('target').description('Manage the current City (connection code via hidden prompt or stdin)');
  target.command('list').option('--json').action(() => {
    const { current, targets } = read_targets();
    const names = ['local', ...Object.keys(targets)];
    if (process.argv.includes('--json')) display('target.list', { current, targets: names });
    else for (const name of names) console.log(`${name === current ? '*' : ' '} ${name}`);
  });
  for (const operation of ['add', 'use', 'remove']) {
    target.command(`${operation} <name>`).allowExcessArguments(false).option('--json').action(async (name: string) => {
      const command = `target.${operation}`;
      try {
        const previous = read_targets();
        const targets = { ...previous.targets };
        let current = previous.current;
        const local = name === 'local' && operation === 'use';
        if (!local && !valid_target(name)) return report(command, 'Invalid or reserved City target name.');
        if (!local && Object.hasOwn(targets, name) !== (operation !== 'add')) {
          return report(command, operation === 'add' ? 'Target already exists.' : 'Unknown City target.');
        }
        if (operation === 'remove') {
          if (current === name) return report(command, 'Switch to another City before removing this target.');
          delete targets[name];
        } else {
          if (!local) {
            targets[name] = await with_target(operation === 'add' ? undefined : targets[name], async (_, fingerprint) => fingerprint);
          }
          if (operation === 'use') current = name;
        }
        save_targets(previous, { current, targets });
        display(command, { name, current });
      } catch { report(command, 'Cannot update City target. Check the connection code, authorization, network and target settings.'); }
    });
  }
}

/** 一次解析后固化本次操作的连接指纹；null 表示配置不可信，必须终止。 */
export function resolve_target(argv: string[]): CityTargets | null {
  if (argv.some(arg => arg.includes('citycode:'))) {
    report('target', 'Supply connection codes only via hidden prompt or stdin.');
    return null;
  }
  try { return read_targets(); }
  catch { report('target', 'Cannot read City target settings.'); return null; }
}

/** 目标管理和远程解析错误不得回显输入参数。 */
export async function parse_target(program: Command, argv: string[], remote: boolean): Promise<void> {
  const configure = (command: Command): void => {
    command.exitOverride().allowExcessArguments(false).configureOutput({ writeErr: () => {} });
    command.commands.forEach(configure);
  };
  configure(program);
  try { await program.parseAsync(argv, { from: 'user' }); }
  catch (error) {
    if (!(error instanceof CommanderError && error.exitCode === 0)) {
      report('target', remote ? 'Unsupported remote command or arguments. Use city target use local for local commands.' : 'Invalid target command. See city target --help.');
    }
  }
}
