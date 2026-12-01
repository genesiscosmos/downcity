# Presentation

Presentation 使用 OpenUI 根据问题在 Desktop 回复正文中生成互动图解、列表计算工具、图表、表格和表单。模块按消息产生顺序穿插显示，成功发布后不重复显示对应成功工具活动。

## 使用

向 Agent 说“画能点选受力区域的杠杆图”“做能增删成员的分账器”或“用可调利率的图表解释复利”。`presentation.show` 接收 `content`（OpenUI Lang 字符串）与 `fallback_text`（文字摘要）。参数中的 content 优先生成，第一行写 root，子组件和数据随后定义，以便逐步呈现。

```json
{
  "content": "root = Stack([header, chart, buttons])\nheader = CardHeader(\"增长比较\")\nchart = LineChart([\"2024\", \"2025\"], [Series(\"收入\", [10, 20])])\nbuttons = Buttons([Button(\"解释结果\", @ToAssistant(\"解释图表结果\"))])\n",
  "fallback_text": "收入从 2024 年的 10 增长到 2025 年的 20。"
}
```

开放 84 个组件及配套 Item 与 SVG 图元，包括产品/概念卡片、列表、步骤、轮播、图标、图标按钮、Markdown、代码、图片和图库，以及布局、表格、图表和指标。输入包含日期、单选、多选、开关、Chips 和 OptionCards。实际签名与少量可执行示例由同一目录生成并注入模型说明。

模块内的文字使用宿主（Desktop）的 Markdown 方言：表格渲染为真正的表格，`mermaid` 围栏渲染为可缩放、可全屏的图表，公式走 KaTeX，本地图片沿用受控文件协议。宿主未提供该能力时退回上游渲染器，结构与交互不变，表格与围栏图表能力较弱。

## 交互

`$variables` 绑定本地参数；`@Set` 更新，`@Reset` 恢复默认，`@ToAssistant` 将问题与当前表单状态提交给当前对话。交互不额外调用模型，只有用户明确提交才发起新输入。

提供 `@CompoundValues(principal, annual_rate, years)` 与 `@YearLabels(years)` 支持复利探索。利率使用小数，0.05 表示 5%；本金范围 0–10¹²，年限为 1–100 整数。滑块绑定是数字数组，计算时使用 `$rate[0]`。

Desktop 本地保存状态，按消息来源定位，仅恢复同一内容，不跨设备同步。

图解使用 `Svg(children, width, height, label)`，内部可组合 `G`、`Circle`、`Rect`、`Line`、`Path`、`Polyline`、`Polygon` 和 `SvgText`。几何属性支持状态表达式，颜色使用 `none`、`foreground`、`muted`、`primary`、`background`、`border`、`destructive` 与 `chart-1` 至 `chart-5`；图表色缺少宿主令牌时使用语义色。

`SvgAction(children, label, action, pressed?)` 支持鼠标、Enter 和空格，`pressed` 表示选中态；图内动作与输入控件共用一个状态 store。给图和区域提供可读名称、至少 24×24 的命中区域，文字留在画布内，交互组不能嵌套。

```text
root = Stack([diagram, description])
$selected = false
diagram = Svg([region], 240, 100, "可选择的圆")
region = SvgAction([Circle(50, 50, 28, $selected ? "primary" : "border", "none")], "选择圆", @Set($selected, !$selected), $selected)
description = TextContent($selected ? "已选择" : "点击圆或用键盘选择")
```

列表计算提供 `@Append(items, item)`、`@Remove(items, field, value)`、`@Update(items, field, value, patch)`、`@Find(items, field, value)` 与 `@IndexOf(items, field, value)`；匹配自有字段的严格相等值，Find 无匹配返回 null，IndexOf 返回 -1。所有操作返回新值，不修改输入。`@Trim(value)` 去掉首尾空白，`@ToNumber(value)` 将十进制输入转换为有限数字，空白或非法值返回 null。

分账等金额计算先校验输入与范围，转换为整数分，再按人数取整并按稳定列表顺序分配余数。姓名允许重复，成员使用独立 id；空列表提示添加成员，非法金额不显示结算操作，行内输入字段名按 id 生成。

## 渐进预览与限制

首轮预览仅用于消息尾部的 Presentation 调用，展示已闭合且通过局部检查的 OpenUI 语句。生成中及提交等待期间，表单和 SVG 操作统一禁用；Action 最终校验成功后转为可交互模块。Provider 必须实际发送 Tool 参数增量；并发内容或不支持增量的路径降级为完整发布。

图片允许真实 http(s) URL、内联位图及当前 Workspace 授权的本地绝对路径；本地显示使用受控文件协议。先创建并核实本地图片，再调用 `show`，相对地址先解析为绝对路径。发布前检查初态界面的本地图片；缺失、不可读、非图片、格式不支持或明显损坏时返回 `success: false`、`published: false`，不输出 view。支持 PNG、JPEG、GIF、WebP 的有界结构检查，不替代浏览器完整解码；单张最多 8 MiB、合计最多 32 MiB，图片像素总数每张最多 4000 万，检查受 15 秒预算及调用取消信号约束。远程 HTTP 图片不由发布动作预取。

`published: true` 仅确认界面发布。正式模块中实际观察到的普通图片、Markdown 图片和背景图加载失败会保留文字与提示，并由宿主绑定原消息、原工具调用及原轮来源保存。原轮能接收时投递运行时事实；原轮已结束或暂未接收时，记录留在 Presentation 私有存储中供该会话后续轮次读取，不自动启动模型或重新发布界面。同一资源失败持久去重，重开消息不重复启动处理；未获得保存确认时显示反馈失败提示。预览不投递正式资源失败。交互产生的新资源以对应状态下的实际加载结果为准。

CodeBlock 只展示代码。不支持 Query、Mutation、Run、OpenUrl 和任意业务执行；EditableTable、Modal 及其余新增图表暂未开放。模块内容最多 240 KiB、200 条语句、32 层嵌套，外壳最多 256 KiB；提交参数最多 16 KiB。本地缓存受现有容量限制，超限时不保存恢复状态。

单幅 SVG 最多 1000 个节点、16 层分组；画布宽高 1–2000、坐标 ±10000、路径最多 512 段。只接受受控图元，不开放 HTML、CSS 或脚本。列表最多 1000 项、8 层 JSON、10000 个数据节点；文本最多 4096 字符，拒绝原型属性。

依赖固定版本 `@openuidev/lang-core` 1.0.1、`@openuidev/react-lang` 1.0.1、`@openuidev/react-ui` 0.18.1，MIT 许可：[OpenUI](https://github.com/thesysdev/openui)。不使用其 Gateway 或会话后端。
