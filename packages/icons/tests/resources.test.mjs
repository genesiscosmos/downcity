/** 有限材质资源：安全白名单、多实例唯一、静态/SSR同源、确定性构建前缀。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { get_static_svg, evaluate_icon, react_prefix, surface_defs } from '@downcity/icons';
import { FolderIcon, SessionIcon, InboxIcon, WorkspaceIcon } from '@downcity/icons/react';
import { resolve_icon } from '@downcity/icons/registry';
const ids=(text)=>[...text.matchAll(/\bid="([^"]+)"/g)].map((match)=>match[1]);
const refs=(text)=>[...text.matchAll(/url\(#([^)]*)\)/g)].map((match)=>match[1]);
test('SSR同一树六实例及静态自动前缀不碰撞，引用只指向自身defs',()=>{
 const text=renderToString(createElement('div',null,...[FolderIcon,SessionIcon,InboxIcon,FolderIcon,SessionIcon,InboxIcon].map((Component,index)=>createElement(Component,{key:index,variant:'layered'}))));
 // Folder/Inbox的线面双色不生成defs；两个Session实例各有4个资源。
 assert.equal(ids(text).length,8);assert.equal(new Set(ids(text)).size,8);
 const folder_svg=renderToString(createElement(FolderIcon,{variant:'layered'}));assert.doesNotMatch(folder_svg,/<defs|filter=|url\(#/);
 for(const svg of text.matchAll(/<svg\b[^>]*>[\s\S]*?<\/svg>/g)) for(const ref of refs(svg[0])) assert(ids(svg[0]).includes(ref));
 const definition=resolve_icon('session');const first=get_static_svg(definition,{variant:'layered'}),second=get_static_svg(definition,{variant:'layered'});
 assert(!ids(first).some((id)=>ids(second).includes(id)));
 assert.equal(get_static_svg(definition,{variant:'layered',id_prefix:'explicit'}),get_static_svg(definition,{variant:'layered',id_prefix:'explicit'}));
 assert.notEqual(react_prefix(':a:'),react_prefix('a'));assert.match(surface_defs('safe'),/linearGradient/);
});
test('静态工作空间SSR无冗余资源，几何与静态帧逐path同源',()=>{
 const definition=resolve_icon('workspace');
 for(const active of [false,true]){
  const time=active ? 1 : 0;
  const text=renderToString(createElement('div',null,...[1,2,3].map((key)=>createElement(WorkspaceIcon,{key,variant:'layered',motion:'off',active}))));
  assert.equal(new Set(ids(text)).size,0);
  assert.doesNotMatch(text, /<defs|filter=/);
  for(const svg of text.matchAll(/<svg\b[^>]*>[\s\S]*?<\/svg>/g)){
   assert(refs(svg[0]).every((ref)=>ids(svg[0]).includes(ref)));
   const actual=[...svg[0].matchAll(/<path[^>]*\bd="([^"]+)"/g)].map((m)=>m[1]);
   const expected=evaluate_icon(definition,time,'layered').map((node)=>node.d);
   assert.deepEqual(actual,expected);
  }
 }
 const a=get_static_svg(definition,{variant:'layered'}),b=get_static_svg(definition,{variant:'layered'});
 assert(!ids(a).some((id)=>ids(b).includes(id)));
});
test('材质/阴影/视窗/ID白名单保持安全，拒绝注入和未知资源',()=>{
 const definition=resolve_icon('session');
 for(const prefix of ['','x" onload="x','url(https://evil)','<svg>','x:y','1start']) assert.throws(()=>get_static_svg(definition,{variant:'layered',id_prefix:prefix}));
 for(const node of [{surface:'url(x)'},{surface:'not-a-surface'},{shadow:'url(x)'}]) assert.throws(()=>evaluate_icon({...definition,draw:()=>[{key:'bad',tag:'path',d:'M0 0',...node}]}));
 assert.throws(()=>evaluate_icon({...definition,view_box:[0,0,-1,24]}));
 assert.throws(()=>evaluate_icon({...definition,materials:false},0,'layered'));
 for(const time of [0,.25,.5,.75,1]){
  const svg=get_static_svg(definition,{variant:'layered',progress:time,id_prefix:'frame'});
  assert.equal(ids(svg).length,4);assert(refs(svg).every((ref)=>ids(svg).includes(ref)));
  assert.doesNotMatch(svg,/href=|<script|<image|onload=|mask=/);
 }
});
