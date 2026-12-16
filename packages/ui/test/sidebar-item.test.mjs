/** 通过 SDK 公开组件验证三档密度的最小行高与默认行首。 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SidebarItem } from '../dist/index.js';

test('SidebarItem 只有 rich 随描述切换高度，compact 和 default 保持各自的行高', () => {
  for (const [variant, shape, single, double] of [
    ['compact', 'icon', 32, 32],
    ['default', 'icon', 40, 40],
    ['rich', 'avatar', 44, 48],
  ]) {
    for (const description of [undefined, '', 'Summary']) {
      const markup = renderToStaticMarkup(createElement(SidebarItem, { variant, title: 'Example', leading: 'A', description }));
      const height = description ? double : single;
      assert.ok(markup.includes(`min-h-(--ui-control-height-${height})`), `${variant} 应使用 ${height}px 最小高度`);
      assert.ok(markup.includes(`data-sidebar-leading="${shape}"`), `${variant} 应默认使用 ${shape}`);
      assert.equal(markup.includes('ui-sidebar-item-compact'), variant === 'compact');
    }
  }
});
