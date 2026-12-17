# Desktop 侧栏行契约（Sidebar Row Contract）

> 状态：**已实施**。几何出口是 `private/apps/desktop/src/renderer/layouts/sidebar/sidebarRow.ts`，
> 守卫是 `private/apps/desktop/tests/sidebar_row_contract.test.ts`。
>
> 本文回答三个问题：**是什么坏了**、**行现在长什么样**、**下一处改动该从哪里取数**。

---

## 一、病灶：8 套行，5 条文字线

侧栏此前没有「侧栏的行」，只有 8 套各自实现、彼此不知道对方存在的行：

| # | 实现 | 文件 |
| --- | --- | --- |
| 1 | Agents 主体行（Agent / Group） | `layouts/sidebar/AgentsSidebar.tsx` |
| 2 | Workspace 行右端的「新建对话」加号按钮 | `layouts/sidebar/NewChatRow.tsx` |
| 3 | 树行（根 / 会话） | `layouts/sidebar/WorkspaceSessionList.tsx` |
| 4 | 设置条目 | `layouts/sidebar/SettingsSidebarPanel.tsx` |
| 5 | 注入给 Power 的 `ListItem` | `features/power/lib/PowerRendererComponents.tsx` |
| 6 | 注入给 Power 的 `TreeItem` | 同上 |
| 7 | （已删除的）空态与加载态 | 分散在 1 / 3 两处 |

它们各自决定行高（28 / 32 / 40 / 44 / 48）、圆角（`item` / `control`）、
内边距（4 / 6 / 8 / 10）、行首槽宽（16 / 20 / 24 / 28 / 32）与文字档位（10 / 11 / 12px）。
表现不是「某一处难看」，而是**同一类东西落不到一条线上**：以侧栏左缘起算，
行文字分布在 80 / 84 / 88 / 94 / 96，行首图标分布在 64 / 66 / 70 / 72。

另有三处同源缺陷：

1. **文件图标比同层文件夹图标靠左 28px**（目录树时代）。文件夹行有箭头位，文件行没有——而两者在同一层。
   这条缺陷的**真实教训**保留下来：叶子与分支并列时，叶子必须占住与分支同宽的位置；
   而现在 Workspace 会话树整列都没有图标，所以这条不再适用（叶子与分支都只有箭头）。
2. **cursor 随展开状态变**：折叠态的行写了 `[&_button]:cursor-pointer`，展开成卡片后那段类名不在了。
   根因更靠前：Tailwind v4 的 preflight 不再给 `button` 加 `cursor: pointer`，而应用里只有少数地方手写了它。
3. **面板标题不在行的文字线上**：标题自己再叠了一次 `px-1`，比行盒多出 4px。

---

## 二、三个变体

`SidebarItem` 和 `SidebarRow` 按布局密度选择 `variant`，不绑定业务对象。几何由 `packages/ui/src/lib/sidebar-row.ts` 定义，Desktop 只转出 SDK 契约。

| 变体 | 最小行高 | 左右内边距 | 槽间距 | 有行首时的默认形态 | 标题起点（距面板左缘） |
| --- | --- | --- | --- | --- | --- |
| `compact` 紧凑行 | 32 | 4 | 6 | `icon` 24 | 无行首 8，带 24 槽 38，带 32 槽 46 |
| `default` 标准行 | 40 | 8 | 8 | `icon` 24 | 带 24 槽 44 |
| `rich` 信息行 | 44 / 48 | 8 | 8 | `avatar` 32 | 带 32 槽 52 |

表中单位均为 px。行盒距面板左缘 4px，三档上下内边距均为 4px。标题起点等于行盒起点加左内边距；有行首时再加槽宽和间距。只有 `rich` 在提供非空描述时才把最小行高从 44px 调整到 48px。

`tree` 是独立布局，不是第四档变体。它使用 4px 水平内边距和 4px 间距，每层整体缩进 12px，详见 §8.2。

### 2.1 文字档位

| 位置 | 档位 |
| --- | --- |
| 行主标签 / 面板标题 | `xs`（12px） |
| 行描述 / 分组标签 | `2xs`（11px） |
| 计数角标 | `3xs`（10px） |

侧栏是唯一允许整片用 `xs`/`2xs` 的业务表面（它是导航，不是阅读面；业务列表宽度下限为 240px），
判据写在 `desktop-type-scale-design.md` §4.1。

### 2.2 圆角、状态与焦点

- 三档变体共用 `rounded-surface` 和 `dc-surface-row`，选中与悬停由所在表面绘制。
- `SidebarItem` 使用 `SidebarRow` 作为行底，主标签和独立操作保留各自的键盘焦点，不绘制焦点环。
- cursor 统一由 `base.css` 的基础层提供（`button:not(:disabled)` / `[role="button"]:not([aria-disabled="true"])`），
  与展开状态无关；需要保留箭头的场合（菜单项、标签页）用工具类 `cursor-default` 覆盖。

---

### 2.3 应用公共顶栏与 Power 双插槽

左侧工作区顶部是 40 设计像素高的主 Header（Navbar），位于 Sidebar 与 Mainview 内容行上方；独立 BayBar 在右侧拥有自己的 Header。顶栏常驻，切换业务保持同一实例；Sidebar 收起后仍可使用。Chat、Work 与各工作 Power 使用同时显示图标和名称的横向标签，右侧以纯设置齿轮按钮打开账户和应用设置，不显示 Me 文字，也不参与模块胶囊选中动画。Power 包括 Notification、Task、Skills、Messenger、Memory、Web、Email 与具有工作页面的扩展；入口随可用宽度连续收入更多菜单，通常先收纳 Power；极窄窗口也可收纳 Chat、Work，确保顶栏不溢出。更多入口显示被收纳的当前选中项名称与未读提示。加号入口打开完整 Powers 管理 Mainview，Sidebar 提供 Power 目录、来源项目与添加扩展。内置条目只开放实际工作页或配置；来源项目拥有重载、配置及确认后的移除操作，移除保留源码和用户数据。

模块入口使用独立 28px 高 rounded-full 胶囊按钮、14px 图标与 12px 名称，默认透明。激活项复用 Selector 的胶囊动画，底色使用主题 primary 实底，图标及文字使用 primary-foreground，激活悬停保持相同配色，选中背景连续移动；外层没有胶囊轨道。悬停仅显示轻量主题底色；更多与右侧 Powers 管理、设置图标入口降低视觉权重。导航保持同步原子选中（atomic selection）：业务入口、恢复的页面与 Sidebar 业务选中项在同一次同步提交中更新。首次显示和尺寸变化直接定位，减少动态效果偏好关闭动画。数字快捷键按完整业务目录顺序绑定前九项，包含更多菜单中的入口，编号不随可见数量或窗口宽度变化；设置图标使用快捷键 `⌘/Ctrl + ,`；方向键和 Home/End 支持切换。

窗口行包含同级的左侧工作区与右侧 BayBar。左侧主 Header 下方，整行容器固定左右 8px 留白、顶部不留空隙，底部仅 Mainview 保留 8px，Sidebar 延伸到底边，Sidebar 与 Mainview 在内部直接并排且无额外间距；只有 Mainview 使用 `rounded-shell bg-background`；Sidebar 只承载当前业务列表、筛选和操作，Mainview 展示当前页面。BayBar 位于整个左侧工作区之外的最右侧。Sidebar Panel 使用透明背景透出窗口底色，左右外围留白由整行容器承担，Mainview 单独负责底部间距，内部行契约不变，列表左内边距 4px，右侧内容内缩与滚动槽合计 12px，顶部操作右缘同步；滚动条仍直接贴齐 Mainview 边缘；Mainview 使用 `bg-background`，列表与正文之间不绘制分隔线。业务 SidebarHeader 与 Mainview Header 同为 40px，在公共顶栏下方对齐，承载新建等页面操作。公共顶栏中间空白用于窗口拖拽，按钮显式关闭拖拽；Mainview 内部 Header 不拖动窗口。原生窗口控件避让由公共顶栏负责。

业务侧栏不重复业务标题，原生页面和 Power 的 `ui.Sidebar` 共用宿主 Header / Panel / Content。`Sidebar` 分别声明 `filters` 和 `actions`：固定 40px 顶部行左侧放分类或范围筛选，右侧放紧凑操作入口，与列表共用左右对齐线。侧栏不提供搜索框，Memory 记录集合关闭搜索并保留分页。顶部行固定，资源内容独立滚动。Power 成对声明 `sidebar` / `mainview`，共享路由与刷新版本；`ui.Page` 组织主内容。资源 `views` 与 BayBar 保持独立。Notification 响应表单只在具备标签上下文、关闭 guard 和私密 IPC 的 BayBar 详情中挂载。Task 业务侧栏选择集合，主内容保留搜索、排序、筛选、日期和滚动状态。设置条目继续复用既有组件。


Power 名称由能力自身声明：`title` 为默认标题，`title_locales` 为小写语言标签到展示标题的映射。宿主统一按当前语言读取，并依次回退完整标签、基础语言、默认标题和 ID；顶栏、更多、管理目录、命令面板及页面 Header 共用解析规则。内置中文依次为通知、任务、技能、聊天频道、记忆、联网、邮件，英文保留各自英文名；第三方未声明翻译时保留作者原标题。

### 3.1 Works 树的置顶区

Works 面板的会话树有三段，从上到下：**置顶区**、各 Workspace 分组、空态。

```text
置顶                        段落标签；不参与任何折叠
   └ [头像▾] 会话标题      工作名    ⋯
Workspace A  [▶ 24]─4─名称    ＋  ⋯
   └ [头像▾] 会话标题                ⋯
```

置顶区浮在所有 Workspace 之上且**不随任何 Workspace 折叠**——挂进某个分组就会被折起来，
而那正是置顶要解决的问题。它的顺序就是置顶偏好数组的顺序，不参与「实时优先、其次最近更新」
那条时间轴：把一条会话拎出来就是为了固定住位置，位置再被运行态搬来搬去等于没置顶。

置顶行**只出现在置顶区**，不再出现在它自己的 Workspace 里。同一个行 key 在树里出现两次，
多选的 `selected_keys` 就会指向两行，范围选择也会把用户看不见的那一份算进连续段。
少掉的那一行由两处兜住：根行的汇总状态包含被拎走的会话（否则一个正在跑的会话被置顶后，
它所属的 Workspace 折起来就再也看不出这层有事），以及该 Workspace 下不显示「暂无对话」
而是「会话已全部置顶」。

行尾在置顶区多显示**所属 Workspace 名**：会话归属由行首头像表达，而「属于哪个工作」
在原分组里由位置隐含；拎到置顶区后这个信息丢了，补在行尾比一个纯装饰的图钉更有用。

两处入口是同一个动作（`toggle_session_pin`，入参是行 key）：会话行的 ⋯ 菜单，
以及 Chat 页头菜单。置顶偏好存在 Desktop 本地设置（`session_pins`）里，不进 SDK 的 Session metadata——
它是「我怎么摆这块列表」，不是会话内容；写进 Session 要为桌面端一个排列偏好做 schema 迁移并发布包。

投影与渲染的分工：置顶是**行级的分拣**（`project_all_workspace_session_rows`），
候选集合就是各 Workspace 已投影出的行，分成「拎出去的」与「留下的」两份，
因此置顶区与分组里的行是同一批对象，归属、状态、行 key 不会在两个地方各算一遍。
置顶区**沿用同一套分页规则**（用一个不会与 Workspace 标识相撞的 key 区分），
所以「当前打开项与已选项必可见」这条契约在置顶区自动成立。

---

## 四、状态覆盖

| 状态 | 表现 |
| --- | --- |
| 默认 | 行底透明；选中行铺 `interaction-selected` |
| 悬停 | 行底 `interaction-hover`；行内操作入口若默认隐藏，则在此显形 |
| 键盘焦点 | 保留键盘操作，不绘制焦点环，见 §2.2 |
| 选中 | `aria-current`（`page` 用于导航项，`true` 用于会话）；底色 + 文字转 `foreground` |
| 加载中 | 面板级 `EmptyPlaceholder` + 旋转图标 + 「加载中…」；**不显示空态** |
| 为空 | `EmptyPlaceholder`：居中的线性图标 + 状态陈述 + 可选操作；侧栏使用 `compact` 尺寸，面板空白时填满可用空间，Workspace 内的空会话分组使用紧凑留白 |
| 失败 | Power 工作区显示 `Callout tone="danger"`；行级失败由右侧状态图标表达 |
| 禁用 | `opacity-45` + 不响应 |
| 展开中 | 仅树行：箭头旋转，子行（新建入口 + 两类会话）就地展开 |

---

## 五、响应式与折叠

- Sidebar 宽度默认 288、最小 240 设计像素，全部用于业务列表。BayBar 默认 400、最小 360 设计像素。所有尺寸随 UI scale 缩放，**无上限常量**；上限由窗口实时算出，见 §8.4.1。
  Sidebar 折叠时业务列表宽度归零并保持挂载，应用公共顶栏仍可使用。BayBar 收起后释放空间给 Mainview；所有入口共用布局预算，最后明确展开的一侧优先；空间不足时另一侧自动折叠，极窄时正文与当前面板共同收窄。BayBar 的调宽把手位于左边缘；整列使用 `bg-muted` 并贴边排列，不添加圆角或外留白；普通标签栏左侧排列标签、右侧保留折叠按钮，正文直接填满下方区域。
- **Workspace 展开状态是持久化的显示偏好**（`localStorage`，与侧栏宽度同一层）：
  切走再切回来与重启都能保持。当前所在的 Workspace 在初始值里总是展开的，
  代价是手动折叠它后重新挂载会重新展开——「我在哪」比「我折过它」更需要被看到。
- **会话列表默认只列一页（10 条）**，其余点列表末尾的「更多」继续加载（`workspaceSessionPaging`）。
  窗口不按「最近 N 条」硬截：当前打开项与已选项必须在窗口内——否则重启后恢复到第 30 条时
  侧栏看不到自己在哪一条，多选也会把看不见的行算进去。分页进度不持久化（它是浏览进度，不是偏好）。
  「更多」是**一条会话行**：下箭头走 `tree.leading`（与归属头像同格），因此它的文字与上面那些
  会话落在同一条线上，只靠 `tone="secondary"` 的灰字与它们区分。
  箭头不能走 `tree.icon`：那是名字前的图标位，会把文字推后「图标 16 + 间距 4」，多缩进一列。
- 窗口缩小时，最后明确展开侧优先保留，另一侧自动退让；展开 Sidebar 与 BayBar 完全对称。关闭优先面板或空间恢复后按用户意图恢复另一侧，手动关闭的面板不恢复。三列先按舒适下限分配，极窄时正文与当前面板共同收窄，不覆盖正文。
- 行内文字一律 `truncate`；行首槽、状态图标、操作入口都不参与收缩（`shrink-0`），
  被截断的永远是名称与描述。
- 树形缩进是**数据**（`depth`），用内联 `marginLeft` 表达，不拼类名——
  类名里放变量在深度一大时就没有类名可用。缩进只改行盒的位置，不改行高。
- **Workspace 会话树的深度是固定的两层**（根 0 / 会话 1），因此不存在“再深就没宽度了”
  的退化情形：业务列表默认宽度为 288px，两层结构共享业务列表内的可用文字空间。
  标题 `flex-1 truncate`，Agent 名封在 6rem 后截断，被截断的永远是文字。

---

## 六、无障碍

- 每个可聚焦元素都必须有自己的焦点指示（`design_token_drift.test.ts` 逐个 `<button>` 断言）。
- 行底是 `div` 的复合行里，环挂在真正的按钮上；行底不假装可聚焦。
- 展开语义：主体行头像带 `aria-expanded` / `aria-controls`（折叠时不指向不存在的 id）；
  树形行箭头带 `aria-expanded` + 可访问名称。
- 当前项用 `aria-current`，不用颜色单独表达。
- 箭头按钮净宽 14px（要与 16px 图标共用一个 32px 槽），命中区用伪元素向两侧补齐；
  目录行**整行**也能切换，因此鼠标用户不缺目标，箭头主要服务键盘与读屏。

---

## 七、本轮回合

| 批次 | 内容 | 风险 |
| --- | --- | --- |
| B0 | cursor 收入基础层；焦点规格统一；`aria-current` 补齐；Power 加载态与空态分开；空态标题/按钮去重；设置面板改用 `SidebarHeader`；删死代码（`.sidebar-header-actions`、8 个无人引用的文案键） | 零 |
| B1 | 行首槽收敛为 0 / 16 / 32；行变体收敛为 3 个；面板标题与分组标签统一到 56；文件与文件夹图标同列 | 中（见 §7.1） |
| B2 | 会话行等三种卡片内行去掉行首图标，文字回到 56；空描述不占第二行（行高 48 → 44）；描述 10px → 11px | 中（见 §7.1） |
| B3 | 字号角色补进 `desktop-type-scale-design.md` §4.1；新增 `sidebar_row_contract.test.ts` | 零 |
| B4 | **行变成组件**（`SidebarItem` / `SidebarRow` / …），调用点不再拼 DOM；Power 注入的通用列表组件改为适配层，与目录页共用同一个行 | 零（结构） |
| B5 | **树形行收敛为 `tree` 参数**；修掉目录行 `<button>` 嵌 `<button>`；缩进步长回到 12 | 中（见 §7.1） |
| B6 | 树行改回与会话行同一套壳；箭头恢复 `size-6` 原样式；图标回到名字所在的按钮里 | 中（见 §7.1） |
| B7 | 卡片下半的 8px 拆成两层（面板 4 + 行 4）：底色缩回卡片内 4、文字离底色左缘 4，文字线不变 | 小（见 §7.1） |
| B8 | 紧凑行概念落地：树行左右内边距 8 → 4，与纵向同值（箭头到四边距离相等） | 小（见 §7.1） |
| B9 | 树行缩进改为作用在行盒（`marginLeft`）；修掉文件行没有缩进（叶子分支漏传） | 中（见 §7.1） |
| B10 | 树行行内间距收窄为 4：箭头是带内边距的按钮，不能用普通行内间距 | 小（见 §7.1） |
| B11 | 图标位改为按需占位：根节点不再留空位（箭头与名字之间的 29px 空白） | 小（见 §7.1） |
| B12 | Power 条目恢复 28px 图标底块（`leadingTile`）；补上跨包令牌守卫 | 小（见 §7.1） |
| B13 | 行恢复 `w-full`（按钮不会填满父级），缩进改由外层包裹承担 | 中（见 §7.1） |
| B14 | 文字区收敛为共享组件，修掉单按钮分支把标题与描述排成一行 | 中（见 §7.1） |
| B15 | 删掉 `reserve_icon` 开关：Skill / Task 树整列多出 20px 空白（适配层写死了占位） | 小（见 §7.1） |
| B16 | 行收敛为**一条渲染路径**；行首形状改为枚举；副文本对齐与档位修正；修 Task 选中项无法折叠 | 中（见 §7.1） |
| B17 | 空态字号按插入位置分档（侧栏 12px）；顺带清掉注入层的旧令牌并缩短 radius 延后清单 | 小（见 §7.1） |
| B18 | **Workspace 侧栏从目录树改为会话列表**（根 = Workspace，叶子 = 会话 + Agent 名归属）；删掉目录树、`list_entries` IPC 与四个专属文案键 | 中（见 §7.1 第 4 条） |
| B19 | 根行的**状态落在菜单入口上**（与会话行同一套 `RowMenuButton status`），汇总走共享的 `pick_chat_row_status` | 小（见 §7.1 第 4 条） |
| B20 | **会话入口收敛到 Works**：删掉整套展开卡片（`ChatSidebar` / `ChatSubjectList` / `SubjectConversationsPanel` / `subjectCard`）与它专属的几何；Agents 面板只列主体、点击进 profile；Works 树同时收 Agent Session 与 GroupSession；导航顺序改为 Works / Agents / Powers（⌘1 = Works）；未读圆点只落在 Works | 中（见 §7.1） |
| B21 | 新建入口落到 **Workspace 行右端、菜单左边**：点它直接进该 Workspace 的空对话；空对话页换的是**联系人**而不是 Workspace（`ChatAgentSelector`）；修掉 `SidebarItem` 丢弃 `ref`/`...rest` 导致 `asChild` 菜单打不开的缺陷 | 中（见 §7.1） |
| B22 | 会话行改成**归属头像 + 多选**：行尾归属文字换成行首头像按钮（带归属名与「新建会话」菜单）；Shift 点击进入多选、普通点击仍是打开会话；批量归档 + 批量删除；会话投影上提到容器层，让范围选择与渲染共用同一份行序 | 中（见 §7.1） |
| B23 | Workspace 展开状态持久化到 `localStorage`（`downcity.workspace_expanded_ids`）；初始值 = 存储那一份 ∪ 当前所在 | 小 |
| B24 | Workspace 行的菜单里加上「新建对话」并排在第一项（与目录操作用分隔线分开）；行内加号是快路径，菜单里这条是可发现的那一份 | 小 |
| B25 | 会话列表分页：一个 Workspace 默认只列最近 10 条，其余点「更多」继续加载；窗口覆盖当前打开项与已选项 | 小 |
| B26 | **群聊归档能力**：`packages/agent` 的 `GroupSessions` 加 `archive` / `archived` / `clean_archive` / `purge`（目录搬迁，与 Agent Session 同形）；主进程 + IPC + 渲染层依次接上；侧栏的批量归档不再有「跳过群聊」分支；删 Group 时连同群聊数据一起清掉 | 中（见 `group-session-archive-design.md`） |
| B27 | **侧栏改由目标推导**：导航入口不再硬编码切到 Agents 面板，也不再逐个调用点传 `preserve_sidebar` 才能避开它；会话类目标（会话 / 草稿 / GroupSession / Group 草稿）一律落 Works，推导函数上提到 `desktop_navigation_state` 与恢复共用同一份（修掉 ⌘R 新建对话把侧栏从 Works 拽到 Agents） | 小 |
| B28 | **删掉 Powers 面板与 Power 详情页**：每个功能型 Power 已经是一级入口，目录面板与 README/Config 详情页不再需要；`SidebarMode` 去掉 `"powers"`、`NavigationTarget` 去掉 `{ kind: "powers" }` 与 `{ kind: "power" }`，恢复目标缺失时退回默认 Workspace；⌘1/⌘2 仍是 Works/Agents，功能型 Power 从 ⌘3 起跟随；命令面板删掉「打开 Powers」，保留可搜索的「打开 Power…」子页面；`tile` 行首形状随之失去调用点并删除 | 中 |

### 7.1 需要目检的清单

这些变化按算术是等价的或有意的，但**必须有一次真实窗口的目检**，测试证明不了：

1. **会话列表与 Agents 列表的节奏**：确认会话行读起来是「一条会话」而不是「缩进不够」；
   它现在与 Agents 行的身份线（56）不同列（16），这是有意的——它没有头像。
2. **空列表 / 加载中**：副文本（侧栏）字号与颜色应比行文字明显轻一档，
   左缘与它上面那些行的文字对齐（不是对齐到行盒左边）；
   主区域的空态标题可以大一档（那是阅读面），但**侧栏里的空态标题不应比行文字重**。
3. **Skill / Task 的树**：名字应**紧跟箭头**（它们没有图标，不该留图标位）；
   分支与叶子的箭头列仍对齐；选中底色跟着层进内缩。
4. **Workspace 会话树**：箭头到四边的距离应看上去相等（左右与上下都是 4px）；
   根节点没有图标，因此它的名字应该紧跟箭头；
   选中 / hover 的底色应跟子节点一起内缩（而不是从面板左缘铺到节点左边）；
   根行与子行都表达“当前位置”时不应互相干扰（父行说“在这个 Workspace 里”，
   子行说“在这一条会话上”）；
   会话行的尾随归属名不应把标题挤到不可读——长标题先截断，名字封在 6rem；
   Agent 会话与 Group 会话混排时的归属文字与状态图标是否一眼能分；
   会话行首的归属头像是否能与标题、与根节点的箭头对齐；
   多选：Shift 点击进入、勾选按钮与选中底色、工具条的批量归档 / 删除、Esc 退出；
   根行右端应是**加号 + 菜单**两个目标（加号在外侧，静止时透明、hover / 聚焦才显形），
   点加号直接进空对话；
   菜单入口的图标在跑会话时变旋转、待处理时变问号，
   不应出现“状态图形 + 菜单”两个并列的东西。
5. 树形行里点箭头只切换、点名称只打开（根）/ 只打开会话（叶子），两者不互相触发。
6. **Power 页面集合**：注入的 `ListItem` 应与 Agents 主体行同一档（行高、文字线、选中底色），
   确认它读起来与宿主面板是同一个东西。
7. 设置条目 40 高、会话树 32 高：确认「略高」读起来是呼吸而不是错位。
8. （已随展开卡片删除）
9. 44 / 48 混排的 Agents 列表节奏。
10. **所有行的两行排版**：标题与描述必须是上下两行（不是并排），
   描述到标题的间距一致；描述为空时行高退回单档，不留空位。
11. **所有行的宽度**：每行的底色应铺满侧栏内容区（不是只有字那么长），
   且最右侧不溢出、不被裁掉；树行的右缘与根节点齐平。
12. **Task 的折叠**：展开、收起、再展开都应生效；**收起的必须保持收起**
    （包括当前选中的那一个）；切换选中项时它会自动展开一次，之后不再干预。
13. **Power 工作区（Bot Channel / Skill / Task）**：空态文案与它上面的列表是否同一套字号与弱化程度
   （本轮之前 Chat 的空态是 `text-[11px]/60%`，而列表是 `2xs/muted-foreground`）。

## 八、守卫与文件清单

### 8.1 组件（调用点唯一能用的东西）
| 组件 | 文件 | 用途 |
| --- | --- | --- |
| `SidebarItem` | `SidebarItem.tsx` | **常规行**：三个变体 × 两种结构（有无行内菜单）；树形行用它的 `tree` 参数 |
| `SidebarRow` | `SidebarItem.tsx` | 复合行的行底（底色 / 高度 / 缩进），**不带焦点环** |
| `SidebarRowLabel` | `SidebarItem.tsx` | 复合行里可聚焦的标签区（标题 + 可选描述） |
| `SidebarRowAction` | `SidebarItem.tsx` | 行右端的操作位（宽度固定，各行对齐） |
| `SidebarSubText` | `SidebarItem.tsx` | 行外副文本（加载或读取失败的说明），与同层行的文字对齐 |
| `SidebarLeading` | `SidebarLeading.tsx` | 行首槽（16 / 32；头像模式不声明图标尺寸） |
| `SidebarHeader` / `SidebarContent` / `SidebarPanel` | `SidebarHeader.tsx` / `SidebarPanel.tsx` | 面板骨架 |
| `EmptyPlaceholder` | `components/ui/empty-placeholder.tsx` | Desktop 统一居中空态；侧栏、BayBar、任务、文件、模型列表与 Power 共用，支持紧凑与默认尺寸 |
| `Layout.Panel` | `@downcity/ui` | **可折叠面板外壳**：Sidebar 与 BayBar 共用的宽度过渡、内容裁切与调宽把手 |
| `MainView` / `MainViewHeader` / `MainViewBody` | `../MainViewLayout.tsx` | 正文区、正文顶栏、正文列 |

### 8.3 壳层与全局导航

Shell 最外层横向排列左侧工作区与右侧 BayBar。左侧工作区纵向包含常驻的 40px 主 Header 和横向内容行。内容行自身只提供固定左右 8px 留白，顶部无空隙；Mainview 自身保留底部 8px，Sidebar 直接延伸到底边；Sidebar 与 Mainview 直接并排，只有 Mainview 主容器承担圆角与裁切。折叠只改变 Sidebar 宽度，不改变 Mainview 留白。主 Header 位于圆角区域外，负责导航、Sidebar 开关、窗口拖拽与原生窗口控件避让。BayBar 保持自己的 Header 和正文。

| 列 | 职责与宽度 |
| --- | --- |
| Sidebar | 默认 288、最小 240 设计像素；只承载业务列表与操作，可展开收起 |
| Mainview | `main` 无内边距，直接承载当前页面；正文下限由统一几何的 `main_min` 落在 main，使用 `bg-background` 填满剩余空间 |
| BayBar | 位于 main 之外最右侧的辅助区，默认 400、最小 360 设计像素；资源详情与编辑，可收起，拖左边缘调宽 |

公共顶栏保持同一实例，切换业务同步恢复业务列表与当前页面。Sidebar 与 BayBar 收起后宽度为 0，公共顶栏保持可用。
Shell 只观察最外层窗口行，先扣除左侧外围留白，再统一计算 Sidebar、BayBar 与 Mainview 的宽度预算。BayBar 人工收起时布局宽度为零，不保留 rail 或空白列。窗口尺寸、UI scale 与面板拖拽共用这份预算，内部不新增面板测量。
BayBar 开关是单一常驻实例，始终固定在窗口右上角，top/right 均为 8 设计像素并使用 rem；展开、收起与调宽不改变按钮坐标或挂载状态，只切换图标与状态。BayBar 标签行右侧保留 40px 槽，正文填满下方区域。主 Header 随左侧工作区伸缩。
BayBar 标签、草稿与关闭 guard 按既有视图契约保留。

### 8.3.1 正文区与 BayBar 表面

`main` 直接承载当前页面，没有额外内边距，使用 `bg-background`；`MainView` 是纵向 flex 容器，不添加整页边框与圆角。BayBar 整列使用 `bg-muted`，普通标签栏与正文贴边排列，不添加圆角、外留白或正文卡片包装。

- 主 Header 与 BayBar 自己的 Header 均高 40 设计像素；Sidebar 与 Mainview 的业务 Header 在主 Header 下方对齐。BayBar 不继承左侧留白。
- 正文目标最小宽度来自 `SHELL_MAIN_VIEW_MIN_WIDTH`，经统一预算计算成 `main_min` 后只在 main 落一次下限；工作区外围留白另行扣除。
- Sidebar 的右缘与 BayBar 的左缘为拖拽边界，把手不进入裁切层。
- Shell 根据两侧面板的目标宽度计算安全留白，通过 `Layout` 的 `header_left_reserve` 和 `header_right_reserve` 传入。`Layout.Header` 使用 CSS 过渡与面板同步调整左右留白。


### 8.4 Sidebar 与 BayBar 共用 `Layout.Panel`

Shell 计算宽度范围并保存偏好。`Layout.Panel` 的调宽把手与裁切层同级，分别贴 Sidebar 右缘和 BayBar 左缘，保留完整抓握区。

面板外壳通过 CSS `transition: width 300ms cubic-bezier(0.4, 0, 0.2, 1)` 在展开宽度与 0 之间切换，中途反向时从当前宽度折返。内容保持展开宽度，Sidebar 贴左、BayBar 贴右，由外壳裁切。拖拽调宽、窗口尺寸校准或开启减少动态效果时直接到位。`animate_visibility={false}` 可禁用面板动效。

Navbar 单独缓存标签 border box，容器 ResizeObserver 只用快照宽度计算溢出；标签名称、计数、字体或密度变化时更新缓存。胶囊选中背景观察选项尺寸与目录变化，不观察仅改变宽度的根容器。

收起开始时，面板立即设置 `inert` 和 `aria-hidden`，禁止点击和键盘聚焦。BayBar 在裁切期间继续显示收起前的标签画面。编辑器和草稿按实际可见性立即交接，独立于画面保留和挂载状态。

Sidebar 保持挂载，保留导航树展开状态与滚动位置。BayBar 在 `on_collapse_complete` 后卸载普通标签内容，已访问的 `keep_mounted` 内容保持挂载。

### 8.4.1 宽度上限由窗口实时算出，两个面板同一条规则

```text
Sidebar 宽 = 业务列表宽
可用行宽 = max(0, 窗口行宽 − 2 × 8 × UI scale)
面板上限 = 可用行宽 − 正文下限 − 另一面板保留宽度
```

所有宽度均使用当前 UI scale 下的 CSS 像素。主 Header 不占业务面板的横向宽度，左侧共用表面的外围留白单独扣除。
**没有上限常量**：上限随窗口与另一面板的尺寸变化，保证正文保留空间。

`另一面板保留宽度` 读取统一几何中的实际布局宽度，关闭或覆盖时为零。拖拽开始时记录另一面板的当前宽度，拖动期间保持它稳定；窗口尺寸或 UI scale 变化后快照失效。

测量统一使用当前 CSS 像素，Sidebar 总宽随 UI scale 更新；正文下限与面板宽度使用同一缩放口径。
Sidebar 的 `Layout.Panel` 位于左侧内容行，与 Mainview 直接同级，BayBar 的 `Layout.Panel` 位于最外层窗口行。Shell 只观察整个窗口行及根字号，拖拽通过统一状态重新分配，不观察兄弟面板。两侧面板总是计入布局宽度；三列不能同时容纳舒适下限时保留最后展开侧并折叠另一侧，恢复面板使用 48 设计像素余量防止反复开合；极窄时正文与当前面板共同收窄。不保留第二套覆盖定位或视觉宽度预算。

被窗口挤窄时（上限低于本侧最小宽度）下限退到上限，**且不把宽度写回偏好**：
那个宽度用户并没选过，写回去会让「缩一次窗口」永久覆盖用户原本的宽度。

### 8.2 树形行：`compact` 行 + 箭头 + 缩进

树形行是 `SidebarItem` 的 `tree` 形态，两处调用点：

```text
Workspace A  [▶ 24]─4─名称                    ⏳  ⋯   根：箭头 + 名称 + 菜单（状态落在它上面）
  └ 会话标题                  Agent 名  ⋯     叶子：缩进 12，标题 + 归属 + 菜单

[▶ 24]─4─[📁 24]─4─名称                       注入的 TreeItem：箭头 + 图标

每层：外层包裹 marginLeft +12，行盒 w-full
      行盒左缘 12×depth，**右缘始终等于容器右缘**（不溢出）

相对 Sidebar 的文字左缘：无图标 36，有图标 64（+12×depth）
```

- **Workspace 会话树没有图标**：会话身份由标题与尾随的 Agent 名表达，再加一个图标只会
  多制造一条文字线，因此它的文字线是 36（叶子 48）。注入的 `TreeItem` 有图标，
  文字线才是 64。两者都不是新基准——树行就是 `compact` 行，只是行首多了箭头（和图标）。
- **缩进作用在行盒上，不是内容上**：用 `marginLeft` 而不是 `paddingLeft`。
  padding 只把内容往右推，行盒仍从面板左缘开始——于是选中 / hover 的底色会从一个比节点
  更靠左的位置铺开（看起来像“错位的高亮”），而子节点也并没有真的“住在父节点里面”。
- **缩进对叶子与分支一视同仁**：缩进在渲染前算一次、两条路径共用（守卫盯着），
  避免“分支缩进了、叶子没缩进”。
- **行必须写 `w-full`**：行的主体要么是 `<button>`，要么是 `flex` 的 `<div>`，
  而**按钮不会像 div 那样填满父级**（`width: auto` 是 shrink-to-fit）——
  不写就缩到只剩内容宽，表现为“这一行的底色只有字那么长”。四个原始实现全都写了它。
- **缩进因此由外层包裹承担**：`w-full` + `marginLeft` 会把行盒推出容器右缘
  （宽度 100% + 左外边距）。包一层之后 `marginLeft` 落在块级包裹上，
  里面的行再 `w-full` 就正好落在右边。这两条是一对，去掉任何一个都会换来另一处错。
- **行高与文字档位与会话行完全一致**（`compact` 变体）：树行**不是第四种行壳**。
  它只是行首多了一个**能单独点的箭头**（`size-6` 的完整小按钮，`rounded-control` +
  悬停底色，无焦点环）——这是它的**原样式**，不要为了塞进某个槽把它压窄。
- **箭头到图标的间距比普通行内间距窄一档（4 对 8）**：箭头是一个 24px 的**按钮**，
  里面的字形只有 14px，按钮左右各含 5px 内边距。真正看见的空白是 `5 + 间距`：
  写 8 就是 13px（比原来的 9px 宽出一半），写 4 才是原来的手感。
  换句话说：**间距要从看得见的东西算，而不是从盒子算**。
- **图标位没有“占位”这回事**：不传图标就不留位。占位只在“同层里其它节点有图标”时
  才需要，而那种情况下调用点本来就该**显式传一个占位节点**。
  判据从“这一行有没有图标”换成“这一层有没有图标”，而后者调用点最清楚。
- **箭头位是自动占位**：叶子没有箭头，但它与分支并列，必须占住箭头列。
  这个占位由组件自己做（不是调用点声明）——因为它总是成立。
- **状态就长在菜单入口上**（Workspace 会话树）：行右端只有一个交互目标，
  需要用户注意的状态常显，其余随行 hover / 聚焦 / 展开显形。

### 8.3 只有一条渲染路径

```tsx
<div 行底>              {/* SidebarRow：底色 + 行高 + 圆角 */}
  [行首]                 {/* 箭头 / 图标 / 头像 / 底块 */}
  <button 标签区>          {/* SidebarRowLabel：标题 + 描述 */}
  [尾随]
  [操作位]                {/* 有 menu 才渲染 */}
</div>
```

行底永远是 `<div>`，可点的是里面那个标签按钮——**不因“有没有菜单”而变**。

早先有两条分支（「整行一个按钮」与「行底 + 标签 + 操作位」），各自渲染一遍同样的东西。
代价立刻显现，而且是两次：

| 分支 | 错在哪 | 界面表现 |
| --- | --- | --- |
| 整行一个按钮 | 丢了 `w-full`（按钮不填满父级） | 底色只有字那么长 |
| 行底 + 标签 | 标题与描述被摆成并排（父级 `flex items-center`） | 两个内容挤在一行 |

两次都是“同一段排版写了两遍，其中一遍错了”。现在只有一条路径，这两个错误在结构上
就不可能再发生。代价是多一层 `<div>`——比“同一种行在两处长得不一样”便宜得多。

**行首形状是一个枚举**（`icon` / `avatar` / `tile`），不是一个布尔值组。
早先的 `leadingWidth` / `leadingAvatar` / `leadingTile` 能表达出「既是头像又是底块」
这种不存在的组合，调用点还得知道哪个优先。

### 8.4 文字区：标题与描述是**两行**，且只有一个来源

```text
[行首]  标题
        描述            ← 第二行，mt-1（4）
```

踩过的坑：单按钮分支把文字包在 `flex items-center` 里，而标题与描述是两个块级元素——
它们因此变成**并排的 flex 项**，表现为“两个内容挤在一行”。Power 条目走的正是那条分支。

两个结论：

1. **要两行，只能让文字区自己是一列**：外层负责占宽度与图标对齐，不负责文字方向；
2. **这段排版只有一个来源**（`SidebarRowTitleArea`）：各写一份迟早会分叉，
   而分叉的表现就是“同一种行在两个地方长得不一样”。

描述与标题的间距 `mt-1`（4）不是随手取的：`rich` 双行的行高正是用它算的
（名称 16 + 4 + 描述 15 = 35 → 48），改这里必须同步行高。

### 8.5 树行的行内边距：`tree` 自带

```tsx
<SidebarItem variant="compact" tree={{ indent: 1 }} title={session.title} onSelect={…} menu={…} />
```

树行的左右内边距与纵向同值（4）——它的行首是 24px 的箭头，而 32px 高的行上下各 4，
左右也必须 4，箭头到四边的距离才相等。这件事由 `tree` 参数自己带上，调用点不用声明。

### 8.6 几何出口（只有行实现可以碰）

`sidebarRow.ts`：`SIDEBAR_ROW_ORIGIN`(4)、`SIDEBAR_ITEM_CONTENT_INSET`(12)、
`SIDEBAR_TEXT_INSETS`（compact 8、default 44、rich 52）、`SIDEBAR_TREE_TEXT_INSET`(64)，均相对 Sidebar 内部业务列表左缘
都是**算出来的**；类名常量供组件内部使用。

### 8.7 分层的硬边界

```
面板（SettingsSidebarPanel / AgentsSidebar / NewChatRow / WorkspaceSessionList）
  │  只组装组件，不得 import sidebarRow.ts
  ▼
组件（SidebarItem / SidebarRow / SidebarDisclosure / SidebarLeading / …）
  │  必须 import sidebarRow.ts
  ▼
几何（sidebarRow.ts）
```

面板侧不再有例外：主体行曾经是唯一一个必须自建行底的行（它的行首槽本身是个开关），
而展开卡片删除后，Agents 行也回到了 `SidebarItem` 的 `rich` 变体上。

### 8.8 守卫

**`tests/sidebar_row_contract.test.ts`**（15 条）

1. 每个几何常量都与契约表一致；
2. 行盒起点 = Sidebar 业务列表内容内边距，公共顶栏不参与横向缩进；
3. 文字线 = 内容起点 + 槽 +（有槽时的间距），三条线都是硬编码的验收值；
4. 三条线都能由公式复现；
5. 树行的左右内边距与纵向同值（4，箭头到四边等距）；
6. 树行的箭头与图标尺寸（`24` / `16`，箭头是 `size-6` 的完整按钮）；
7. **行只有一条渲染路径**（不存在第二条分支）；
8. 标题与描述是两行，且只有一个来源；
9. **行必须有 `w-full`**，且缩进只出现在外层包裹上；
10. **行首形状是一个枚举**，不是互斥的布尔值；
11. **图标位不传就不留位**（没有 `reserve_icon` 这种开关）；
12. **副文本对齐到“无图标”那一档文字线**，且比行描述更安静；
13. **侧栏里的空态字号与行文字同量级**（`EmptyState` 不得写死 `text-base`）；
14. 侧栏目录里除契约外不得再出现行高字面量；
15. 三个变体各有归属，且会话行不带行首槽。

**相关守卫**：`design_token_drift.test.ts`（焦点指示、令牌漂移；按钮扫描先去掉注释，
因为组件文档会举例写 `<button>`）、`workspace_session_list.test.ts`（Works 树、两类会话、卡片删除、
新建入口、归属头像与多选）、`session_selection.test.ts`（多选纯函数的边界）、
`workspace_expansion.test.ts`（折叠状态与不可信存储输入）、
`workspace_session_paging.test.ts`（分页窗口与覆盖规则）、
`popup_scroll_region.test.ts`（浮层裁剪与滚动分层）、`radius_scale.test.ts`（圆角角色）。

**同源背景**：`desktop-dimension-scale-design.md`（圆角角色与嵌套公式）、
`desktop-type-scale-design.md` §4.1（侧栏的紧凑导航档）。

---

## 九、Power / Bot Channel 侧栏：另一个包，另一套令牌

### 9.1 病灶：收敛没有跨包

`design_token_drift.test.ts` 只扫 `private/apps/desktop/src/renderer`。
**Power Renderer 在另一个包里**，于是 desktop 那套收敛在 Power 里完全不存在：

| 位置 | 写法 | 为什么是问题 |
| --- | --- | --- |
| Chat / Task / Skill 侧栏的空态 | `text-[10px]` / `text-[11px]` | 固定 px 不跟随界面缩放，且不在语义档位上 |
| 同上 | `text-muted-foreground/55` / `/60` | 次要文字只有一档，叠透明度不可收敛 |
| 同上 | `pl-9` / `pl-2` / `px-2` | 三个值“看起来都对”，因为它们分别对齐了不同的东西 |
| Chat 二维码容器 | `rounded-lg` | 命名档位而不是角色名 |
| Chat 二维码说明 | `text-[0.8125rem]` / `text-[0.6875rem]` | 任意 rem 值，绕过档位收敛 |
| Task / Skill 空态 | `min-h-8` + 手搭 `<div>` | 第二套行高 |

后果不是“不好看”，而是**同一个侧栏里出现两套字号与两套弱化程度**：
Chat 的 Bot Account 列表和它自己的空态说的不是同一种视觉语言。

### 9.1.1 空态字号按**插入位置**分档

同一个 `EmptyState` 组件同时服务于侧栏与主区域，而两处的合适字号不同：

| 表面 | 标题 | 说明 |
| --- | --- | --- |
| 侧栏业务列表（最小 240px） | `text-xs`（12px） | 与它旁边的行文字同档；写 14px 会比列表本身还重，像一条“内容” |
| 主区域 | `text-base`（14px） | 那是阅读面，空态可以当一个小标题 |

它以前写死 `text-base`，于是 Power 侧栏的空态比它上面那些行大一整档。
判据是**组件看得到自己在哪个表面**（`surface`），不是一刀切。

桌面侧栏与 Power 侧栏均使用 `EmptyPlaceholder` 的 `compact` 尺寸，标题统一为 `text-xs`。

### 9.2 两个新接口

**`SidebarSubText`（宿主注入）**——行外副文本：

```tsx
<SidebarSubText indent={1}>暂无执行记录</SidebarSubText>
```

它把三件事收进宿主：左缘对齐到同级行的文字线（带 `indent` 时按层进）、字号 `2xs`、弱化色 `muted-foreground`。
Power 不再自己拼 `<div>`——那是上面那三个内边距值的来源。

**`TreeItem` 的数字 `trailing` 由适配层包成计数胶囊**：

```tsx
trailing={workspace.skills.length}   // 只交出一个数
```

圆角、底色、字号都来自宿主。Power 自己拼一个圆角方块就会与行分叉（本轮之前就是这么做的）。

### 9.3 新增守卫：`packages/implementations/powers/scripts/power-renderer-tokens.test.mjs`

与 desktop 的 `design_token_drift` 同口径，补上那条**跨包缺口**：

1. 字号只能取语义档位，不得写任意值；
2. 弱化文字只有一档，不得叠透明度；
3. 圆角用角色名，不得用 Tailwind 命名档位；
4. **Power 集合的行只用注入的 `ListItem` / `TreeItem`**（不得自己写 `min-h-*`）；
5. **Power 集合的提示走 `ListHint`**（不得手搭小字号 `<div>`）。

入口：`pnpm -C packages/implementations/powers run test:renderer`。

> Power 页面内的集合使用注入的通用列表组件；正文使用页面与内容组件。

---
