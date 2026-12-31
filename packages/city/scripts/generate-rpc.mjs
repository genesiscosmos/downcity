/** 从公开资源的 TypeScript 签名生成固定调用表。无法可靠编码的形状在构建时拒绝。 */
import ts from 'typescript';
import { go_rpc } from './go-rpc.mjs';
import { rpc_signature } from './rpc-contract.mjs';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../src/city/rpc/', import.meta.url));
// 客户端定义跨语言版本和目录顺序；可调用方法仍只由宿主显式注册。
const { versions, permissions, max_bytes, max_pending, protocol_header, rpc_operation } = JSON.parse(readFileSync(new URL('../../client/protocol.json', import.meta.url), 'utf8'));
if (!Number.isSafeInteger(max_pending) || max_pending < 1 || !Number.isSafeInteger(max_bytes) || max_bytes <= 0 || !/^[a-z-]+$/.test(protocol_header) || !/^[a-z.]+$/.test(rpc_operation)
    || !['protocol', 'session', 'interaction'].every(key => Number.isSafeInteger(versions[key]) && versions[key] > 0)
    || Object.keys(versions).length !== 3 || !permissions.length || new Set(permissions).size !== permissions.length
    || !permissions.every(name => /^[a-z]+(?:\.[a-z]+)+$/.test(name))) throw Error('Invalid City protocol');
function emit(path, text) {
  if (existsSync(path) && readFileSync(path, 'utf8') === text) return;
  if (process.argv.includes('--check') || process.env.GITHUB_ACTIONS === 'true') throw Error(`Stale ${path}. Run node scripts/generate-rpc.mjs.`);
  writeFileSync(path, text);
}
emit(root + 'Wire.ts', `/** 由 scripts/generate-rpc.mjs 从 Client 协议生成，请勿手改。 */
export const max_bytes = ${max_bytes};
export const max_pending = ${max_pending};
export const protocol_header = '${protocol_header}';
export const rpc_operation = '${rpc_operation}';
export const contracts = Object.freeze(${JSON.stringify(versions)});
export const city_token_permissions = ${JSON.stringify(permissions)} as const;
`);
const contract = Object.create(null);
let receipt_type;
const program = ts.createProgram([root + 'Resources.ts'], {
  module: ts.ModuleKind.NodeNext, target: ts.ScriptTarget.ES2022, strict: true, skipLibCheck: true,
});
const checker = program.getTypeChecker();
const source = program.getSourceFile(root + 'Resources.ts');
const diagnostics = [...program.getSyntacticDiagnostics(source), ...program.getSemanticDiagnostics(source)];
if (diagnostics.length) throw Error(diagnostics.map(d => ts.flattenDiagnosticMessageText(d.messageText, '\n')).join('\n'));
const registry = source.statements.find(item => ts.isInterfaceDeclaration(item) && item.name.text === 'Resources');
const lines = ['/** 由 scripts/generate-rpc.mjs 从资源和 SDK 声明生成，请勿手改。 */', "import { z } from 'zod';", 'export const manifest = {'];
function name_of(symbol) {
  const name = symbol.name;
  if (!/^[a-z][a-z0-9_]*$/.test(name) || name === 'then' || name in Object.prototype) throw Error(`Invalid RPC name: ${name}`);
  return name;
}
// TypeScript 与 Go 共同消费公开签名。输入保持严格对象，不接受任意宿主对象。
function input_schema(shape, root = false) {
  let schema;
  if (shape.nullable || shape.values) throw Error('Unsupported RPC argument variant');
  switch (shape.type) {
    case 'string': case 'number': case 'boolean': case 'json':
      schema = `z.${shape.type}()`;
      break;
    case 'array':
      schema = `z.array(${input_schema(shape.items)})`;
      break;
    case 'object': {
      const fields = Object.entries(shape.fields).map(([name, field]) => {
        if (name in Object.prototype || (!root && (field.type !== 'string' || field.optional))) {
          throw Error(`Unsupported RPC field: ${name}`);
        }
        return `${name}: ${input_schema(field)}`;
      });
      schema = `z.strictObject({ ${fields.join(', ')} })`;
      break;
    }
    default: throw Error(`Unsupported RPC argument: ${shape.type}`);
  }
  return shape.optional ? `${schema}.optional()` : schema;
}
for (const resource of checker.getTypeAtLocation(registry).getProperties()) {
  const kind = name_of(resource);
  lines.push(`  ${kind}: {`);
  for (const member of checker.getTypeOfSymbol(resource).getProperties()) {
    const node = member.valueDeclaration;
    if (!node || ts.getCombinedModifierFlags(node) & (ts.ModifierFlags.Private | ts.ModifierFlags.Protected) || ts.isPrivateIdentifier(node.name)) continue;
    const method = name_of(member);
    const calls = checker.getTypeOfSymbol(member).getCallSignatures();
    if (!ts.isMethodDeclaration(node) || calls.length !== 1 || node.typeParameters || !checker.getPromisedTypeOfPromise(calls[0].getReturnType())) throw Error(`Expected one asynchronous RPC method: ${kind}.${method}`);
    if (kind === 'session' && method === 'receipt') receipt_type = checker.getPromisedTypeOfPromise(calls[0].getReturnType());
    // 资源新增方法必须同时声明允许离开宿主的结果，不能靠公开可见性自动发布。
    const decorators = ts.getDecorators(node) ?? [];
    const declaration = decorators[0]?.expression;
    if (decorators.length !== 1 || !ts.isCallExpression(declaration) || declaration.expression.getText(source) !== 'rpc' || declaration.arguments.length !== 1) {
      throw Error(`Expected @rpc(output) on ${kind}.${method}`);
    }
    if (node.parameters.some(param => !ts.isIdentifier(param.name) || param.dotDotDotToken)) {
      throw Error(`Unsupported RPC signature: ${kind}.${method}`);
    }
    const signature = rpc_signature(checker, node, checker.getPromisedTypeOfPromise(calls[0].getReturnType()));
    contract[`${kind}.${method}`] = signature;
    lines.push(`    ${method}: ${input_schema(signature.input, true)},`);
  }
  lines.push('  },');
}
// 流与命令依赖宿主事务。仅从显式 @rpc 标记的公开处理器读取静态模板。
lines.push('} as const;', '', 'export const sdk_methods = [');
const names = new Set();
const routes = new Set();
for (const file of ['SessionRoutes', 'InteractionsRoutes', 'PromptBlockRoutes', 'ArchivedSessionRoutes']) {
  const filename = `${root}../transport/http/routes/${file}.ts`;
  const tree = ts.createSourceFile(filename, readFileSync(filename, 'utf8'), ts.ScriptTarget.Latest, true);
  function collect(node) {
    if (ts.isExpressionStatement(node)) {
      const tag = ts.getJSDocTags(node).find(tag => tag.tagName.text === 'rpc');
      if (tag) {
        const expr = node.expression;
        const name = tag.comment;
        if (typeof name !== 'string' || !/^[a-z][a-z_]*\.[a-z][a-z_]*$/.test(name) || names.has(name)
          || !ts.isCallExpression(expr) || !ts.isPropertyAccessExpression(expr.expression)
          || expr.expression.expression.getText(tree) !== 'app' || !ts.isStringLiteral(expr.arguments[0])) {
          throw Error(`Invalid RPC registration in ${file}: ${name}`);
        }
        const verb = expr.expression.name.text.toUpperCase();
        const path = expr.arguments[0].text;
        const key = `${verb} ${path}`;
        if (!['POST', 'GET', 'DELETE'].includes(verb) || routes.has(key)
          || !/^\/api\/sdk\/(sessions|archived-sessions|interactions)(\/(?:[a-z-]+|:session_id|:channel_id))*$/.test(path)) {
          throw Error(`Invalid RPC route: ${key}`);
        }
        names.add(name);
        routes.add(key);
        lines.push(`  ${JSON.stringify([...name.split('.'), path, verb])},`);
      }
    }
    ts.forEachChild(node, collect);
  }
  collect(tree);
}
const text = [...lines, '] as const;', ''].join('\n');
emit(root + 'Manifest.ts', text);

// Go 调用绑定仅包含显式注册的资源，不将 HTTP 路径扩展成任意执行入口。
// 从公开回执返回类型派生允许传出的字段。新增嵌套对象必须先定义明确的投影。
function scalar_fields(type, exclude) {
  const fields = type.getProperties().filter(field => field.name !== exclude);
  for (const field of fields) {
    const value = checker.getTypeOfSymbol(field);
    if (!(value.isUnion() ? value.types : [value]).every(part => part.flags &
      (ts.TypeFlags.StringLike | ts.TypeFlags.BooleanLike | ts.TypeFlags.Null))) {
      throw Error(`Unsupported receipt field: ${field.name}`);
    }
  }
  return fields.map(name_of);
}
const address_type = checker.getTypeOfSymbol(receipt_type.getProperty('session_address'));
const quoted = values => values.map(value => JSON.stringify(value)).join(', ');
const revisions = Object.entries(versions).map(([key, version]) => `"${key}": ${version}`).join(', ');
emit(new URL('../../../go/city/protocol_generated.go', import.meta.url), `// Code generated by packages/city/scripts/generate-rpc.mjs; DO NOT EDIT.
package city

const max_bytes = ${max_bytes}
const max_pending = ${max_pending}
const protocol_header = "${protocol_header}"
const rpc_operation = "${rpc_operation}"

var contract_versions = map[string]int{${revisions}}
var directory_permissions = []string{${quoted(permissions)}}

var receipt_fields = []string{${quoted(scalar_fields(receipt_type, 'session_address'))}}
var address_fields = []string{${quoted(scalar_fields(address_type))}}
`);

emit(new URL('../../../go/city/rpc_contract.json', import.meta.url), JSON.stringify(contract, null, 2) + '\n');
emit(new URL('../../../go/city/rpc_generated.go', import.meta.url), go_rpc(contract));
