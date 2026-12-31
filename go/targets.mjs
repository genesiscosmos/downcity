/** npm 平台包与独立安装包的唯一目标矩阵。读取发布计划时不能依赖构建输出。 */
export const systems = new Map([['darwin', 'darwin'], ['linux', 'linux'], ['win32', 'windows']]);
export const cpus = new Map([['x64', 'amd64'], ['arm64', 'arm64']]);
export const platforms = [...systems.keys()].flatMap(os => [...cpus.keys()].map(cpu => `${os}-${cpu}`));
export function binary_name(target) {
  return `downcity-${target}${target.startsWith('win32-') ? '.exe' : ''}`;
}

export function platform_package(target) {
  if (!platforms.includes(target)) throw Error(`Unsupported CLI platform: ${target}`);
  return `@downcity/cli-${target}`;
}

/** 精确绑定同一次发布，避免主包与原生协议错配。 */
export function platform_dependencies(version) {
  return Object.fromEntries(platforms.map(target => [platform_package(target), version]));
}
