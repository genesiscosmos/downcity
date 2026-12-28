/**
 * 同一份单文件契约的两个输出目标：宿主 ESM 绑定类元数据，Worker 只接收
 * 已审查的声明和调用清单。源码及 TypeScript 节点不进入公开契约。
 */
import ts from "typescript";
import type { WorkerModuleManifest } from "../WorkerModule.js";
import { single_file_program } from "./SingleFileProgram.js";
import { inspect_block } from "./InspectBlock.js";

/** 先校验注册名，避免无效请求触发工程读取。 */
export function validate_block_name(name: string): void {
  if (!/^(?!constructor$)[a-z][a-z0-9_-]{0,63}$/u.test(name)) throw new Error("block_name_invalid");
}

/** 宿主绑定静态元数据；生成的模块无需在运行时载入编译器。 */
export function host_source(name: string, source: string, plan: ReturnType<typeof inspect_block>): string {
  const { title, methods, events, persistent, socket } = plan;
  const metadata = JSON.stringify({ name, title, description: title, methods, events, persistent, socket });
  return `${source}\nObject.defineProperty(${title}, "metadata", {value:${metadata}});`;
}

/** 仅用于开发者构建可信源码，返回可写入 .mjs 的 ESM 文本，不执行它。 */
export function build_block(name: string, source: string): string {
  validate_block_name(name);
  const { cls, checker, options } = single_file_program(source);
  const body = host_source(name, source, inspect_block(cls, checker, "native"));
  return ts.transpileModule(body, { compilerOptions: options }).outputText;
}

/** 仅保留已检查的类型和类定义；隔离环境自行绑定 SDK。 */
function guest_declaration({ cls, types }: ReturnType<typeof single_file_program>) {
  const file = cls.getSourceFile();
  const local = ts.factory.updateClassDeclaration(cls, undefined, cls.name, undefined, cls.heritageClauses, cls.members);
  const printer = ts.createPrinter();
  return  [...types, local].map(node => printer.printNode(ts.EmitHint.Unspecified, node, file)).join("\n");
}

/** 仅将校验过的类声明放入隔离程序，基类只接收当前动作的请求端口，不提供宿主引用。 */
export function compile_worker_class(source: string, mode: "new" | "approved" = "new"): WorkerModuleManifest {
  const program = single_file_program(source);
  const plan = inspect_block(program.cls, program.checker, { worker: mode });
  const write = plan.methods.find(method => method.access === "write");
  if (write) throw new Error(`block_service_write_unsupported: ${write.name} requires a trusted host; Worker memory writes have no approval plan`);
  const { title, methods } = plan;
  const declaration = guest_declaration(program);
  const calls = methods.map(method => {
    const args = method.parameters.map(({name: key}) => `input[${JSON.stringify(key)}]`).join(",");
    return `${method.name}: {execute: async ({input,context}: any) => ({success:true, data:await new ${title}(context.http).${method.name}(${args})})}`;
  });
  return { title, description: title,
    actions: methods.map(signature => ({name: signature.name, description: signature.description, access: signature.access, signature, ...(signature.http ? {http: {url: signature.http}} : {})})),
    ...(plan.persistent ? { service: { title, methods, events: plan.events, socket: plan.socket } } : {}),
    body: plan.persistent ? declaration : `const actions = (() => { class Block { constructor(protected readonly request: {get():Promise<unknown>}) {} } function action(options?:unknown){return (fn:Function, context:ClassMethodDecoratorContext):void => {}}\n${declaration}\nreturn {${calls.join(",")}}; })();`,
  };
}
