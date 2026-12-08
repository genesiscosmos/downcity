/**
 * Presentation 的可执行生成示例；模型提示与离线验收共用这些声明式程序。
 * 示例只组合目录原语，不注册分账器/杠杆等领域组件，也不向模型开放代码执行。
 */

/** 点击或键盘选择受力区域；滑块改变力臂，图形与力的数值使用同一个 store。 */
export const DRAWING_EXAMPLE = `root = Stack([header, diagram, explanation, arm_control, buttons])
$selected = "load"
$arm = [120]
header = CardHeader("杠杆受力", "选择图中的力，调整动力臂")
diagram = Svg([beam, pivot, load, effort], 360, 200, "杠杆示意，两个受力区域可用键盘选择")
beam = Line(40, 100, 300, 100, "foreground", 4)
pivot = Polygon([160,100,145,125,175,125], "muted", "none")
load = SvgAction([Rect(30, 25, 60, 65, $selected == "load" ? "chart-2" : "border", "none", 0, 8), Line(60, 50, 60, 95, "foreground", 3), Polyline([52,85,60,95,68,85]), SvgText("100 N", 60, 20, "foreground", 16, "middle")], "选择阻力", @Set($selected, "load"), $selected == "load")
effort = SvgAction([Rect(140 + $arm[0], 25, 40, 65, $selected == "effort" ? "chart-2" : "border", "none", 0, 8), G([Path("M 0 0 L 0 42 M -8 34 L 0 42 L 8 34", "none", "foreground", 3)], 160 + $arm[0], 50), SvgText(@Round(10000 / $arm[0], 1) + " N", 160 + $arm[0], 20, "foreground", 16, "middle")], "选择动力", @Set($selected, "effort"), $selected == "effort")
explanation = TextContent($selected == "load" ? "阻力 100 N，阻力臂 100 cm。" : "平衡所需动力 " + @Round(10000 / $arm[0], 2) + " N。")
arm_control = Slider("arm", "continuous", 80, 140, 10, [120], "动力臂 (cm)", {}, $arm)
buttons = Buttons([Button("重置", @Reset($selected, $arm), "tertiary"), Button("解释当前受力", @ToAssistant("解释当前杠杆受力", {selected: $selected, arm_cm: $arm[0]}))])
`;

/** 金额输入为元；内部整数分，余数按当前列表顺序分配，同名成员由独立 id 区分。 */
export const LIST_EXAMPLE = `root = Stack([header, amount_control, name_control, add_control, summary, rows, buttons])
$amount = "100.01"
$name = ""
$next_id = 3
$people = [{id: 1, name: "Ada"}, {id: 2, name: "Zane"}]
header = CardHeader("分账", "金额四舍五入到分，余数按成员顺序分配")
amount_control = FormControl("总额（元）", Input("amount", "100.01", "text", {}, $amount))
name_control = FormControl("成员姓名", Input("name", "姓名可重复", "text", {}, $name))
clean_name = @Trim($name)
amount = @ToNumber($amount)
valid_amount = amount != null && amount >= 0 && amount <= 1000000
cents = valid_amount ? @Round(amount * 100) : 0
count = @Count($people)
divisor = count > 0 ? count : 1
add_control = clean_name != "" && count < 20 ? Buttons([Button("添加成员", Action([@Set($people, @Append($people, {id: $next_id, name: clean_name})), @Set($next_id, $next_id + 1), @Set($name, "")]))]) : TextContent(count >= 20 ? "最多 20 人" : "输入姓名后添加成员")
summary = TextContent(!valid_amount ? "请输入 0 到 1000000 的金额" : count == 0 ? "请添加成员" : "共 " + count + " 人，总额 " + cents + " 分")
rows = Stack(@Each($people, "person", Stack([TextContent(person.name + " (#" + person.id + ")"), TextContent(valid_amount ? (@Floor(cents / divisor) + (@IndexOf($people, "id", person.id) < cents % divisor ? 1 : 0)) + " 分" : "—"), Button("移除 " + person.name + " #" + person.id, @Set($people, @Remove($people, "id", person.id)), "tertiary")], "row", "s", "center", "between", true)))
buttons = Buttons([Button("重置", @Reset($amount, $name, $next_id, $people), "tertiary")])
`;

/** 现有参数图表用作回归场景，避免新增绘图能力影响标准图表与绑定。 */
export const CHART_EXAMPLE = `root = Stack([header, result, chart, control, buttons])
$rate = [5]
header = CardHeader("复利", "本金 10000 元，10 年")
values = @CompoundValues(10000, $rate[0] / 100, 10)
result = MetricIndicatorInline("¥" + @Round(@Last(values), 2), "第 10 年")
chart = LineChart(@YearLabels(10), [Series("余额（元）", values)], "linear", "年", "元", 240)
control = Slider("rate", "continuous", 0, 10, 1, [5], "年利率 (%)", {}, $rate)
buttons = Buttons([Button("重置", @Reset($rate), "tertiary"), Button("解释结果", @ToAssistant("解释当前复利结果", {rate: $rate[0]}))])
`;
