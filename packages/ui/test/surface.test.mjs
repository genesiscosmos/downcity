/** 通过实际 SDK 输出验证布局和分组不要求名称注册，标题也不会重置上层颜色。 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Accordion, Card, Layout, List, Menu, PowerControls, SettingSection, SurfaceProvider, ThemeContainer } from '../dist/index.js';

function surfaces(component, props = {}, children = 'Example') {
  const markup = renderToStaticMarkup(createElement(component, props, children));
  return [...markup.matchAll(/\bdata-surface="([^"]+)"/g)].map(match => match[1]);
}

test('独立 SDK 不给组件分配应用专属的区域名', () => {
  assert.deepEqual(surfaces(Layout.Sidebar), []);
  assert.deepEqual(surfaces(Layout.Main), []);
  assert.deepEqual(surfaces(Menu.Surface), []);
  assert.deepEqual(surfaces(ThemeContainer), []);
  assert.deepEqual(surfaces(Layout.BayBar), []);
  assert.deepEqual(surfaces(List.Panel), []);
  assert.deepEqual(surfaces(List.Panel, { variant: 'inset' }), []);
  assert.deepEqual(surfaces(Card), []);
  assert.deepEqual(surfaces(SettingSection, { variant: 'inset' }), []);
  assert.deepEqual(surfaces(Layout.Body), []);
});

test('同一任意名称可直接用于不同布局和列表，不被内部标题或布局变体替换', () => {
  const name = 'reading-room';
  for (const component of [Layout.Sidebar, Layout.BayBar, Layout.Main, Layout.Body, List.Panel, Card, SettingSection]) {
    assert.deepEqual(surfaces(component, { 'data-surface': name }), [name]);
  }
  assert.deepEqual(surfaces(List.Panel, { 'data-surface': name, variant: 'inset' }), [name]);
  assert.deepEqual(surfaces(Layout.Main, { 'data-surface': name }, createElement(Layout.Header, { title: 'Notes' })), [name]);
});

test('Power 分组保持继承，宿主可显式指定内容配色', () => {
  const content = createElement(SettingSection, { title: 'Info', variant: 'padded' },
    createElement(PowerControls.ListSection, { label: 'Power' }, createElement(List.Item, { label: 'ID' })));
  for (const name of ['bar', 'reading-room', 'raised']) {
    assert.deepEqual(surfaces(Layout.BayBar, { 'data-surface': name }, content), [name]);
  }
  assert.deepEqual(surfaces(Layout.BayBar, {}, createElement(List.Panel, { 'data-surface': 'inspector' })), ['inspector']);
});

test('对象把名称交给内容层，外壳不切换表面', () => {
  for (const component of [Card, List.Panel, SettingSection]) {
    const html = renderToStaticMarkup(createElement(component, { 'data-surface': 'inside' }, 'body'));
    assert.doesNotMatch(html.split('>')[0], /data-surface=/);
    assert.match(html, /<div (?=[^>]*data-surface="inside")(?=[^>]*dc-surface-content)[^>]*>body<\/div>/);
  }
  assert.deepEqual(surfaces(PowerControls.ListSection, { 'data-surface': 'tools' }), ['tools']);
  const nested = createElement(Card, { 'data-surface': 'inside' }, createElement(List.Panel, null, 'nested'));
  assert.deepEqual(surfaces(Layout.BayBar, {}, nested), ['inside']);
});


test('应用默认值按组件生效，Power 分组复用列表策略，不额外创建 DOM', () => {
  const defaults = { Sidebar: 'rail', BayBar: 'tools', MainView: 'page', Card: 'sheet', ListPanel: 'rows',
    Accordion: 'details', SettingSection: 'preferences', Menu: 'popup' };
  const result = surfaces(SurfaceProvider, { surfaces: defaults }, [Layout.Sidebar, Layout.BayBar, Layout.Main,
    Card, List.Panel, PowerControls.ListSection, Accordion, SettingSection, Menu.Surface].map((component, key) =>
    createElement(component, { key }, 'content')));
  assert.deepEqual(result, ['rail', 'tools', 'page', 'sheet', 'rows', 'rows', 'details', 'preferences', 'popup']);
  assert.equal(renderToStaticMarkup(createElement(SurfaceProvider, { surfaces: defaults }, 'body')), 'body');
  assert.deepEqual(surfaces(List.Panel), []);
});

test('局部覆盖、显式继承和嵌套主题不污染相邻区域', () => {
  const result = surfaces(SurfaceProvider, { surfaces: { Card: 'outer', ListPanel: 'rows', Sidebar: 'rail' } }, [
    createElement(SurfaceProvider, { key: 1, surfaces: { Card: 'inner', ListPanel: undefined } },
      createElement(Card, null, createElement(List.Panel))),
    createElement(Card, { key: 2, 'data-surface': 'explicit' }),
    createElement(Card, { key: 3, 'data-surface': null }),
    createElement(SurfaceProvider, { key: 4, surfaces: { ListPanel: null } }, createElement(List.Panel)),
    createElement(ThemeContainer, { key: 5 }, createElement(Card)),
    createElement(Layout.Sidebar, { key: 6 }),
    createElement(Layout.BayBar, { key: 7 }),
  ]);
  assert.deepEqual(result, ['inner', 'rows', 'explicit', 'outer', 'rail']);
});

test('不注册任何产品名称，同一棵树仅在应用显式配置后输出区域', () => {
  const root = createElement(ThemeContainer, null, createElement(Layout, { mode: 'left',
    navigation: 'nav', sidebar: createElement(Layout.Sidebar), baybar: createElement(Layout.BayBar),
  }, createElement(Layout.Main, null, createElement(List.Panel, null, createElement(Card)))));
  assert.deepEqual(surfaces(SurfaceProvider, { surfaces: {} }, root), []);
  assert.deepEqual(surfaces(SurfaceProvider, { surfaces: {
    Sidebar: 'rail', MainView: 'writing', BayBar: 'tools', ListPanel: 'rows', Card: 'details',
  } }, root), ['rail', 'rail', 'writing', 'writing', 'rows', 'details', 'tools']);
});
