/**
 * 原生调用目录和类型声明共享公开路径。叶子只存真实 Action ID，不持有实例。
 * 完整名称始终优先；分组不会覆盖方法，短名冲突时仍可使用带点的原始键。
 */
export type ActionDirectory = Map<string, string | ActionDirectory>;

/** 先放完整键，再展开普通路径，最后处理与 Block 同名的前缀。 */
export function action_directory(block: string, names: string[]): ActionDirectory {
  const root: ActionDirectory = new Map();
  const prefix = `${block}.`;
  const ordered = names.filter(name => name !== "then").sort();
  for (const name of ordered) root.set(name, name);
  const paths = ordered.filter(name => name.includes("."));
  paths.sort((a, b) => Number(a.startsWith(prefix)) - Number(b.startsWith(prefix)));
  expand: for (const name of paths) {
    const path = name.startsWith(prefix) ? name.slice(prefix.length) : name;
    if (name.startsWith(prefix) && root.has(path)) continue;
    const parts = path.split(".");
    if (parts.some(part => !part || part === "then")) continue;
    let node = root;
    for (const part of parts.slice(0, -1)) {
      const child = node.get(part);
      if (typeof child === "string") continue expand;
      const group: ActionDirectory = child ?? new Map();
      node.set(part, group);
      node = group;
    }
    const leaf = parts.at(-1)!;
    if (!node.has(leaf)) node.set(leaf, name);
  }
  return root;
}
