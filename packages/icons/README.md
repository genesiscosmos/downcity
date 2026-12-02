# @downcity/icons

已补齐 **Navbar 10个入口＋更多/新增两个操作符号**：message、workspace、inbox（通知）、task、skill、messenger、memory、web、mail、settings；more/plus为合理单色例外。沿用用户认可的**一条连续主轮廓＋一块内嵌色面**，彩色线重1.25，不加文字线、白亮线、渐变或阴影。文件夹/搜索/文件等前五图保留。HTML首屏展示完整Navbar、14/16/24/32px和复用Desktop控件的排列样例，点击只选择，不连接真实业务。生产导航未替换，新增图形仍待审美验收。[规范v1](./docs/design-spec-v1.md)顶部记录当前方向。

```tsx
import { FolderIcon, SearchIcon, MessageIcon } from '@downcity/icons/react';
<FolderIcon className="size-4" />
<SearchIcon variant="layered" style={{color:'#557ea4',width:24,height:24}} />
```

静态线面组消费唯一`static_tokens`：24网格、Outline1.75、彩色轮廓color_contour1.25。色面沿用core的front角色，可局部覆盖--icon-front，没有另建材质引擎。预览深浅自动适配currentColor，并在浅底覆盖front保证功能色面可辨；自定义色不保证任意背景合格。`motion_enabled:false`不分配动作时钟。Folder历史open暂无第二姿态。旧workspace/task/mail故事动作撤下，Session/Copy等仍有资源和动作测试，不宣称全库已统一。

图标默认单色、静止、currentColor；Navbar与前五枚线面图的`variant="layered"`无需defs。其余历史材质研究仍使用有限渐变/滤镜资源。React通过useId产生文档唯一且SSR稳定的渐变/滤镜ID；服务端和客户端应使用相同组件树与identifierPrefix。静态`get_static_svg(...,{id_prefix:"document_unique_prefix"})`可显式指定安全唯一前缀；缺省模块递增（跨多个独立渲染进程合并时必须自行指定）。无外部资源或任意markup/URL注入。所有静态资源构建使用确定前缀。当前workspace是资源工具箱，不再沿用已撤回的六边形品牌式母版。新静态图全部使用24网格。

本轮规则见`docs/design-spec-v1.md`，实施记录见工作区`reports/icons-navbar-line-plane.md`。以下folder/mail/inbox相关段落是历史研究API与验证说明，不代表当前母版方向。未包含Kubai图稿、工具、Skill或规则文件。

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

- 首批：Folder、File、Inbox、Message、TaskCheck、Terminal、Search、Copy、Check、ChevronDown、Close、Loader。
- 全部12图支持`variant="layered"`：后层色、边界、纸张、内容线、前层色、亮边由currentColor派生。实体面不透明，材质细边独立校准；outline保持同族比例，全部currentColor/no-fill。小符号只用双色脊线，不硬贴纸张。
- `motion`默认off；auto尊重reduced-motion。全部12都有动作：纸页轻展、气泡展开、勾线重绘、光标一次输入、镜头轻扫、关闭两笔收合等。图标不写入业务事实。
- 父按钮/行拥有 hover、focus-visible 与业务状态。SVG 不可聚焦；`active` 为 true 时显示交互目标，false 时回到基础姿态。
- Folder 的 `state="open"` 是持续展开姿态；auto 模式平滑进入，off 立即呈现。
- `play_key` 改变才播放一次，首次挂载不播放；显式提供 `active` 时忽略 play_key。单次播放结束回到基础姿态，不产生业务成功事件。
- Loader 仅 running + auto + 可见 + 非 reduced-motion 时持续旋转。没有内置文字状态，消费方必须提供。
- 无 title 默认装饰性隐藏；独立图标可用 title/aria-label 命名。有名称的按钮内不要重复播报。
- 允许标准 SVG `className`/`style`/`aria-*` 与 ref，不添加 wrapper。父控件 CSS 决定实际尺寸与点击面积。不要同时应用 animate-spin。

## 静态与 SSR

```ts
import { get_static_svg } from "@downcity/icons";
import { folder_definition } from "@downcity/icons/definitions/folder";
const svg = get_static_svg(folder_definition, { size: 24, state: "open" });
```

核心不依赖 React/DOM；React SSR 使用同一纯几何求值，不在 render 时读取 window。静态资源通过 `@downcity/icons/static/folder.svg` 等入口导入，构建器负责 URL 处理。材质图形使用有限白名单defs/filter；多实例通过独立安全前缀避免ID冲突，不接受任意资源。

动态场景显式导入 `@downcity/icons/registry`，`resolve_icon(name)` 只匹配当前registry中的canonical ID，未知名字稳定回退 message。不读取任意路径、URL 或旧库名称。常规组件不导入 registry；逐图标和具名导入均可 tree-shaking。

## 节奏与形变

`motion_spec` 是有限的纯数据配置；时钟归 React 或调校台，几何函数不读时间。

```tsx
import { default_motion } from '@downcity/icons';
import type { MotionSpec } from '@downcity/icons';
import { folder_definition } from '@downcity/icons/definitions/folder';
import { FolderIcon } from '@downcity/icons/react/folder';

const folder_motion: MotionSpec = {
  ...(folder_definition.motion ?? default_motion),
  amplitude: 0.8, // 实验覆盖；默认无需调参。
  tracks: {},
};
<FolderIcon variant="layered" motion="auto" active={hovered_or_focused}
  motion_spec={folder_motion} />
```

- `duration`：单程 80–2000ms。单次动作去、回两程，受控反向从当前线性时间沿原路径返回，不重新起一条缓动曲线。Loader 默认仍为一秒一周，`duration` 控制它的周长时间；持续相位不应用部件缓动。
- `cubic_bezier`：x1/y1/x2/y2均限0–1。时间曲线不越界；几何层有极小有界settle，并不开放任意弹性曲线。首批共享icon_tokens.motion.curve。
- `amplitude`：0–1.5局部几何力度。Folder打开、File轻展、Inbox进入、Message展开、Copy分离、Search轻扫、Terminal光标、Close开合和Check/Task绘入分别校准；Chevron方向/Loader旋转相位不受位移力度控制。
- `tracks`：back/content/front/detail 的可选独立时段，`0 ≤ start < end ≤ 1`，缺省全程。先从线性时间归一化该时段，再应用贝塞尔。只有定义中参与形变的几何才运动，固定背板不因为时段变化而漂移。

母题：**交到手里的事，都有回应。** 这是依据持续工作/任务到文件/有界委派的产品事实所作的原创解释，不是官方居民设定。共同节奏640ms：短准备→行动→部件跟随→安定，阶段内曲线[.32,0,.2,1]；阶段边界由`icon_tokens.motion.story`共用。Folder先松口再露资料，Inbox先悬停再接住，Message先听再回应、文字随后。File页脚/Copy背页固定。不是12种独立抖动；符号只保留轻微活力。Loader仍1000ms线性。

纯入口：`evaluate_motion(spec, linear_time)`返回部件线性`times`、已验证`curve`、全程/轨道姿态和力度。故事几何从times进入阶段，避免二次时间缓动；有限余韵属于局部几何，不放宽公开贝塞尔0–1边界。`cubic_bezier_progress(linear_time, curve)` 为曲线求值；`validate_motion(spec)` 检查有限协议；`evaluate_icon(definition, linear_time, variant, motion_spec)` 返回同源节点。静态与 React 不维护两套运动。

```ts
get_static_svg(folder_definition, {
  variant: 'layered', progress: 0.5, motion_spec: folder_motion,
});
```

静态 `progress` 指线性时间，缺省取 state 的静止/展开姿态；显式进度优先。React SSR 首帧、静态帧、HTML 对照都经过同一求值。

## 构建与验收

在已经配置好现有 workspace 工具链的环境：

```sh
pnpm --filter @downcity/icons typecheck
pnpm --filter @downcity/icons build
pnpm --filter @downcity/icons test
pnpm --filter @downcity/icons preview:build
```

独立预览生成于 `.preview/index.html`，脚本与样式内嵌为单文件，可以直接双击打开；不需要 HTTP 服务或放宽浏览器文件访问策略。预览使用真实 Desktop Button 和共享 UI Button 源码、已有四套主题，图标本身通过编译后的 package exports 导入；`@` alias 仅供原 Desktop 控件解析已有 utils，不指向 icons。

`tests/browser_check.mjs` 可配合已安装的 playwright-core 与 Chrome 运行（不下载）：

```sh
PLAYWRIGHT_MODULE=file:///absolute/path/to/playwright-core/index.mjs node tests/browser_check.mjs
```

浏览器检查和截图写入工作区 `reports/icons-evidence/`，本轮使用 `workspace-hex-` 前缀，不覆盖旧证据。无需浏览器的测试通过 `test` 运行。此包不引入第三方动画库，也不包含 Desktop 业务数据。

当前工作区尚未执行依赖安装/lockfile 更新；本轮仅用现有依赖的本地链接验证。干净环境需由维护者批准后按既有 workspace 安装流程接入。新包尚未发布，也未执行发布版本 bump 或全量迁移。

## 上一轮整组设计记录（历史，三图当前修订优先）

原创定义位于`src/definitions/`。规范见[设计语言](docs/design-language.md)：24网格；outline线重1.75/1.5，材质细边.85、内容.95、亮边.65；物体最多5个path，必要短亮边只在上表面/折角/盘沿/镜面。无渐变/defs/filter，SSR无需随机ID；需要支持color-mix的现代浏览器。

最小语义token：
- 体系：`icon_tokens.stroke.boundary/detail`、`icon_tokens.motion.interaction_duration/running_duration/curve`。实现与预览共用，CSS不复制时序。
- 表面：`IconPaint`的back/edge/paper/ink/front/highlight，对应`--icon-back`、`--icon-edge`、`--icon-paper`、`--icon-ink`、`--icon-front`、`--icon-highlight`局部覆盖，默认全部从currentColor混黑白派生。亮暗保持物体明度关系；极浅强调色会削弱层次，推荐中等明度色。
- 私有几何：锚点、控制点和位移不成为每图消费参数。当前不新增场景preset。

```tsx
import { icon_tokens, default_motion } from '@downcity/icons';
const local_motion = { ...default_motion, duration: icon_tokens.motion.interaction_duration };
<FolderIcon motion_spec={local_motion} style={{ color: 'var(--foreground)' }} />
```

HTML首屏是12个72px真实UI Button、32px图标，点击一次播放，再点从头重播。全部标点击播放，Loader演示一周后停止；reduced-motion切换静止与50%动作帧，不冒充业务成功。

次级区保留24px整组、12/14/16/20/24px、真实Desktop/UI控件、三物体共时时间轴、五帧和token说明。结构/源码/高级草稿按需展开，核心纯入口直接生成图层与JSON，源码构建时同源读取。部件隐藏/展开、曲线、时长、力度、track编辑仍可用，File折角和页顶也有动作。草稿仅本地未落盘；reduced-motion、hidden、切图、重置、卸载均清理RAF。

MIT。品牌、用户资源、图表与系统应用图标不在此包的原创替换范围。当前样例不是用户视觉验收通过的声明。
