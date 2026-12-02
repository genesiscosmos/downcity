/** 真实水合、多实例引用、重复点击/键盘/hidden/reduced/卸载；不把通过当审美判断。 */
import { chromium } from '../../../../node_modules/.pnpm/playwright-core@1.64.0/node_modules/playwright-core/index.mjs';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { createElement, StrictMode } from 'react';
import { renderToString } from 'react-dom/server';
import { FolderIcon, MailIcon, InboxIcon } from '../dist/react/index.js';
const output=new URL('../../../../reports/icons-evidence/',import.meta.url);
const fixture=createElement(StrictMode,null,createElement('div',null,createElement('button',{id:'hydrate-toggle'},'toggle'),[FolderIcon,MailIcon,InboxIcon,FolderIcon,MailIcon,InboxIcon].map((Component,index)=>createElement(Component,{key:index,variant:'layered',motion:'off',active:false}))));
const bundle=await build({entryPoints:[new URL('../preview/hydration_check.tsx',import.meta.url).pathname],bundle:true,format:'iife',jsx:'automatic',write:false,define:{'process.env.NODE_ENV':'"development"'}});
await writeFile(new URL('kubai-study-hydration.html',output),`<!doctype html><div id="hydrate-root">${renderToString(fixture)}</div><script>${bundle.outputFiles[0].text.replace(/<\/script/gi,'<\\/script')}</script>`);
const browser=await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true});
const report={checks:[],errors:[]};
try{
 const context=await browser.newContext();await context.addInitScript(()=>{let next=1,now=0;const callbacks=new Map();window.requestAnimationFrame=(fn)=>{const id=next++;callbacks.set(id,fn);return id};window.cancelAnimationFrame=(id)=>callbacks.delete(id);window.study_clock={pending:()=>callbacks.size,tick:(delta)=>{now+=delta;const items=[...callbacks];callbacks.clear();items.forEach(([,fn])=>fn(now));}};});
 const page=await context.newPage();page.on('pageerror',(error)=>report.errors.push(error.message));page.on('console',(message)=>{if(message.type()==='error')report.errors.push(message.text())});
 await page.goto(new URL('kubai-study-hydration.html',output).href);await page.waitForTimeout(100);
 const ids=()=>page.locator('[id]').evaluateAll((nodes)=>nodes.map((node)=>node.id));const before=await ids();assert.equal(before.length,new Set(before).size);
 const paths_before=await page.locator('svg path').evaluateAll((paths)=>paths.map((path)=>path.getAttribute('d')));
 await page.locator('#hydrate-toggle').click();await page.waitForTimeout(50);assert.deepEqual(await ids(),before);assert.notDeepEqual(await page.locator('svg path').evaluateAll((paths)=>paths.map((path)=>path.getAttribute('d'))),paths_before);
 assert.deepEqual(report.errors,[]);report.checks.push('SSR six instances hydrated without mismatch;ids unique and stable across state change');
 await page.goto(new URL('../.preview/index.html',import.meta.url).href);await page.waitForTimeout(100);
 const pending=()=>page.evaluate(()=>window.study_clock.pending());const flush=async(delta=0)=>{await page.waitForTimeout(10);await page.evaluate((delta)=>window.study_clock.tick(delta),delta);await page.waitForTimeout(10)};
 for(const id of ['folder','mail','inbox']){
  const sample=page.locator(`[data-study="${id}"]`),button=sample.locator('button');const rest=await sample.locator('svg').innerHTML();
  await button.evaluate((node)=>node.click());await flush();await flush(120);assert.notEqual(await sample.locator('svg').innerHTML(),rest);
  await button.evaluate((node)=>node.click());assert.equal(Number(await sample.getAttribute('data-time')),0);await flush();await flush(730);assert.equal(await pending(),0);assert.equal(Number(await sample.getAttribute('data-time')),1);assert.equal(await sample.locator('svg').innerHTML(),rest);
 }
 const button=page.locator('[data-study="mail"] button');await button.focus();await page.keyboard.press('Enter');await flush();await flush(730);assert.equal(await pending(),0);await page.keyboard.press('Space');await flush();await flush(730);assert.equal(await pending(),0);
 await button.evaluate((node)=>node.click());await flush();await flush(100);assert.equal(await pending(),1);
 await page.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'))});await page.waitForTimeout(50);assert.equal(await pending(),0);
 await page.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:false});document.dispatchEvent(new Event('visibilitychange'))});
 await page.emulateMedia({reducedMotion:'reduce'});await page.waitForTimeout(50);await button.evaluate((node)=>node.click());assert.equal(await pending(),0);const reduced=await button.locator('svg').innerHTML();await button.evaluate((node)=>node.click());assert.notEqual(await button.locator('svg').innerHTML(),reduced);assert.equal(await pending(),0);
 await page.emulateMedia({reducedMotion:'no-preference'});await page.waitForTimeout(50);await button.evaluate((node)=>node.click());await flush();assert.equal(await pending(),1);await page.goto('about:blank');assert.equal(await page.evaluate(()=>window.study_clock.pending()),0);
 report.checks.push('three click cycles return to rest; mid-replay resets; Enter/Space; hidden/reduced;navigation cleanup');assert.deepEqual(report.errors,[]);
 await writeFile(new URL('kubai-study-runtime-results.json',output),JSON.stringify(report,null,2));console.log(JSON.stringify(report));
}finally{await browser.close();}
