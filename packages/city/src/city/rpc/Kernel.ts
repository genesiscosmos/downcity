/** 与传输无关的 SDK 调用。只对构建期登记的视图分派，不遍历客户端提供的对象路径。 */
import { z } from 'zod';
import { named_methods, type AsyncKey } from '../transport/MethodBinding.js';
import { manifest } from './Manifest.js';
import type { Resources } from './Resources.js';

export { max_bytes, rpc_operation } from './Wire.js';
import { max_bytes } from './Wire.js';

/** 仅标识响应超限，避免依据业务异常文案判断失败阶段。 */
export class RpcResultTooLarge extends Error {}

const result_schema = z.object({ value: z.json().optional() });

/** 本机和跨进程执行相同的结果约束。只在宿主计算一次业务结果大小。 */
export function checked_result(value: unknown, byte_limit = max_bytes) {
  const result = result_schema.parse({ value });
  if (Buffer.byteLength(JSON.stringify(result)) > byte_limit) throw new RpcResultTooLarge('RPC result too large');
  return result;
}

export const rpc_request = z.strictObject({
  resource: z.string(), id: z.string(), method: z.string(), args: z.record(z.string(), z.unknown()),
});
/** 所有传输均以同一种资源调用为输入。 */
export type Call = (input: z.infer<typeof rpc_request>) => Promise<unknown>;

/** 只关联受信方法本身，不修改实现，也不在运行时枚举原型链。 */
const projections = new WeakMap<object, z.ZodType>();
export function rpc<Output>(schema: z.ZodType<Output>) {
  return (method: (...args: never[]) => Promise<Output>, context: ClassMethodDecoratorContext) => {
    if (context.static || context.private || projections.has(method)) throw Error('Invalid RPC declaration');
    projections.set(method, schema);
  };
}

/** 仅在初始化时绑定公开方法。客户端和服务端从同一份 schema 恢复参数顺序。 */
export function resource<K extends keyof Resources>(kind: K, identity: z.ZodString, view: { /** 由宿主显式登记的资源类。 */ prototype: Resources[K] }) {
  type Target = Resources[K];
  type Method = AsyncKey<Target>;
  const schemas: Record<Method, z.ZodObject> = manifest[kind] as Record<Method, z.ZodObject>;
  const fields = Object.fromEntries(Object.entries<z.ZodObject>(schemas).map(([name, schema]) => [name, Object.keys(schema.shape)]));
  const binding = named_methods<Target>()<Method>(fields as Record<Method, string[]>);
  const results = new Map(binding.names.map(name => {
    const schema = projections.get(view.prototype[name] as object);
    if (!schema) throw Error(`Missing RPC projection: ${kind}.${name}`);
    return [name, schema] as const;
  }));
  type Resolve = (id: string, method: Method, args: Record<string, unknown>) => Promise<Target>;
  async function execute(resolve: Resolve, id: string, method: Method, args: Record<string, unknown>) {
    const target = await resolve(id, method, args);
    const value = await binding.invoke(target, method, args);
    return checked_result(results.get(method)!.parse(value));
  }
  return {
    /** 进程内已绑定资源类型与方法，跳过网络信封、二次分派和客户端解码。 */
    direct(id: string, resolve: Resolve) {
      const address = identity.parse(id);
      return binding.proxy(async (method, input) => {
        const args = schemas[method].parse(input);
        return (await execute(resolve, address, method, args)).value;
      });
    },
    proxy(id: string, call: Call) {
      identity.parse(id);
      return binding.proxy(async (method, args) => {
        const result = await call({ resource: kind, id, method, args: schemas[method].parse(args) });
        const value = result_schema.parse(result).value;
        return results.get(method)!.parse(value);
      });
    },
    bind(resolve: Resolve) {
      return async (input: z.infer<typeof rpc_request>) => {
        const method = binding.names.find(name => name === input.method);
        if (!method || input.resource !== kind) throw Error('Unknown RPC method');
        const args = schemas[method].parse(input.args);
        return execute(resolve, identity.parse(input.id), method, args);
      };
    },
  };
}

/** 先验证信封再定位公开视图；不持有领域对象实例。 */
export function dispatcher(handlers: Record<keyof Resources | 'interaction', Call>) {
  return async (raw: unknown) => {
    const input = rpc_request.parse(raw);
    if (!Object.hasOwn(handlers, input.resource)) throw Error('Unknown RPC resource');
    return handlers[input.resource as keyof typeof handlers](input);
  };
}
