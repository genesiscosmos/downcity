/**
 * 从显式方法清单生成 SDK 代理及反向分派。清单只决定参数如何搬运；
 * 调用方负责协议校验、资源定位和授权，绑定不缓存资源或连接身份。
 */
export type AsyncKey<T> = { [K in keyof T]-?: T[K] extends (...args: never[]) => Promise<unknown> ? K : never }[keyof T] & string;
/** 具名调用的字段个数必须匹配资源方法的参数个数。 */
export type ArgumentNames<F> = F extends (...args: infer A) => unknown ? readonly string[] & { /** 由原生方法约束的位置参数个数。 */ length: A['length'] } : never;
type Fields = Record<string, unknown>;
type MethodParams = readonly string[] | { /** 声明顺序与位置参数一致的具名字段。 */ fields: Fields };

function parameter_names(spec: MethodParams): readonly string[] {
  return 'fields' in spec ? Object.keys(spec.fields) : spec;
}

/** 只允许代理异步方法，保留原生参数、可选项和返回值签名。 */
export function method_proxy<T>() {
  return <K extends AsyncKey<T>>(names: readonly K[], call: (name: K, args: unknown[]) => Promise<unknown>): Pick<T, K> =>
    Object.fromEntries(names.map(name => [name, async (...args: unknown[]) => call(name, args)])) as Pick<T, K>;
}

/** 只绑定已选出的 SDK 方法。首参必须是资源 ID；其余参数（含取消信号）原样传递。 */
export function bind_id<T extends Record<string, (id: string, ...args: never[]) => Promise<unknown>>>(
  id: string, methods: T & { [K in keyof T]: Parameters<T[K]> extends [string, ...unknown[]] ? T[K] : never },
) {
  return Object.fromEntries(Object.entries(methods).map(([name, method]) => [name, method.bind(null, id)])) as {
    /** 仅移除已绑定的首参，保留原方法的可选参数和返回类型。 */
    [K in keyof T]: T[K] extends (id: string, ...args: infer A) => infer R ? (...args: A) => R : never;
  };
}

/** 位置参数与具名字段的双向映射。仅在受信任的模块初始化时读取清单键名。 */
export function named_methods<T>() {
  return <K extends AsyncKey<T>>(definitions: Record<K, MethodParams>) => {
    const names = Object.keys(definitions) as K[];
    const params = new Map(names.map(name => [name, parameter_names(definitions[name])] as const));
    return {
      names,
      proxy(call: (name: K, input: Fields) => Promise<unknown>) {
        return method_proxy<T>()(names, (name, args) =>
          call(name, Object.fromEntries(params.get(name)!.map((key, i) => [key, args[i]]))));
      },
      async invoke(target: Pick<T, K>, name: K, input: Fields): Promise<unknown> {
        const keys = params.get(name);
        if (!keys) throw new Error('Unknown SDK method');
        const fn = target[name];
        if (typeof fn !== 'function') throw new Error('Unavailable SDK method');
        return Reflect.apply(fn, target, keys.map(key => input[key]));
      },
    };
  };
}
