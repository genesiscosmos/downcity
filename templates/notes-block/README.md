# Notes Block

默认入口为 `src/block.ts`，具名导出 `title`、`description` 和 `initialize`，身份由目录提供。可选 `src/renderer.tsx` 提供 Desktop 界面，使用明确的布尔字面量 `capabilities` 契约与宿主 `ui.components`，无需 `block.json`。共享类型与界面模块都在 `src/`，目录可按业务自行组织。

```sh
city block install ./notes-block --json
city block inspect notes_block --json
city block reload notes_block --json
city block update notes_block --json
```

安装后的可编辑源码位于产品的 `blocks/notes_block/src/`，普通配置为唯一的 `config.toml`，不可变构建在 `dist/`，业务数据在 `data/`，宿主记录在 `.runtime/`。Reload 应用安装目录中的编辑，update 显式同步保存来源。离线准备不执行入口或启动宿主。

本模板只提供 `notes.list` 宿主动作，不注册模型动作，不写入数据。多宿主时可在可选 `block.json` 的 `renderers` 中显式声明其他协议；`ui/acme_web/renderer.ts` 仅为协议入口示例，Downcity 没有其适配器，不编译或执行。后端不会导入界面。

## English

`src/block.ts` exports `title`, `description` and `initialize` by name. The directory supplies the Block ID. Optional `src/renderer.tsx` declares literal boolean `capabilities` and uses host UI components. No manifest is required. Shared types and views live in `src/`; authors can organize internal modules as needed.

Install this directory with the commands above. The product stores editable source, immutable builds, unique configuration, scoped business data and runtime records in `blocks/notes_block/`. Reload applies installed edits; update explicitly synchronizes the saved source. Offline preparation does not execute entries or start a host.

The sample exposes only the `notes.list` host action, with no model action or persistent write. An optional `block.json` can declare multiple renderer protocols. The Acme entry is a declaration example with no Downcity adapter and is not compiled or executed. Check declared SDK/React versions against your host, then run `npm run typecheck` with the declared dependencies installed.
