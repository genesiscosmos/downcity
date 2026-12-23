/**
 * Renderer metadata is an explicit author contract, never arbitrary TSX evaluation.
 * Convention entries must export a standalone literal `capabilities` object; complex
 * expressions and re-exports require an explicit block.json protocol declaration.
 */
import fs from "node:fs/promises";
import path from "node:path";
import ts from "typescript";
import { DESKTOP_REACT_RENDERER_PROTOCOL, validate_block_renderers } from "../../block/RendererBindings.js";
import { read_block_manifest } from "./BlockManifest.js";
import type { BlockRendererBindings } from "../../block/types/BlockRendererBinding.js";

/** Resolve declared bindings without importing renderer code or following TSX imports. */
export async function read_block_renderer_declarations(directory: string): Promise<BlockRendererBindings> {
  const manifest = await read_block_manifest(directory);
  if (manifest.renderers !== undefined) return validate_block_renderers(manifest.renderers);
  const entry = "src/renderer.tsx";
  const text = await fs.readFile(path.join(directory, entry), "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (text === null) return {};
  const source = ts.createSourceFile(entry, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const declarations = source.statements.filter(ts.isVariableStatement).filter((statement) => (statement.declarationList.flags & ts.NodeFlags.Const) !== 0 && statement.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword))
    .flatMap((statement) => [...statement.declarationList.declarations]).filter((declaration) => ts.isIdentifier(declaration.name) && declaration.name.text === "capabilities");
  let expression = declarations.length === 1 ? declarations[0]!.initializer : undefined;
  while (expression && (ts.isAsExpression(expression) || ts.isSatisfiesExpression(expression) || ts.isParenthesizedExpression(expression))) expression = expression.expression;
  if (!expression || !ts.isObjectLiteralExpression(expression)) throw new Error("src/renderer.tsx must export const capabilities = { ... } with literal boolean fields, or declare renderers in block.json");
  const capabilities: Record<string, boolean> = {};
  for (const field of expression.properties) {
    if (!ts.isPropertyAssignment(field) || (!ts.isIdentifier(field.name) && !ts.isStringLiteral(field.name)) || ![ts.SyntaxKind.TrueKeyword, ts.SyntaxKind.FalseKeyword].includes(field.initializer.kind)) throw new Error("Renderer capabilities only accept literal boolean properties; no spreads, calls or references");
    const key = field.name.text;
    if (Object.hasOwn(capabilities, key)) throw new Error(`Duplicate renderer capability: ${key}`);
    capabilities[key] = field.initializer.kind === ts.SyntaxKind.TrueKeyword;
  }
  return validate_block_renderers({ [DESKTOP_REACT_RENDERER_PROTOCOL]: { entry, capabilities } });
}
