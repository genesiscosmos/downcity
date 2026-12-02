/** Navbar新增图标的公开契约：静态、单笔与单色面、独立导入、同源及tree-shaking。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { build } from 'esbuild';
import { evaluate_icon, get_static_svg, default_motion } from '@downcity/icons';
import { resolve_icon, icon_definitions } from '@downcity/icons/registry';
const names = { message:'MessageIcon', workspace:'WorkspaceIcon', inbox:'InboxIcon', task:'TaskIcon', skill:'SkillIcon', messenger:'MessengerIcon', memory:'MemoryIcon', web:'WebIcon', mail:'MailIcon', settings:'SettingsIcon' };
const canonical = (svg) => [...svg.matchAll(/<path\b[^>]+>/g)].map((match) => [...match[0].matchAll(/([\w-]+)="([^"]*)"/g)].map((a) => [a[1],a[2]]).sort(([a],[b]) => a.localeCompare(b)));
test('十枚Navbar主体逐图独立导出，只有单M线与不透明色面，所有相位静止', async () => {
  for (const [id, name] of Object.entries(names)) {
    const definition = resolve_icon(id); assert.equal(definition.id, id); assert.equal(definition.motion_enabled, false);
    const { [name]: Component } = await import(`@downcity/icons/react/${id}`); assert(Component);
    const nodes = evaluate_icon(definition, 0, 'layered'); assert.equal(nodes.length, 2);
    const line = nodes.filter((node) => node.stroke === 'currentColor'); assert.equal(line.length, 1); assert.equal(line[0].stroke_width,1.25); assert.equal((line[0].d.match(/M/g) ?? []).length,1);
    const plane = nodes.filter((node) => node.fill === 'front'); assert.equal(plane.length,1); assert.equal(plane[0].no_stroke,true);
    assert(nodes.every((node) => !node.surface && !node.shadow && node.opacity === undefined));
    for (const amplitude of [0,1,1.5]) for (const time of [0,.2,.5,.8,1]) assert.deepEqual(evaluate_icon(definition,time,'layered',{...default_motion,amplitude}),nodes);
    const svg = get_static_svg(definition,{variant:'layered'}); assert.doesNotMatch(svg,/<defs|url\(#|filter=/);
    assert.deepEqual(canonical(renderToStaticMarkup(createElement(Component,{variant:'layered',motion:'auto',play_key:2}))),canonical(svg));
  }
});
test('更多/新增不强加色面，资源清单保持完整且Settings具名导入可裁掉其他图', async () => {
  for (const id of ['more','plus']) { const d=resolve_icon(id); assert.equal(d.id,id); assert.equal(d.motion_enabled,false); assert.equal(evaluate_icon(d,0,'layered').length,1); }
  assert.equal(icon_definitions.length,23);
  const result=await build({stdin:{contents:"export{SettingsIcon}from'@downcity/icons/react';",resolveDir:process.cwd()},bundle:true,write:false,minify:true,format:'esm',external:['react','react/jsx-runtime'],logLevel:'silent'});
  assert.doesNotMatch(result.outputFiles[0].text,/通讯|胶囊|收件箱|icon_definitions|resolve_icon/);
});
