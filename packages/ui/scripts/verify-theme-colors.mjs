/** 从 SDK 类型读取公共键；检查 Theme 键与内联工具类；应用可传入自己的配色文件校验覆盖项。 */
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const read = path => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');
const source = ts.createSourceFile('theme-colors.ts', read('types/theme-colors.ts'), ts.ScriptTarget.Latest);
export const color_keys = source.statements.flatMap(node => {
  if (!ts.isTypeAliasDeclaration(node) || !ts.isUnionTypeNode(node.type)) return [];
  return node.type.types.map(entry => {
    if (!ts.isLiteralTypeNode(entry) || !ts.isStringLiteral(entry.literal)) throw Error('Expected literal Theme color name');
    return entry.literal.text;
  });
});
const allowed = new Set(color_keys);
if (!allowed.size || allowed.size !== color_keys.length) throw Error('Theme color names must be unique');

/** 仅 --_ 前缀是实现私有的中间值，其他声明必须有 Theme 对应项。 */
export function verify_overrides(css) {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const [, key] of text.matchAll(/(--[\w-]+)\s*:/g)) {
    if (!key.startsWith('--_') && !allowed.has(key)) throw Error(`Unknown Theme color: ${key}`);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const file of process.argv.slice(2)) verify_overrides(readFileSync(file, 'utf8'));
  const entries = ['themes/colors.css', 'themes/components/feedback.css', ...readdirSync(new URL('../src/themes/definitions/', import.meta.url)).filter(n => n.endsWith('.css')).map(n => `themes/definitions/${n}`)];
  const declarations = new Set(entries.flatMap(path => [...read(path).matchAll(/(--[\w-]+)\s*:/g)].map(m => m[1])));
  const utilities = read('foundations/utilities.css');
  for (const key of color_keys) {
    if (!declarations.has(key)) throw Error(`Missing Theme color: ${key}`);
    if (!utilities.includes(`--color-${key.slice(2)}: var(${key});`)) throw Error(`Missing inline utility for ${key}`);
  }
  console.log(`Theme: ${allowed.size} common colors; inline utilities verified; ${process.argv.length - 2} app override files.`);
}
