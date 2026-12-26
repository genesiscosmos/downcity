/** 隔离单文件的最小 SDK 声明，不从磁盘解析宿主依赖。 */
export const block_source_sdk = `declare module "@downcity/city/block" {
  export class Event<T> { emit(fields: T, options?: { id: string }): Promise<void> }
  export function event(): (value: undefined, ctx: ClassFieldDecoratorContext) => void;
  export abstract class Block {
    protected connect(url: string, frame: Record<string, unknown> | null, message: (raw: unknown) => void | Promise<void>): void;
    protected readonly request: { get(): Promise<unknown> } }
  export function action(options?: {description?:string;http?:string;access?:"read"|"write"}): (fn:Function,ctx:ClassMethodDecoratorContext)=>void;
}`;
