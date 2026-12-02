/** 从真实编译入口生成静态 SVG；不维护第二份手写资源。 */
import { mkdir, writeFile } from "node:fs/promises";
import { get_static_svg } from "@downcity/icons";
import { icon_definitions } from "@downcity/icons/registry";
await mkdir(new URL("../dist/static/", import.meta.url), { recursive: true });
for (const definition of icon_definitions) {
  await writeFile(new URL(`../dist/static/${definition.id}.svg`, import.meta.url), get_static_svg(definition, { id_prefix: `dc-static-${definition.id}` }));
  if (definition.layered) await writeFile(new URL(`../dist/static/${definition.id}-layered.svg`, import.meta.url), get_static_svg(definition, { variant: "layered", id_prefix: `dc-static-${definition.id}-layered` }));
}
