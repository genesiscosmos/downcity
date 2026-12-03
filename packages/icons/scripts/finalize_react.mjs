/** tsup 分块后为 React 公开入口保留客户端边界；纯图形与编辑模型不携带客户端指令。 */
import {readFile as read_file, writeFile as write_file, readdir as read_directory} from "node:fs/promises";
const react_root = new URL("../dist/react/", import.meta.url);
const entries = ["index.js", "editor/index.js", ...(await read_directory(new URL("icons/", react_root))).filter(name => name.endsWith(".js")).map(name => `icons/${name}`)];
for (const entry of entries) {
  const path = new URL(entry, react_root);
  const source = await read_file(path, "utf8");
  await write_file(path, `"use client";\n${source}`);
}
