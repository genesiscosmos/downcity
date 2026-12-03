/**
 * Session 瞬时文件观察状态的共同规则。本地与 SSH 使用不同命名空间的真实路径键。
 * 状态由 Session 持有；适配器只在成功读到内容或成功提交后推进，淘汰后必须重新 read。
 */

/** 选择修改前置版本；显式版本不能绕过当前 Session 已经观察到的版本。 */
export function expected_file_version(versions: Map<string, string> | undefined, key: string, explicit?: string): string | undefined {
  const observed = versions?.get(key);
  if (explicit && versions && !observed) return undefined;
  if (explicit && observed && explicit !== observed) return undefined;
  return explicit ?? observed;
}

/** 登记成功观察；最多保留 512 个路径，失去记录只会要求重新读取。 */
export function observe_file_version(versions: Map<string, string> | undefined, key: string, version: string): void {
  if (!versions) return;
  versions.delete(key);
  versions.set(key, version);
  while (versions.size > 512) versions.delete(versions.keys().next().value!);
}
