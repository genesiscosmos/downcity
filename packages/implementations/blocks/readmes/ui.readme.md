# UI

UI Block 在 Desktop 回复中显示 Interactional UI（IUI）。例如，向 Agent 说“做一个可以调整团队人数的工期估算器”。拖动滑块即可在本地重算工期，只有点击提交按钮才会向当前对话发送请求。

## 发布

在 Agent 的 Markdown 正文中用独立的 `iui` 围栏插入界面。生成时可预览，校验通过后才能提交。普通文档、引用和用户输入中的示例只作为文本展示。

````md
按 30 人天估算，3 人需要 10 个工作日。

```iui
const [people, set_people] = useState(3)
const days = Math.ceil(30 / people)

<Slider label="团队人数" min={1} max={10} step={1}
        value={people} onChange={set_people} />

<Text>{people} 人，预计 {days} 个工作日</Text>

<Button submit={{ people, days }}>请检查这份排期</Button>
```
````

用空行分隔顶部声明和 JSX 元素。如果直接使用含 `iui-js` 围栏的 SDK 源码，外层 `iui` 围栏使用四个反引号。JSX 支持多行。只在顶层用 `const [name, set_name] = useState(initial)` 声明状态，计算结果写在 JSX 表达式中，静态 Markdown 不会跟随输入变化。动态列表的每一项使用稳定的业务 `key`。

## 交互

| 组件 | 用法 |
| --- | --- |
| `Stack` | `direction="column"` 纵向排列，`direction="row"` 横向排列。 |
| `Text` | 在子内容中混排文字和表达式。 |
| `Button` | `onClick` 更新本地状态，`action` 直接调用 Block Action，`submit` 向 Agent 提交请求。三者必选其一。 |
| `Slider` | 提供 `label`、`min`、`max`、`step` 和 `value`，`onChange` 接收数字。 |
| `Input`、`Textarea` | 提供 `label`、`value`，`onChange` 接收字符串。 |
| `Checkbox`、`Switch` | 提供 `label`、`checked`，`onChange` 接收布尔值。 |
| `Card`、`Badge`、`Separator` | 卡片可设置 `title` 和 `description`。徽标包含文本，分隔线无内容。 |
| `Select`、`Selector`、`RadioGroup` | 提供 `label`、`options={[{label:"周",value:"week"}]}` 和匹配的 `value`，`onChange` 接收字符串。 |
| `DatePicker` | `value` 使用真实的 `YYYY-MM-DD` 日期或空字符串。`min` 和 `max` 限定可选日期，包含两端。区间用两个选择器。 |
| `CheckboxGroup` | 与 `Select` 共用 1–50 个选项。`value` 和 `onChange` 使用不重复的选项值数组，可为空。 |
| `Icon`、`Metric` | 图标用 `name` 指定，例如 `calendar`。指标需要 `label` 和已格式化的字符串 `value`，可设 `description` 和百分比变化 `trend`（5 表示 +5%）。 |
| `List`、`Steps`、`ListItem` | 列表或自动编号的步骤包含 1–50 个条目。条目有 `label`，可加 `description`、`icon`、本地 `onClick` 和行尾组件。 |
| `ImageGallery`、`Carousel`、`Slide` | 画廊直接放 `Image`，轮播放有 `label` 的 `Slide`，均支持 1–16 项。容器提供 `label`、从 0 开始的 `index` 与 `onChange`。 |
| `EditableTable` | `label`、1–12 个列名 `columns`、0–100 个 `rows`。每行如 `{id:"a",cells:["设计","2"]}`，ID 唯一且稳定（1–128 字符），每格为不超过 2048 字符的字符串。`onChange` 接收 `{id,column,value}`，列号从 0 开始。 |
| `Table` | `columns={['人数','天数']}` 和 `rows={[[people,days]]}`，每行与表头等宽。 |
| `BarChart`、`HorizontalBarChart`、`LineChart`、`AreaChart`、`PieChart` | `label="工期" labels={['原方案','当前']} series={[{name:'天数',values:[10,days]}]}`。饼图只接受一组非负值，合计须大于零。 |
| `Tabs`、`TabItem` | 使用 `label`、`value` 和 `onChange`。每个子项提供 `label` 和唯一非空 `value`。 |
| `Accordion`、`AccordionItem` | 同样使用字符串值，单项展开，空字符串收起全部。两类容器均限制为 1–32 项。 |
| `Image` | 传静态 `src` 和 `alt`，仅在正式发布后由宿主解析，失败时显示替代文字。 |
| `Svg`、`G`、`SvgAction` | 指定画布宽、高与标签。`SvgAction` 的 `onClick` 只改变本地状态，支持键盘操作，不允许嵌套。 |
| `Circle`、`Rect`、`Line`、`Path`、`Polyline`、`Polygon`、`SvgText` | 只在绘图容器内使用，采用 SDK 主题颜色。 |

编辑时按行 ID 更新对应单元格。用 `Button` 和数组操作增删、排序，映射 `ListItem` 时使用 `key={row.id}`，列表为空时改用 `Text`。这样排序后行操作仍指向原记录。

`action` 直接调用当前会话可用的公开 Block Action。`block` 和 `action` 指定名称，`input` 是符合该操作参数定义的固定 JSON 对象（最多 16 KiB），无参数时写 `{}`。需要读取表单值时用 `submit`。点击后按该操作的权限和审批规则执行，不会向 Agent 发消息，也不会把结果返回给 Agent 或视图。

例如，`<Button action={{ block: "shell", action: "exec", input: { cmd: "pnpm build" } }}>构建项目</Button>` 请求执行固定的单行命令（最多 512 个字符）。默认使用沙箱，宿主机执行时填写 `target: "host"` 和 `reason`。每次点击都要确认命令、目标和目录。

`action` 和 `submit` 仅在界面通过校验并发布后可用，按钮文字必须是固定文本（1–512 个字符）。`submit` 使用按钮文字作为请求意图，值为可引用本地状态的 JSON 对象，提交内容限 16 KiB。只发送明确列出的字段，没有数据时使用 `submit={{}}`。

## 预览与限制

正文生成时，Desktop 逐步显示完整组件。下一段内容未写完时，已有界面仍可操作，本地调整保留到正式发布。相邻列表共享父节点时，给每组 key 加不同前缀。正式界面渲染失败时，宿主只反馈固定错误类别，不自动重新生成。发布时校验完整源码和文字摘要；消息外壳连同内容最多 256 KiB。使用 `Image` 时可以引用真实 HTTP(S) 地址、工作区绝对路径，或内联 PNG、JPEG、GIF、WebP 位图。每份文档最多 16 个不同来源，每帧最多 16 张图片。生成期间只显示替代文字，发布前校验本地文件。图片加载失败不会触发新请求。

仅使用上述组件，不支持自定义样式、HTML、原始 SVG、模块导入、异步任务或直接访问网络、文件和宿主 API。
