/** 通过实际 SDK 输出验证布局和分组不要求名称注册，标题也不会重置上层颜色。 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Layout, List } from '../dist/index.js';

function surfaces(component, props = {}, children = 'Example') {
  const markup = renderToStaticMarkup(createElement(component, props, children));
  return [...markup.matchAll(/\bdata-surface="([^"]+)"/g)].map(match => match[1]);
}

test('侧栏和辅助栏共享默认配色，分组用独立名称', () => {
  assert.deepEqual(surfaces(Layout.Sidebar), ['bar']);
  assert.deepEqual(surfaces(Layout.BayBar), ['bar']);
  assert.deepEqual(surfaces(List.Panel), ['group']);
  assert.deepEqual(surfaces(Layout.Body), []);
});

test('同一任意名称可直接用于不同布局和列表，不被内部标题或布局变体替换', () => {
  const name = 'reading-room';
  for (const component of [Layout.Sidebar, Layout.BayBar, Layout.Main, Layout.Body, List.Panel]) {
    assert.deepEqual(surfaces(component, { 'data-surface': name }), [name]);
  }
  assert.deepEqual(surfaces(List.Panel, { 'data-surface': name, variant: 'inset' }), [name]);
  assert.deepEqual(surfaces(Layout.Main, { 'data-surface': name }, createElement(Layout.Header, { title: 'Notes' })), [name]);
});
