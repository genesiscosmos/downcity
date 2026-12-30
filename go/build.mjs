/** 复用 CLI 包版本构建当前平台的 Go 入口，支持通过 GOOS/GOARCH 交叉编译。 */
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
const {version} = JSON.parse(readFileSync(new URL('../packages/cli/package.json', import.meta.url), 'utf8'));
const {version: agent_version} = JSON.parse(readFileSync(new URL('../packages/agent/package.json', import.meta.url), 'utf8'));
if (![version, agent_version].every(value => typeof value === 'string' && /^[\w.+-]+$/u.test(value))) throw Error('Invalid CLI version');
/** 打包时直接输出到独立暂存目录，避免交叉编译覆盖本机入口。 */
export function build_cli(output, env = process.env) {
  execFileSync('go', ['build','-trimpath','-ldflags',`-s -w -X main.version=${version} -X main.agent_version=${agent_version}`,'-o',output,'./cmd/downcity'], {
  cwd: new URL('.',import.meta.url), stdio:'inherit', env:{...env,CGO_ENABLED:'0'},
});
}

if (import.meta.main) build_cli('./dist/');
