#!/usr/bin/env node
/** Enforce the UI SDK boundary: application renderers consume styled SDK APIs, never Base UI. */
import { readdir, readFile, access } from "node:fs/promises";
import { dirname, resolve, relative } from "node:path";
import { fileURLToPath } from "node:url";

const sdk_directory = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const public_directory = resolve(sdk_directory, "../..");
const project_directory = resolve(public_directory, "..");
const targets = [
  resolve(project_directory, "private/apps/desktop/src/renderer"),
  resolve(public_directory, "packages/implementations/powers/src"),
];
const failures = [];

/** Scan source modules only; generated output and dependencies are outside this boundary. */
async function scan_directory(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const file_path = resolve(directory, entry.name);
    if (entry.isDirectory()) await scan_directory(file_path);
    else if (/\.[cm]?[jt]sx?$/.test(entry.name)) {
      const source = await readFile(file_path, "utf8");
      const imports = /(?:\bfrom\s*|\bimport\s*(?:\(\s*)?|\brequire\s*\(\s*)["'](@base-ui\/(?:react|components)[^"']*)["']/g;
      for (const match of source.matchAll(imports)) {
        const line = source.slice(0, match.index).split("\n").length;
        failures.push(`${relative(project_directory, file_path)}:${line}: ${match[1]}`);
      }
    }
  }
}

for (const target of targets) {
  try { await access(target); } catch { continue; }
  await scan_directory(target);
}
if (failures.length) {
  console.error("Application renderers must import reusable UI from @downcity/ui:\n" + failures.join("\n"));
  process.exitCode = 1;
} else console.log("UI import boundary verified: Desktop and Power renderers use SDK APIs.");
