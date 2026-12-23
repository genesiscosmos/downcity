/** City Block 的交互式制品管理器。 */

import prompts from "@/city/tui/Prompts.js";
import { BlockManagement, type ManagedBlock } from "./BlockManagement.js";
import { emitCliBlock } from "@/shared/CliReporter.js";

/** 打开 City 全局 Block 管理器。 */
export async function run_interactive_block_manager(): Promise<void> {
  while (true) {
    const manager = new BlockManagement();
    const catalog = await manager.list();
    const response = await prompts({
      type: "select",
      name: "selection",
      message: "Blocks",
      choices: [
        ...catalog.map((block) => ({
          title: block.title,
          description: [block.block_id, block.kind, block.status].join(" · "),
          value: `block:${block.block_id}`,
        })),
        { title: "操作", disabled: true },
        { title: "安装 Block", description: "从本地目录、Git URL 或 GitHub 安装", value: "install" },
        { title: "返回", value: "back" },
      ],
    });
    const selection = String(response.selection || "");
    if (!selection || selection === "back") return;
    if (selection === "install") {
      await run_interactive_install();
      continue;
    }
    const block_id = selection.startsWith("block:") ? selection.slice(7) : "";
    const block = await manager.resolve(block_id);
    if (block) await run_interactive_block_actions(block);
  }
}

/** 管理一个 Block 的全局配置与制品。 */
async function run_interactive_block_actions(block: ManagedBlock): Promise<void> {
  const response = await prompts({
    type: "select",
    name: "action",
    message: block.title,
    subtitle: block.description,
    choices: [
      { title: "配置说明", description: "使用 city block config 管理配置", value: "config" },
      ...(block.kind !== "builtin"
        ? [
            { title: "更新", description: "从已保存来源更新 Block", value: "update" },
            { title: "卸载", description: "删除本地 Block 制品", value: "uninstall" },
          ]
        : []),
      { title: "返回", value: "back" },
    ],
  });
  if (response.action === "config") {
    emitCliBlock({
      tone: "info",
      title: "Block config",
      summary: block.block_id,
      note: `使用 city block config ${block.block_id} --set 写入完整配置。代码来源的配置需通过 city block reload 应用。`,
    });
  }
  if (response.action === "update") {
    const installed = await new BlockManagement().refresh(block.block_id);
    emitCliBlock({ tone: installed.details?.error ? "error" : "info", title: `Block ${installed.status}`, summary: installed.block_id });
  }
  if (response.action === "uninstall") {
    const confirmed = await prompts({
      type: "confirm",
      name: "confirmed",
      message: `卸载 ${block.block_id}？`,
      initial: false,
    });
    if (confirmed.confirmed === true) {
      const removed = await new BlockManagement().uninstall(block.block_id);
      emitCliBlock({ tone: removed.details?.error ? "error" : "info", title: `Block ${removed.status}`, summary: removed.block_id });
    }
  }
}

/** 安装一个用户显式信任的 Block。 */
async function run_interactive_install(): Promise<void> {
  const source_response = await prompts({
    type: "text",
    name: "source",
    message: "Block 来源",
    subtitle: "本地目录、Git URL 或 github:owner/repo#ref",
  });
  const source = String(source_response.source || "").trim();
  if (!source) return;
  const trust_response = await prompts({
    type: "confirm",
    name: "trusted",
    message: "确认信任并安装该 Block 代码？",
    initial: false,
  });
  if (trust_response.trusted !== true) return;
  const installed = await new BlockManagement().install(source);
  emitCliBlock({ tone: installed.details?.error ? "error" : "info", title: `Block ${installed.status}`, summary: installed.block_id });
}
