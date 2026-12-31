/** Resolve projections of internal methods before tree shaking declarations. */
import ts from 'typescript';
import { resolve } from 'node:path';
import { writeFile, rm } from 'node:fs/promises';
import { build } from 'tsup';

/** 两次声明打包都按依赖包的 exports 解析，不能猜测 monorepo 的 bin 路径。 */
export function declarations(...names) {
  const entry = resolve('src/index.ts');
  const options = { moduleResolution: ts.ModuleResolutionKind.NodeNext, customConditions: ['downcity-client-build'] };
  return Object.fromEntries(names.map(name => {
    const { resolvedModule } = ts.resolveModuleName(name, entry, options, ts.sys, undefined, undefined, ts.ModuleKind.ESNext);
    if (!resolvedModule?.resolvedFileName.endsWith('.d.ts')) throw new Error(`Missing declaration export: ${name}`);
    return [name, [resolvedModule.resolvedFileName]];
  }));
}

/** 只保留业务签名，去掉宿主构造器和内部索引类型。 */
export async function build_contract() {
  const file = 'bin/index.d.ts';
  const program = ts.createProgram([file], { strict: true, module: ts.ModuleKind.NodeNext, target: ts.ScriptTarget.ES2022 });
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(file);
  const result = ts.transform(source, [context => {
    function visit(node) {
      if (node.parent?.name?.text === 'CityAccess' && (ts.isConstructorDeclaration(node) || node.modifiers?.some(m => m.kind === ts.SyntaxKind.ProtectedKeyword))) return undefined;
      if (ts.isTypeReferenceNode(node) && node.typeName.getText() === 'ReturnType' && ts.isFunctionTypeNode(node.typeArguments[0])) return visit(node.typeArguments[0].type);
      if (ts.isTypeReferenceNode(node) && node.typeName.getText() === 'Pick' && (!node.getText().includes('keyof') || node.parent?.name?.text === 'InteractionClient')) {
        const type = checker.getTypeAtLocation(node);
        const members = type.getProperties().map(prop => checker.getPropertyOfType(checker.getTypeAtLocation(node.typeArguments[0]), prop.name)?.valueDeclaration);
        if (members.length && members.every(m => m && m.getSourceFile() === source && (ts.isMethodDeclaration(m) || ts.isMethodSignature(m) || ts.isPropertySignature(m)))) {
          // 索引属性也需展开；方法参数沿用原节点，不能在签名遍历期间递归打开新的词法作用域。
          return ts.factory.createTypeLiteralNode(members.map(m => ts.isPropertySignature(m)
            ? ts.factory.updatePropertySignature(m, m.modifiers, m.name, m.questionToken,
                m.type && ts.isIndexedAccessTypeNode(m.type) ? visit(m.type) : m.type)
            : ts.factory.createMethodSignature(undefined, m.name, m.questionToken, m.typeParameters, m.parameters, m.type)));
        }
      }
      if (ts.isIndexedAccessTypeNode(node) && /^(CityCore|AgentResources|SessionResources|SessionArchives)\[/.test(node.getText())) {
        const type = checker.getTypeAtLocation(node);
        if (type.getCallSignatures().length) return checker.typeToTypeNode(type, source, ts.NodeBuilderFlags.NoTruncation);
      }
      return ts.visitEachChild(node, visit, context);
    }
    return visit;
  }]);
  const input = `bin/contract-${process.pid}.d.ts`;
  await writeFile(input, ts.createPrinter().printFile(result.transformed[0]));
  result.dispose();
  try {
    await build({ entry: { index: input }, format: ['esm'], outDir: 'bin', dts: { only: true, compilerOptions: { paths: declarations('@downcity/downtown', '@downcity/downtown/contracts') } } });
  } finally { await rm(input); }
}
