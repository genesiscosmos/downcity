#!/usr/bin/env node

/**
 * downcity / city CLI 入口。
 *
 * 关键点（中文）
 * - npm、pnpm、yarn 生成的 bin shim 可能会把 `process.argv[1]` 指向真实 JS 文件。
 * - 因此 City 与 Downtown 使用独立入口文件，不再依赖 shim 名称做运行时分发。
 * - `-v/--version` 保持轻量路径，避免版本查询加载本地 SQLite 等运行时依赖。
 */

import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { resolve_invoked_name } from "./city/InvokedName.js";
import { resolveCliLocale, setCliLocale } from "@/shared/CliLocale.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const argv = process.argv.slice(2);

const locale = resolveCliLocale({ argv });
setCliLocale(locale);

// 纯根帮助直接读取随包构建的静态文本；窄终端和复杂参数交还 Commander 排版与校验。
const root_help = argv.length === 1 && argv[0] === "--help";
const localized_help = argv.length === 3 && argv[0] === "--lang" && ["zh", "en"].includes(argv[1]) && argv[2] === "--help";
if ((root_help || localized_help) && (process.stdout.columns ?? 80) >= 80) {
  const file = join(__dirname, `${resolve_invoked_name()}.${locale}.help.txt`);
  if (existsSync(file)) {
    process.stdout.write(readFileSync(file));
    process.exitCode = 0;
  } else {
    await run_city();
  }
} else if (argv.length === 1 && (argv[0] === "-v" || argv[0] === "--version")) {
  const package_json = JSON.parse(
    readFileSync(join(__dirname, "../package.json"), "utf-8"),
  ) as { version?: string };
  console.log(String(package_json.version || "unknown"));
} else {
  await run_city();
}

/** 非轻量命令在此边界装载完整运行时。 */
async function run_city(): Promise<void> {
  const { runDowncityCli } = await import("@/city/index.js");
  await runDowncityCli();
}
