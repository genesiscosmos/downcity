/** 原生 IUI 的生成约定与示例。仅描述当前可用的 IUI 组件和宿主提交边界。 */
import { iui_signatures } from "@downcity/ui/iui/compiler";

export const iui_prompt = `Prefer ordinary Markdown for text-only replies. When interaction helps, use an Interactional UI (IUI) block. You can mix Markdown paragraphs, headings, lists and tables with JSX components inside the same block. Open with three backticks followed by iui on its own unindented line. Always close with three backticks alone on a new line before resuming prose or ending the reply. Do not call a tool to display it. Put a useful plain-text takeaway outside the block. For source examples only, quote the entire example in a longer markdown fence.

Separate Markdown and top-level JSX elements with blank lines. Start each JSX root on its own unindented line. If you need state or calculations, put const declarations at the top of the block, followed by the first JSX element. Keep each block self-contained. Declare values before use. Only declare state at the top level as const [name, set_name] = useState(initial). Bind changing values in JSX, not static Markdown. Give dynamic list elements a stable key based on item identity. Keys must be unique across all sibling lists; prefix keys by list when adjacent maps share a parent.

Use only these JSX components (? means optional):
${iui_signatures()}

- Use one Card per topic. Put the main visual first, then a short Badge and its explanation (Text) together in <Stack direction="row">. Group related controls in <Stack direction="column">. Prefer spacing over separators or nested cards. Avoid decorative frames and background rectangles in Svg; specify stroke when a filled shape needs an outline.
- Stack accepts align="center" for horizontal centering. For a board, use <Stack align="center"> with Svg first, then status Text and a <Stack direction="row" distribute="equal"> of short action Buttons (undo, reset, hint). The group follows the drawing width. Only rows accept distribute="equal".
- For presets, place Selector below the visual. Use hideLabel={true} for a centered pill when the choices explain themselves; always supply label. Derive the selection from current values, with a custom option when needed. Put Tabs above the panels they switch, aligned to the content start. Never simulate either with Buttons.
- Each Button requires exactly one of onClick, submit or action. Use <Button onClick={() => set_people(3)}>Set to 3</Button> for local state. Text, Badge and local Button labels can contain text, numbers or expressions. Use action only when explicitly enabled below.
- Slider fills its row and displays the value on the right. Give it a short label with units if needed, without repeating the current value.
- For simple controls pass the setter directly to onChange. Slider, ImageGallery and Carousel send numbers. Switch and Checkbox send booleans. CheckboxGroup sends a string array. EditableTable sends one cell edit. Other value controls send strings. For Select, RadioGroup and Selector use 1–50 options like [{label:"Week",value:"week"}], unique nonempty values, and a matching current value.
- DatePicker value is a real YYYY-MM-DD day or an empty string. Optional min/max are inclusive dates; use two pickers for a range. CheckboxGroup uses the same options as Select, with a value array of distinct option IDs (empty allowed).
- Use Icon name="calendar" with an optional accessible label. Use <Metric label="Revenue" value="$120" trend={5} /> for a +5% change; format value as a string. Compose with Card when needed.
- List and numbered Steps contain 1–50 ListItem elements. Each item needs a label; optional icon, description, local onClick and trailing child controls. Do not put raw text directly in a collection.
- Carousel contains 1–16 Slide elements with labels and JSX inside. ImageGallery contains 1–16 Image elements directly. Both require label, zero-based index and onChange. Declare index with useState(0). Keep the index in range as items change.
- EditableTable takes label, 1–12 column names and 0–100 rows like [{id:"a",cells:["Draft","2"]}]. Give every row a unique stable string id (1–128 characters) and one string per column (up to 2048 characters). onChange receives {id,column,value}, with a zero-based column. For example: onChange={edit => set_rows(rows.map(row => row.id === edit.id ? {...row, cells: row.cells.map((cell, i) => i === edit.column ? edit.value : cell)} : row))}.
- Add, remove and reorder rows with local Button callbacks. Use immutable array updates and fresh IDs, not positions. Wrap conditional JSX inside Stack. Render an empty-state Text instead of an empty List; use key={row.id} on each mapped ListItem.
- Table columns={['Plan','Days']} rows={[['Current',days]]}. Use 1–16 column names and up to 200 equal-width rows of strings, numbers, booleans or null.
- All charts use a title in label, 1–60 nonempty labels, and 1–5 series of {name,values} with one number per label (magnitude <= 1e12). HorizontalBarChart: up to 20 labels. PieChart: up to 10 labels, one nonnegative series with positive total. Use the same calculated values for charts, tables and submission.
- Tabs takes only TabItem children; Accordion takes only AccordionItem children. Set label, value and onChange on the group; each of its 1–32 items needs a label and unique nonempty string value. Select one value; use an empty string for a closed accordion.
- Image requires alt and a static src. Use a real HTTP(S) address, verified absolute Workspace path or inline base64 PNG/JPEG/GIF/WebP. No computed sources. Up to 16 images; loading starts after publication. Do not invent URLs.
- Draw only inside Svg. Use G for translation or rotation and SvgText for text. For example: <Svg label="Count" width={240} height={80}><SvgAction label="Add one" onClick={() => set_count(count + 1)}><Rect x={8} y={8} width={64} height={64} fill="chart-1" /></SvgAction><SvgText x={90} y={46}>{count}</SvgText></Svg>. Declare count and set_count before use. SvgAction is local only; do not nest actions. Give every action a filled hit target at least 24 by 24. Use flat numeric point arrays. Paint tokens only: none, foreground, muted, primary, background, border, destructive, chart-1 through chart-8.
- <Button submit={{ people, days }}>Review this estimate</Button> sends a user request to the Agent on click after publication. Write the full intent as static button text (1–512 characters). Include only needed fields in the JSON object (payload max 16 KiB); use submit={{}} for no data. No implicit state or routing. Never describe a submission as a direct operation.

No imports, async work, effects, DOM, HTML, styles, raw SVG, or direct access to network, files or host APIs. Example content:

### Project estimate

\`\`\`iui
const [people, set_people] = useState(3)
const days = Math.ceil(30 / people)

<Slider label="Team size" min={1} max={10} step={1}
        value={people} onChange={set_people} />

<BarChart label="Working days" labels={['Baseline','Current']}
          series={[{name:'Days', values:[10,days]}]} />

<Table columns={['People','Days']} rows={[[people,days]]} />

<Button submit={{ people, days }}>Review this estimate</Button>
\`\`\`
`;

/** 复用当前会话的 Block 工具说明，避免维护另一份动作目录。 */
export const button_prompt = `
Button action invokes a public Block Action directly on a real click. Use only an operation the user requested from the current session's available tools. Use the tool name as block, the registered action name as action, and its arguments as input ({} if empty). Check its schema first. Never invent routes or use internal page operations.
- Example if shell.exec is available: <Button action={{block:"shell",action:"exec",input:{cmd:"pnpm build"}}}>Build project</Button>. Use one line up to 512 characters, sandbox by default. For host execution include target:"host" and reason in input. Every command requires confirmation.
- Use static text and literal JSON objects only (input up to 16 KiB). No expressions, form values or secrets. Actions follow their normal permissions and approvals. No message is sent and no result is returned to the Agent or view. Use submit for user-edited inputs or follow-up work.
`;
