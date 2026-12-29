/** 本机管理方法索引。领域按批次装配，重绑只替换自身的方法，不改变网络 RPC 暴露范围。 */
type Handler = (input: Record<string, unknown>, signal?: AbortSignal) => Promise<unknown>;
/** 完整管理操作名及其执行器。 */
export type Binding = readonly [name: string, invoke: Handler];

/** 专有事务和流占用方法名，但由管理通道及资源服务处理。 */
export class ResourceRegistry {
  private readonly batches = new Map<string, readonly Binding[]>();
  private handlers = new Map<string, Handler>();
  private names: readonly string[] = [];

  constructor(private readonly reserved: readonly string[], bindings: readonly Binding[]) {
    this.install('domains', bindings);
  }

  get available_methods() { return this.names; }
  get(method: string) { return this.handlers.get(method); }

  /** 先构建完整索引；冲突时保留原目录和执行器。 */
  install(owner: 'domains' | 'remote_settings' | 'builtin_blocks', bindings: readonly Binding[]) {
    const batches = new Map(this.batches).set(owner, bindings);
    const handlers = new Map<string, Handler>();
    const names = new Set(this.reserved);
    for (const batch of batches.values()) {
      for (const [name, invoke] of batch) {
        if (names.has(name)) throw new Error(`Duplicate resource method: ${name}`);
        names.add(name);
        handlers.set(name, invoke);
      }
    }
    this.batches.set(owner, bindings);
    this.handlers = handlers;
    this.names = Object.freeze([...names]);
  }
}
