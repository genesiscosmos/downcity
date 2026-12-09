/** Source-only bridge for offline data-layout maintenance. Never constructs a City or Agent. */
import fs from "node:fs";
import path from "node:path";
import { createRequire as create_require, registerHooks as register_hooks } from "node:module";
import { fileURLToPath as file_url_to_path, pathToFileURL as path_to_file_url } from "node:url";

/** Load only the current root lease, database adapter, schema and user repository. */
export async function load_layout_runtime() {
  const source_root = file_url_to_path(new URL("../../packages/city/src/", import.meta.url));
  const ts = create_require(path.join(source_root, "offline.cjs"))("typescript");
  const hook = register_hooks({
    resolve(specifier, context, next_resolve) {
      const parent = context.parentURL?.startsWith("file:") ? file_url_to_path(context.parentURL) : "";
      if (parent.startsWith(source_root)) {
        let target = specifier.startsWith("@/") ? path.join(source_root, specifier.slice(2))
          : specifier.startsWith(".") ? path.resolve(path.dirname(parent), specifier) : undefined;
        if (target?.endsWith(".js")) target = target.slice(0, -3) + ".ts";
        if (target && fs.existsSync(target)) return { url: path_to_file_url(target).href, shortCircuit: true };
      }
      return next_resolve(specifier, context);
    },
    load(url, context, next_load) {
      const filename = url.startsWith("file:") ? file_url_to_path(url) : "";
      if (filename.startsWith(source_root) && filename.endsWith(".ts")) return {
        format: "module", shortCircuit: true,
        source: ts.transpileModule(fs.readFileSync(filename, "utf8"), { compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext } }).outputText,
      };
      return next_load(url, context);
    },
  });
  try {
    const modules = await Promise.all(["local/resources/RootLease.ts", "local/database/LocalDatabase.ts", "local/database/LocalSchema.ts", "local/repositories/UserRepository.ts", "local/runtime/LocalDataLayout.ts"]
      .map(name => import(path_to_file_url(path.join(source_root, name)).href)));
    return Object.assign({}, ...modules);
  } finally { hook.deregister(); }
}
