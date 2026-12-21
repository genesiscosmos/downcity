/** IUI 的发布、流式解码、提交来源与历史 OpenUI 读取边界。 */
import assert from "node:assert/strict";
import test from "node:test";
import { parse_ui_content } from "../bin/ui/OpenUICatalog.js";
import { UIPower } from "../bin/ui/Power.js";
import { preview_ui_tool } from "../bin/ui/renderer/UIPreview.js";
import { COMPOUND_VALUES } from "../bin/ui/Functions.js";
import { read_iui_content, read_ui_content } from "../bin/ui/ViewProtocol.js";
import { submit_ui_action } from "../bin/ui/SubmitAction.js";

const context = {};
const content = [
  '### 预计工期',
  '```iui-js\nconst [people, set_people] = useState(3)\nconst days = Math.ceil(30 / people)\n```',
  '<Slider label="团队人数" min={1} max={10} step={1}\n  value={people} onChange={set_people} />',
  '<Text>{people} 人，预计 {days} 天</Text>',
  '<Submit label="检查排期" data={{ people, days }} />',
].join('\n\n');

async function publish(source = content) {
  return new UIPower().actions.show.execute({ context, input: { content: source, fallback_text: "3 人需 10 天" } });
}

test("只发布 IUI 原始源码，回执不重复全文，模型示例可发布", async () => {
  const result = await publish();
  assert.equal(result.success, true);
  assert.equal(result.data.published, true);
  assert.equal(result.data.summary, "3 人需 10 天");
  assert.match(result.data.next_step, /finish with a brief text response/);
  const part = result.messages[0].parts[0];
  assert.equal(part.schema_version, 2);
  assert.deepEqual(part.data, { format: "iui", catalog_id: "downcity.ui.iui.v1", content });
  assert.equal(read_iui_content(part), content);
  assert.equal(read_ui_content(part), undefined);
  assert.equal(JSON.stringify(result.data).includes("Slider"), false);
  const prompt = await new UIPower().system(context);
  assert.doesNotMatch(prompt, /OpenUI|@ToAssistant/);
  assert.equal((await publish(prompt.slice(prompt.indexOf('### Project estimate')))).success, true);
});

test("禁止远程调用、未知组件、未完成描述；字符串中的同名词不误判", () => {
  for (const bad of ['root = Query("secret", {})', 'root = Button("Go", @OpenUrl("https://example.com"))', 'root = Unknown("bad")', 'root = Stack([missing])']) assert.throws(() => parse_ui_content(bad));
  assert.doesNotThrow(() => parse_ui_content('root = Stack([text])\ntext = TextContent("Query() is text")'));
});

test("逐字符传输保留未闭合 JSX，截断的转义和代理对不泄漏，只有 args.content 产生预览", () => {
  const input = JSON.stringify({ action: 'show', args: { content, fallback_text: 'summary' } });
  const tool = { tool_name: 'ui', state: 'input-streaming', input_text: input };
  const decode = input_text => read_iui_content(preview_ui_tool({ ...tool, input_text }));
  let previous = '';
  for (let end = 0; end <= input.length; end++) {
    const prefix = decode(input.slice(0, end)) ?? '';
    assert.ok(content.startsWith(prefix) && prefix.startsWith(previous));
    previous = prefix;
  }
  assert.equal(previous, content);
  assert.equal(decode(input.slice(0, input.indexOf('onChange'))), content.slice(0, content.indexOf('onChange')));
  const start = '{"action":"show","args":{"content":"Hi';
  for (const tail of ['\\', '\\u12', '\\ud83d', '\\ud83d\\ude']) assert.equal(decode(start + tail), 'Hi');
  assert.equal(decode(start + '\\ud83d\\ude00'), 'Hi😀');
  assert.equal(decode(start + '\\z'), undefined);
  assert.equal(decode(JSON.stringify({ action: 'show', other: { content } })), undefined);
  assert.equal(decode(JSON.stringify({ action: 'other', args: { content } })), undefined);
  const reversed = JSON.stringify({ args: { content }, action: 'show' });
  assert.equal(decode(reversed.slice(0, -2)), undefined);
  assert.equal(decode(reversed), content);
  assert.equal(preview_ui_tool({ ...tool, state: 'failed' }), null);
  assert.equal(preview_ui_tool({ ...tool, tool_name: 'other' }), null);
});

test("发布回执不强制终止：不同模块可以依次发布，失败后可修正", async () => {
  const action = new UIPower().actions.show;
  for (const source of ['   ', `<Submit label="${'x'.repeat(513)}" data={{}} />`, '<Stack>', '<Missing />', '```iui-js\nimport foo from "foo"\n```', '<Submit label={intent} data={{}} />', '<Text style={{}}>内容</Text>']) await assert.rejects(publish(source));
  for (const title of ['产品', '对比', '概念']) {
    const result = await action.execute({ context, input: { content: `<Text>${title}</Text>`, fallback_text: title } });
    assert.equal(result.success, true);
    assert.equal(result.data.summary, title);
    assert.equal(result.messages.length, 1);
    assert.match(result.data.next_step, /distinct remaining content/);
  }
});

test('IUI 只接收正式视图声明的意图与显式 JSON 对象，历史提交仍可带表单', async () => {
  const part = { ...(await publish()).messages[0].parts[0], part_id: 'part', source_tool_call_id: 'tool' };
  const message = { role: 'agent', message_id: 'message', session_id: 'session', parts: [part] };
  const inputs = [];
  const host = { system: {
    read_agent_session_message: async ({ message_id }) => message_id === message.message_id ? message : null,
    prompt_agent_session: async input => { inputs.push(input); return { session_id: input.session_id, turn_id: 'turn' }; },
  } };
  const action = {
    schema_version: 1, request_id: 'id', source_message_id: 'message', source_part_id: 'part',
    intent: '检查排期', label: '检查排期', payload: { context: { people: 5, days: 6 } },
  };
  const request = { agent_id: 'agent', session_id: 'session', session_type: 'chat', action };
  for (const patch of [
    { intent: '其他' }, { label: '其他', intent: '其他' }, { source_message_id: 'other' }, { source_part_id: 'other' },
    { payload: {} }, { payload: { context: [] } }, { payload: { context: {}, form_values: {} } },
    { payload: { context: {}, session_id: 'other' } }, { payload: { context: { text: 'a'.repeat(16384) } } },
  ]) await assert.rejects(submit_ui_action(host, { ...request, action: { ...action, ...patch } }));
  await assert.rejects(submit_ui_action(host, { ...request, actor: 'other' }));
  message.parts = [{ ...part, power_id: 'presentation' }];
  await assert.rejects(submit_ui_action(host, request));
  message.parts = [{ ...part, source_tool_call_id: undefined }];
  await assert.rejects(submit_ui_action(host, request));
  assert.equal(inputs.length, 0);
  message.parts = [part];
  assert.equal((await submit_ui_action(host, request)).accepted, true);
  assert.deepEqual(inputs[0].query, [{ type: 'data', data_type: 'ui_action', data_id: 'id', data: action }]);
  for (const power_id of ['ui', 'presentation']) {
    const data = { format: 'openui-lang', catalog_id: `downcity.${power_id}.openui.v1`, content: 'root = Stack([])' };
    message.parts = [{ ...part, power_id, data }];
    assert.equal(read_iui_content(message.parts[0]), undefined);
    assert.equal(read_ui_content(message.parts[0]), data.content);
    const legacy = { ...action, request_id: power_id, label: '发送', payload: { form_values: { name: 'Alice' } } };
    assert.equal((await submit_ui_action(host, { ...request, action: legacy })).accepted, true);
  }
});

test("领域复利函数保留正确数值并限定采样规模", () => {
  const values = COMPOUND_VALUES.fn({ principal: 10000, annual_rate: 0.05, years: 10 });
  assert.equal(values.length, 11);
  assert.ok(Math.abs(values[10] - 16288.94626777442) < 1e-6);
});
