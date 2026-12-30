/**
 * CLI 自更新模块。
 *
 * 关键说明（中文）
 * - 在 downcity 仓库内执行时，优先走本地 workspace 刷新全局安装
 * - 普通全局安装环境下，退化为 `npm install -g downcity@latest`
 * - 更新完成后建议重新运行 CLI，避免当前进程继续使用旧代码
 */

import { existsSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { spawn } from "node:child_process";

const CLI_PACKAGE_NAME = "downcity";

/**
 * 执行 CLI 自更新。
 */
export async function updateCli(cwd = process.cwd()): Promise<{
  mode: "workspace" | "npm";
  version: string;
}> {
  const workspaceRoot = findDowncityWorkspaceRoot(cwd);

  if (workspaceRoot) {
    // 复用仓库的依赖构建和四个入口安装规则，避免自更新再次绑定已移除的入口。
    await run(resolve_command_name("pnpm"), ["build:cli"], workspaceRoot);
    return {
      mode: "workspace",
      version: await readInstalledCliVersion(),
    };
  }

  await run(resolve_command_name("npm"), ["install", "-g", `${CLI_PACKAGE_NAME}@latest`], cwd);
  return {
    mode: "npm",
    version: await readInstalledCliVersion(),
  };
}

/**
 * 读取当前全局安装的 CLI 版本。
 */
export async function readInstalledCliVersion(): Promise<string> {
  try {
    const modules = (await capture(resolve_command_name("npm"), ["root", "-g"], process.cwd())).trim();
    const package_json = JSON.parse(await readFile(path.join(modules, CLI_PACKAGE_NAME, "package.json"), "utf8")) as {
      version?: string;
    };
    return String(package_json.version ?? "unknown");
  } catch {
    return "unknown";
  }
}

/**
 * 查找 downcity 仓库根目录。
 */
function findDowncityWorkspaceRoot(startDir: string): string | undefined {
  let current = path.resolve(startDir);

  while (true) {
    if (isDowncityWorkspaceRoot(current)) {
      return current;
    }

    const parent = path.dirname(current);
    if (parent === current) {
      return undefined;
    }
    current = parent;
  }
}

/**
 * 判断某个目录是否为 downcity monorepo 根目录。
 */
function isDowncityWorkspaceRoot(dir: string): boolean {
  const packageJsonPath = path.join(dir, "package.json");
  const workspacePath = path.join(dir, "pnpm-workspace.yaml");
  const cityPackagePath = path.join(dir, "packages", "city", "package.json");

  if (!existsSync(packageJsonPath) || !existsSync(workspacePath) || !existsSync(cityPackagePath)) {
    return false;
  }

  try {
    const packageJson = JSON.parse(readFileSync(packageJsonPath, "utf8")) as {
      name?: string;
    };
    return packageJson.name === "downcity";
  } catch {
    return false;
  }
}

/**
 * 运行命令并继承当前终端输出。
 */
function run(command: string, args: string[], cwd: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      stdio: "inherit",
      shell: false,
    });

    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) {
        resolve();
        return;
      }
      reject(new Error(`${command} ${args.join(" ")} exited with code ${code ?? "unknown"}`));
    });
  });
}

/**
 * 运行命令并采集 stdout。
 */
function capture(command: string, args: string[], cwd: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
      shell: false,
    });

    let stdout = "";
    let stderr = "";

    child.stdout.on("data", (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });

    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) {
        resolve(stdout);
        return;
      }
      reject(new Error(stderr.trim() || `${command} ${args.join(" ")} exited with code ${code ?? "unknown"}`));
    });
  });
}

/**
 * 根据目标平台解析可执行文件名。
 *
 * Windows 调用 npm 与 pnpm 时必须使用 `.cmd` shim；Node.js 可执行文件不需要后缀。
 */
export function resolve_command_name(
  name: "npm" | "pnpm" | "node",
  platform: NodeJS.Platform = process.platform,
): string {
  if (platform === "win32" && name !== "node") {
    return `${name}.cmd`;
  }
  return name;
}
