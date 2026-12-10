# @downcity/icons

参数化功能图标、Downcity 官方风格头像、种子生成画廊与可嵌入的图形编辑器。功能图标使用 24 网格；头像和创作图标使用 422 × 422 圆角画布。普通图标入口不加载画廊、编辑器或 UI 组件。

| 入口 | 能力 | 运行环境 |
| --- | --- | --- |
| `@downcity/icons` | 功能图标的几何求值、静态 SVG 与 token | 无 React / DOM |
| `@downcity/icons/react`、`react/folder` 等 | React 功能图标 | React 18 / 19 |
| `@downcity/icons/avatar` | 官方风格头像生成与 SVG 导出 | 无 React / DOM |
| `@downcity/icons/gallery` | 种子生成、主体 / 装饰 / 配色目录 | 无 React / DOM |
| `@downcity/icons/editor` | 画布状态、手势、撤销、语句编辑和导出 | 纯数据；命中检测、PNG 与下载需要浏览器 |
| `@downcity/icons/react/editor` | `Editor`、`Scene` | React 18 / 19 与 `@downcity/ui` |

## 功能图标

```tsx
import { FolderIcon, SearchIcon, MessageIcon } from '@downcity/icons/react';
<FolderIcon className="size-4" />
<SearchIcon variant="layered" style={{color:'#557ea4',width:24,height:24}} />
```

导航图标覆盖对话、工作空间、通知、任务、技能、通讯、记忆、浏览器、邮件、设置。彩色版使用一条主轮廓与一块不透明色面，线重 1.25；Outline 线重 1.75，继承 `currentColor`。更多与新增保持单色。色面可通过 `--icon-front` 局部覆盖。

图标默认静止。标记 `motion_enabled: false` 的定义不分配动画时钟。支持动画的图标可以通过 `motion="auto"` 启用，并遵循 reduced-motion。样式与点击区域由父控件持有，图标不写入业务状态。

## React

```tsx
import { FolderIcon } from "@downcity/icons/react/folder";
import { CopyIcon, LoaderIcon } from "@downcity/icons/react";

<FolderIcon className="size-4" />
<FolderIcon className="size-6" variant="layered" />
<FolderIcon motion="auto" active={hovered || focus_visible} state="rest" />
<CopyIcon motion="auto" play_key={revision} />
<LoaderIcon motion="auto" running={pending} />
```

- `active` 由父按钮的 hover / focus-visible 状态提供；`play_key` 变化触发支持动画的图标单次播放。首次挂载不播放。
- Loader 仅在 `running`、`motion="auto"`、可见且非 reduced-motion 时旋转，宿主需提供文字状态。
- 无 `title` 时默认作为装饰隐藏；独立表达意义时提供名称。有名称的按钮内避免重复播报。
- 支持标准 SVG 属性与 ref，不添加 wrapper。

## 静态与 SSR

```ts
import { get_static_svg } from "@downcity/icons";
import { folder_definition } from "@downcity/icons/definitions/folder";
const svg = get_static_svg(folder_definition, { size: 24, variant: "layered", id_prefix: "project-folder" });
```

核心不依赖 React / DOM。React SSR 与静态导出使用同一几何求值。React 资源 ID 来自 `useId`，服务端与客户端需保持相同组件树与 `identifierPrefix`；合并静态 SVG 时，为每份图形设置文档内唯一的 `id_prefix`。也可以导入 `@downcity/icons/static/folder.svg`，由宿主构建器处理 URL。

动态场景显式导入 `@downcity/icons/registry`，`resolve_icon(name)` 只匹配当前registry中的canonical ID，未知名字稳定回退 message。不读取任意路径、URL 或旧库名称。常规组件不导入 registry；逐图标和具名导入均可 tree-shaking。

## 官方风格头像

```ts
import { avatar } from "@downcity/icons/avatar";

const shapes = avatar.generate("agent_ada");
const random_avatar = avatar.generate();
const svg = avatar.to_svg(shapes, { size: 256 });
```

`avatar.generate(seed?)` 使用 Downcity 的几何人物、色块背景和内置配色，返回可编辑的 `Shape[]`，不加入官方 Logo。种子去除两端空白；相同非空种子生成相同图形与场景内 ID，省略、空字符串和纯空白种子随机生成。结果可直接传入 `<Scene mode="avatar" shapes={shapes} />`，也可交给无框架编辑模型继续修改。

`avatar.to_svg(shapes, { size? })` 返回独立的圆角头像 SVG，默认 1024 像素，`size` 必须为 1–8192 的整数。生成和 SVG 导出在浏览器与服务端均可使用，不加载 React、UI 或编辑器，不调用网络或模型。PNG 转换继续使用浏览器端的 `svg_to_png`。

## 种子画廊

```ts
import { gallery, icon_gallery, Gallery, GalleryError } from "@downcity/icons/gallery";

const pinned_avatar = gallery.generate("Ada", { shape: "scallop" });
const pinned = gallery.generate("Ada", {
  shape: gallery.shape_names[0],
  mark: gallery.mark_names[0],
  palette: gallery.palette_names[0],
});
const artwork = icon_gallery.generate("Boat");
```

种子会去除两端空白。非空种子确定性生成相同场景，包含稳定的场景内 ID；空种子随机生成。`shape`、`mark`、`palette` 可单独固定，其他维度继续按种子选择。`shape_names`、`mark_names`、`palette_names` 提供可选名称；未知非空名称抛出 `GalleryError`，包含 `dimension`、`value` 与 `known`。

自定义目录使用 `new Gallery(shapes, marks, palettes, composer)`。每个目录非空且名称唯一；`composer` 接收选中的部件及 `rng`，返回 `Shape[]`。内置目录不包含官方 Downcity mark。

## React 编辑器

```sh
pnpm add @downcity/icons @downcity/ui react react-dom
```

```tsx
import { Editor, Scene } from "@downcity/icons/react/editor";
import "@downcity/ui/components.css";

<Editor
  initial_seed="Ada"
  initial_mode="avatar"
  on_change={(shapes, mode) => save_scene(shapes, mode)}
/>
```

在已配置 Downcity UI 主题的 React 应用中使用。Tailwind v4 还需扫描发布编辑器中的布局类；在应用样式中添加相对路径正确的 `@source "../node_modules/@downcity/icons/dist";`。界面沿用 `@downcity/ui` 的 Button、Input、Select 与宿主主题，不包含 Next、全局页面 CSS 或字体。

- 头像与创作图标分别保留画布与最近 40 次撤销历史。
- 填色支持点击图形换色，或拖动直线填充左侧半平面；另有笔、擦除、线、弧和三档线宽。
- 画布获得焦点时可用 Cmd / Ctrl Z 撤销；输入框保留文字撤销。
- 提供小、大尺寸实时预览，SVG 与 1024 × 1024 PNG 下载。
- 名字或种子在生成区使用；编辑语句单独应用，例如“小船”“再大一点”“往下一点”。语句由内置规则解析，不调用远程模型。

`initial_seed`、`initial_mode`、`initial_params` 只在挂载时读取。省略种子时从空画布开始；传空字符串时随机生成。重建编辑会话可更换 React `key`。SSR 使用非空种子或空画布，随机初始场景应仅在客户端挂载以保持水合一致。`on_change(shapes, mode)` 在提交、撤销及切换模式时返回当前场景副本，拖动预览不触发保存。

只展示作品可用 `<Scene mode="avatar" shapes={shapes} aria-label="头像" />`，其余标准 SVG 属性与 ref 均透传；容器决定尺寸。

## 无框架编辑与导出

```ts
import { create_editor_state, commit_scene, undo_scene, scene_from_prompt, scene_to_svg } from "@downcity/icons/editor";

let state = create_editor_state("avatar", shapes);
state = commit_scene(state, scene_from_prompt("小船", state.mode, state.shapes, 0));
state = commit_scene(state, scene_from_prompt("再大一点", state.mode, state.shapes, 0));
state = undo_scene(state);
const svg = scene_to_svg(state.mode, state.shapes, 1024);
```

手势 API 为 `begin_gesture` → `move_gesture` → `end_gesture`，`cancel_gesture` 放弃临时操作，`visible_shapes` 返回临时预览。命中函数由调用方传入；浏览器可使用 `top_hit`。`scene_to_svg` 在无 DOM 环境可用，输出尺寸为 1–8192 的整数。`svg_to_png`、`save_blob` 与 Path2D 命中检测需要浏览器。

## 构建与验收

在公开仓库根目录使用 Node.js 24.22.3+ 和 pnpm 10.34.9：

```sh
pnpm install --frozen-lockfile
pnpm --filter @downcity/icons build
pnpm --filter @downcity/icons typecheck
pnpm --filter @downcity/icons test
```

官网[图标与头像](https://downcity.ai/resources/icons/)可搜索、预览与下载原创图标，也可用种子或随机生成头像并导出 SVG。UI 文档的[图形编辑器](https://downcity.ai/ui/components/icon-editor/)可编辑头像和创作图形，下载 SVG 或 PNG。

交互工具使用公开包入口与 `@downcity/ui` 控件。具备联合开发仓库访问权限时，在联合仓库根目录检查 Homepage：

```sh
pnpm -C private/apps/homepage check:docs-structure
pnpm -C private/apps/homepage check:ui-catalog
pnpm -C private/apps/homepage typecheck
pnpm -C private/apps/homepage build
```

MIT。
