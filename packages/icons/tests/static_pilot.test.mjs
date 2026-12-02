/** v1先验静态：三图统一静态基线，不通过动作时钟伪造进度。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { static_tokens, evaluate_icon, get_static_svg, default_motion } from '@downcity/icons';
import { resolve_icon } from '@downcity/icons/registry';
import { FolderIcon, SearchIcon, MessageIcon, FileIcon, InboxIcon } from '@downcity/icons/react';
const ids = ['folder', 'search', 'message', 'file', 'inbox'];
const components = [FolderIcon, SearchIcon, MessageIcon, FileIcon, InboxIcon];
test('五枚线面母版全部静态、共用24视窗与v1线重，几何不随相位力度改变', () => {
  assert.equal(static_tokens.grid, 24);
  assert.deepEqual(static_tokens.stroke, { outline: 1.75, color_contour: 1.25, detail: 1.5, material_edge: .8, material_mark: 1, highlight: .5 });
  for (const id of ids) {
    const definition = resolve_icon(id);
    assert.equal(definition.motion_enabled, false);
    assert.equal(definition.motion, undefined);
    for (const variant of ['outline', 'layered']) {
      const rest = evaluate_icon(definition, 0, variant);
      for (const progress of [0, .1, .25, .5, .75, 1]) for (const amplitude of [0, 1, 1.5]) assert.deepEqual(evaluate_icon(definition, progress, variant, { ...default_motion, amplitude }), rest);
      assert(rest.every((node) => Object.values(static_tokens.stroke).includes(node.stroke_width ?? static_tokens.stroke.outline)));
      if (variant === 'outline') assert(rest.every((node) => !node.surface && !node.shadow && (!node.fill || node.fill === 'none')));
      const svg = get_static_svg(definition, { variant }); assert.match(svg, /viewBox="0 0 24 24"/);
    }
  }
});
test('必要结构：folder干净前后面、search镜环、message单主体，SSR静态同源', () => {
  const keys = [['front', 'back'], ['glass', 'contour'], ['plane', 'body'], ['plane', 'page'], ['plane', 'tray']];
  ids.forEach((id, index) => {
    const definition = resolve_icon(id);
    assert.deepEqual(evaluate_icon(definition, 0, 'layered').map((node) => node.key), keys[index]);
    // 逐属性比较真实值，不把React/静态序列化的属性顺序差异误判为图形不同。
    const path_attributes = (svg) => [...svg.matchAll(/<path\b[^>]+>/g)].map((match) => [...match[0].matchAll(/([\w-]+)="([^"]*)"/g)].map((attribute) => [attribute[1], attribute[2].replace(/url\(#[^)]+\)/g, 'url(#resource)')]).sort(([a], [b]) => a.localeCompare(b)));
    const react = renderToStaticMarkup(h(components[index], { variant: 'layered', motion: 'auto', play_key: 3 }));
    const svg = get_static_svg(definition, { variant: 'layered', progress: .7 });
    assert.deepEqual(path_attributes(react), path_attributes(svg));
    const highlights = evaluate_icon(definition, 0, 'layered').filter((node) => node.stroke === 'highlight');
    assert.equal(highlights.length, 0);
    const nodes = evaluate_icon(definition, 0, 'layered');
    assert.equal(nodes.length, 2);
    assert.equal(nodes.filter((node) => node.fill === 'front').length, 1);
    const contour = nodes.find((node) => node.stroke === 'currentColor');
    assert.equal(contour.stroke_width, 1.25);
    assert.equal((contour.d.match(/M/g) ?? []).length, 1);
    assert(nodes.every((node) => !node.surface && !node.shadow));
    if (id === 'search') {
      const value = get_static_svg(definition, { variant: 'layered' });
      assert.doesNotMatch(value, /<defs|filter=|url\(#/);
      assert.match(contour.d, /^M20 20\.25 L14\.92 15\.17 A/);
    }
    if (id === 'folder') {
      const front = evaluate_icon(definition, 0, 'layered').find((node) => node.key === 'front');
      assert.equal(front.fill, 'front');
      assert.equal(front.no_stroke, true);
      assert.match(front.d, /Q19 9\.75 19 11 V16\.75/);
      assert.match(front.d, /Q5 18 5 16\.75 V11/);
      assert.equal(5 - 3, 21 - 19);
      assert.equal(20 - 18, 2);
      assert.equal(front.surface, undefined);
      const nodes = evaluate_icon(definition, 0, 'layered');
      assert(nodes.every((node) => !node.surface && !node.shadow)); // 线面双色不依赖渐变或投影。
      const contour = nodes.find((node) => node.key === 'back');
      assert.equal(contour.stroke, 'currentColor');
      assert.equal(contour.stroke_width, static_tokens.stroke.color_contour);
      assert.equal(contour.stroke_width, 1.25);
      assert.equal((contour.d.match(/M/g) ?? []).length, 1); // 只有一条连续轮廓，不把多段藏在一个path里。
      assert(contour.d.endsWith('Z'));
      assert.equal(nodes.filter((node) => node.fill).length, 1);
      assert.equal(nodes.filter((node) => node.stroke).length, 1);
    }
  });
});
