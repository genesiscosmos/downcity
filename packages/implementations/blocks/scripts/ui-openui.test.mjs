/** IUI 的发布、流式解码、提交来源与历史 OpenUI 读取边界。 */
import { compile_iui } from "@downcity/ui/iui/compiler";
import assert from "node:assert/strict";
import test from "node:test";
import { parse_ui_content } from "../bin/ui/OpenUICatalog.js";
import { UIBlock } from "../bin/ui/Block.js";
import { SESSION_HOOK_POINTS } from "@downcity/type";
import { COMPOUND_VALUES } from "../bin/ui/Functions.js";
import { read_iui_content, read_ui_content } from "../bin/ui/ViewProtocol.js";
import { submit_ui_action } from "../bin/ui/SubmitAction.js";

const context = {};
const content = [
  '### 预计工期',
  '```iui-js\nconst [people, set_people] = useState(3)\nconst days = Math.ceil(30 / people)\n```',
  '<Slider label="团队人数" min={1} max={10} step={1}\n  value={people} onChange={set_people} />',
  '<Text>{people} 人，预计 {days} 天</Text>',
  '<Button submit={{ people, days }}>检查排期</Button>',
].join('\n\n');

const block = new UIBlock();
const hook = block.session_hooks.pipeline[SESSION_HOOK_POINTS.iui_view][0];
const publish = (value = '````iui\n' + content + '\n````') => hook({ context, value });

test("原生围栏发布正式 IUI；模型无展示工具，提示示例可直接发布", async () => {
  assert.equal(block.actions, undefined);
  const part = await publish();
  assert.equal(part.schema_version, 2);
  assert.equal(read_iui_content(part), content);
  assert.equal(read_ui_content(part), undefined);
  assert.equal(part.data.markdown, '````iui\n' + content + '\n````');
  const prompt = await block.system(context);
  assert.doesNotMatch(prompt, /OpenUI|@ToAssistant|ui\.show/);
  const example = prompt.slice(prompt.indexOf('```iui\n'));
  assert.match(read_iui_content(await publish(example)), /```iui-js\nconst/);
});

test("禁止远程调用、未知组件、未完成描述；字符串中的同名词不误判", () => {
  for (const bad of ['root = Query("secret", {})', 'root = Button("Go", @OpenUrl("https://example.com"))', 'root = Unknown("bad")', 'root = Stack([missing])']) assert.throws(() => parse_ui_content(bad));
  assert.doesNotThrow(() => parse_ui_content('root = Stack([text])\ntext = TextContent("Query() is text")'));
});

test('未闭合和空内容不发布；局部错误保留视图且不授予操作或图片权限', async () => {
  for (const value of ['```iui\n<Text>Draft</Text>', '```iui\n \n```']) {
    assert.equal(await publish(value), value);
  }
  const invalid = await publish('```iui\n<Button submit={{}}>' + 'a'.repeat(513) + '</Button>\n```');
  assert.deepEqual(compile_iui(read_iui_content(invalid)).submissions, []);
  const missing = await publish('```iui\n<Missing />\n```');
  assert.equal(missing.type, 'view');
  const broken = await publish('```iui\n<Card>\n```');
  assert.equal(broken.data.invalid, true);
  const image = '```iui\n<Image src="/no-workspace/image.png" alt="test" />\n```';
  const restricted = await hook({ value: image, context: { call: { abort_signal: new AbortController().signal } } });
  assert.deepEqual(restricted.data.blocked, ['/no-workspace/image.png']);
});

test('IUI 只接收正式视图声明的意图与显式 JSON 对象，历史提交仍可带表单', async () => {
  const part = { ...await publish(), part_id: 'part', step_id: 'step' };
  const message = { role: 'agent', turn_id: 'origin', message_id: 'message', session_id: 'session', parts: [part] };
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
  message.parts = [{ ...part, block_id: 'presentation' }];
  await assert.rejects(submit_ui_action(host, request));
  message.parts = [{ ...part, type: 'text', preview: 'iui' }];
  await assert.rejects(submit_ui_action(host, request));
  message.parts = [{ ...part, data: { ...part.data, markdown: 'different' } }];
  await assert.rejects(submit_ui_action(host, request));
  message.parts = [{ ...part, step_id: undefined }];
  await assert.rejects(submit_ui_action(host, request));
  assert.equal(inputs.length, 0);
  message.parts = [part];
  assert.equal((await submit_ui_action(host, request)).accepted, true);
  assert.deepEqual(inputs[0].query, [{ type: 'data', data_type: 'ui_action', data_id: 'id', data: action }]);
  for (const block_id of ['ui', 'presentation']) {
    const data = { format: 'openui-lang', catalog_id: `downcity.${block_id}.openui.v1`, content: 'root = Stack([])' };
    message.parts = [{ ...part, block_id, data, source_tool_call_id: 'legacy' }];
    assert.equal(read_iui_content(message.parts[0]), undefined);
    assert.equal(read_ui_content(message.parts[0]), data.content);
    const legacy = { ...action, request_id: block_id, label: '发送', payload: { form_values: { name: 'Alice' } } };
    assert.equal((await submit_ui_action(host, { ...request, action: legacy })).accepted, true);
  }
});

test("领域复利函数保留正确数值并限定采样规模", () => {
  const values = COMPOUND_VALUES.fn({ principal: 10000, annual_rate: 0.05, years: 10 });
  assert.equal(values.length, 11);
  assert.ok(Math.abs(values[10] - 16288.94626777442) < 1e-6);
});
