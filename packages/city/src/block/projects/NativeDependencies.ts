/**
 * City 管理的 npm 工程。仅预览阶段解析版本；加载只消费已经批准的锁和本地缓存。
 * 工程源码、npm 下载缓存和运行目录分开，SDK 仍由加载器提供。
 */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs/promises";
import { createRequire, isBuiltin } from "node:module";
import path from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import type { NativeSnapshot } from "./BlockProject.js";

const run = promisify(execFile);
const require = createRequire(import.meta.url);
const npm_dir = path.dirname(require.resolve("npm/package.json"));
const package_name = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/u;
const range = /^[~^]?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u;
const manifest = z.strictObject({ dependencies: z.record(z.string(), z.string()) });

/** 只接受 registry 包；拒绝路径、别名、脚本、作者锁及覆盖宿主 SDK。 */
export function native_manifest(text?: string) {
  if (text === undefined) return {};
  const { dependencies } = manifest.parse(JSON.parse(text));
  const entries = Object.entries(dependencies);
  if (!entries.length || entries.length > 32) throw new Error("native_dependency_count");
  for (const [name, spec] of entries) {
    if (!package_name.test(name) || name.length > 214 || name === "@downcity/city" || isBuiltin(name) || !range.test(spec))
      throw new Error(`native_dependency_invalid: ${name}`);
  }
  return dependencies;
}

/** 受管 CLI 不继承用户配置、凭据、PATH 或 Node 预加载参数。 */
async function npm(dir: string, cache: string, resolve: boolean, signal: AbortSignal, offline = false) {
  signal.throwIfAborted();
  dir = await fs.realpath(dir);
  cache = await fs.realpath(cache);
  const args = ["--permission", `--allow-fs-read=${npm_dir}`, `--allow-fs-read=${dir}`, `--allow-fs-write=${dir}`,
    `--allow-fs-read=${cache}`, `--allow-fs-write=${cache}`];
  if (!offline && process.env.npm_config_offline !== "true" && process.allowedNodeEnvironmentFlags.has("--allow-net")) args.push("--allow-net");
  try {
    await run(process.execPath, [...args, path.join(npm_dir, "bin/npm-cli.js"),
      ...(resolve ? ["install", "--package-lock-only"] : ["ci"]), "--ignore-scripts", "--no-bin-links", "--no-audit", "--no-fund",
      "--registry=https://registry.npmjs.org/", "--engine-strict", "--fetch-retries=1", "--cache", cache,
      offline || process.env.npm_config_offline === "true" ? "--offline" : "--prefer-offline"], {
      cwd: dir, signal, timeout: 120_000, maxBuffer: 1024 * 1024,
      env: { HOME: dir, CI: "true", npm_config_userconfig: path.join(dir, ".user"), npm_config_globalconfig: path.join(dir, ".global") },
    });
  } catch {
    signal.throwIfAborted();
    throw new Error(offline ? "native_dependency_cache_unavailable" : "native_dependency_install_failed");
  }
}

/** 验证完整传递依赖图，锁文件由宿主生成，不接受调用者提交。 */
function review_lock(lock: string) {
  if (Buffer.byteLength(lock) > 524288) throw new Error("native_lock_limit");
  const { lockfileVersion, packages } = JSON.parse(lock);
  if (lockfileVersion !== 3 || !packages?.[""]) throw new Error("native_lock_invalid");
  const versions: Record<string, string> = {};
  for (const key of Object.keys(packages)) {
    if (!key) continue;
    const item = packages[key];
    if (!/^(?:node_modules\/(?:@[\w.-]+\/)?[\w-][\w.-]*\/)*node_modules\/(?:@[\w.-]+\/)?[\w-][\w.-]*$/u.test(key)
        || !/^https:\/\/registry\.npmjs\.org\/[^?#\\]+\.tgz$/u.test(item.resolved) || !/^sha512-[A-Za-z0-9+/]+=*$/u.test(item.integrity)
        || key.endsWith("node_modules/@downcity/city") || item.link || item.hasInstallScript || item.inBundle || typeof item.version !== "string") throw new Error(`native_dependency_unsupported: ${key}`);
    versions[key] = item.version;
  }
  return versions;
}

/** 审批绑定实际落盘内容，包含资源文件。拒绝符号链接与原生二进制。 */
async function fingerprint(root: string, signal: AbortSignal) {
  const hash = createHash("sha256");
  let bytes = 0;
  let count = 0;
  async function visit(dir: string) {
    for (const name of (await fs.readdir(dir)).sort()) {
      signal.throwIfAborted();
      const file = path.join(dir, name);
      const stat = await fs.lstat(file);
      if (++count > 32000 || stat.isSymbolicLink() || name === "binding.gyp" || name.endsWith(".node")) throw new Error("native_dependency_unsupported");
      if (stat.isDirectory()) await visit(file);
      else {
        if (!stat.isFile() || (bytes += stat.size) > 128 * 1024 * 1024) throw new Error("native_dependency_limit");
        if (name === "package.json" && /(?:^|[\\/])node_modules[\\/](?:@[^\\/]+[\\/])?[^\\/]+$/u.test(dir)) {
          const { scripts } = JSON.parse(await fs.readFile(file, "utf8"));
          if (scripts?.install || scripts?.preinstall || scripts?.postinstall) throw new Error("native_install_script_unsupported");
        }
        hash.update(JSON.stringify([path.relative(root, file), stat.size])).update(await fs.readFile(file));
      }
    }
  }
  await visit(root);
  return hash.digest("hex");
}

/** 在单独的 npm 工作目录内准备依赖。编译与执行都使用标准 node_modules。 */
export async function prepare_native(dir: string, cache: string, dependencies: Record<string, string>, signal: AbortSignal, approved?: NativeSnapshot) {
  const work = path.join(dir, "npm");
  await fs.mkdir(work);
  await fs.writeFile(path.join(work, "package.json"), JSON.stringify({ name: "city-project", private: true, dependencies }));
  const lock_path = path.join(work, "package-lock.json");
  if (approved) {
    await fs.writeFile(lock_path, approved.lock);
  } else await npm(work, cache, true, signal);
  const lock = await fs.readFile(lock_path, "utf8");
  const versions = review_lock(lock);
  await npm(work, cache, false, signal, !!approved);
  const modules = path.join(dir, "node_modules");
  await fs.rename(path.join(work, "node_modules"), modules);
  const tree = await fingerprint(modules, signal);
  if (approved && approved.tree !== tree) throw new Error("native_dependency_mismatch");
  return { snapshot: { lock, tree }, versions };
}
