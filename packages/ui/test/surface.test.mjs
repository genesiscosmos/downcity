/** 通过实际 SDK 输出验证布局和分组不要求名称注册，标题也不会重置上层颜色。 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Card, Layout, List, PowerControls, SettingSection } from '../dist/index.js';

function surfaces(component, props = {}, children = 'Example') {
  const markup = renderToStaticMarkup(createElement(component, props, children));
  return [...markup.matchAll(/\bdata-surface="([^"]+)"/g)].map(match => match[1]);
}

test('侧栏和辅助栏共享默认配色，普通分组不另起配色', () => {
  assert.deepEqual(surfaces(Layout.Sidebar), ['bar']);
  assert.deepEqual(surfaces(Layout.BayBar), ['bar']);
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
  assert.deepEqual(surfaces(Layout.BayBar, {}, createElement(List.Panel, { 'data-surface': 'inspector' })), ['bar', 'inspector']);
});

test('对象把名称交给内容层，外壳不切换表面', () => {
  for (const component of [Card, List.Panel, SettingSection]) {
    const html = renderToStaticMarkup(createElement(component, { 'data-surface': 'inside' }, 'body'));
    assert.doesNotMatch(html.split('>')[0], /data-surface=/);
    assert.match(html, /<div (?=[^>]*data-surface="inside")(?=[^>]*dc-surface-content)[^>]*>body<\/div>/);
  }
  assert.deepEqual(surfaces(PowerControls.ListSection, { 'data-surface': 'tools' }), ['tools']);
  const nested = createElement(Card, { 'data-surface': 'inside' }, createElement(List.Panel, null, 'nested'));
  assert.deepEqual(surfaces(Layout.BayBar, {}, nested), ['bar', 'inside']);
});
