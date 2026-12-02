/** Navbar静态交付：12图、真实共享菜单/宽度预算、14px导航、深浅/375/水合；无业务动作。 */
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createElement as h } from 'react';
import { renderToString } from 'react-dom/server';
import { build } from 'esbuild';
import * as icons from '@downcity/icons/react';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright-core');
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
const output = new URL('../../../../reports/icons-evidence/', import.meta.url);
const report = { checks: [], errors: [], contrast: [], images: [] };
const capture = async (page, name) => { const filename = `navbar-${name}.png`; await page.screenshot({ path: fileURLToPath(new URL(filename, output)) }); report.images.push(filename); };
const names = ['MessageIcon','WorkspaceIcon','InboxIcon','TaskIcon','SkillIcon','MessengerIcon','MemoryIcon','WebIcon','MailIcon','SettingsIcon','MoreIcon','PlusIcon'];
const measure_contrast = async (page) => page.locator('[data-navbar-icon="workspace"]').evaluate((container) => {
  const rgb = (value) => { const canvas=document.createElement('canvas');canvas.width=canvas.height=1;const c=canvas.getContext('2d');c.fillStyle=value;c.fillRect(0,0,1,1);return [...c.getImageData(0,0,1,1).data].slice(0,3); };
  const luminance=(value)=>rgb(value).map((v)=>{const c=v/255;return c<=.04045?c/12.92:((c+.055)/1.055)**2.4;}).reduce((a,v,i)=>a+v*[.2126,.7152,.0722][i],0);
  const ratio=(a,b)=>{const x=luminance(a),y=luminance(b);return +((Math.max(x,y)+.05)/(Math.min(x,y)+.05)).toFixed(2);};
  const line=getComputedStyle(container.querySelector('path[stroke="currentColor"]')).stroke;
  const plane=getComputedStyle(container.querySelector('path[fill]')).fill;
  const probe=document.createElement('span');probe.style.color='var(--background)';container.append(probe);const background=getComputedStyle(probe).color;probe.remove();
  return {line,plane,background,line_ratio:ratio(line,background),plane_ratio:ratio(plane,background)};
});
try {
  for (const dpr of [1,2]) {
    const context=await browser.newContext({viewport:{width:1120,height:1050},deviceScaleFactor:dpr});
    await context.addInitScript(()=>{window.icon_raf=0;const request=requestAnimationFrame.bind(window);window.requestAnimationFrame=(callback)=>{window.icon_raf++;return request(callback);};});
    const page=await context.newPage();page.on('pageerror',(e)=>report.errors.push(e.message));page.on('console',(m)=>{if(m.type()==='error')report.errors.push(m.text());});page.on('requestfailed',(r)=>report.errors.push(r.url()));
    await page.goto(new URL('../.preview/index.html',import.meta.url).href);await page.waitForSelector('[data-navbar-icon="settings"]');await page.waitForTimeout(250);
    assert.equal(await page.locator('[data-navbar-icon]').count(),12);
    assert.equal(await page.locator('h1').count(),1);
    for (const id of ['message','workspace','inbox','task','skill','messenger','memory','web','mail','settings']) {
      const group=page.locator(`[data-navbar-icon="${id}"]`);assert.equal(await group.locator('path').count(),2);
      const line=group.locator('path[stroke="currentColor"]');assert.equal((await line.getAttribute('d')).match(/M/g).length,1);assert.equal(await line.getAttribute('stroke-width'),'1.25');
      assert.equal(await group.locator('path[fill]').count(),1);assert.equal(await group.locator('defs').count(),0);
      const bounds=await group.locator('path').evaluateAll((nodes)=>nodes.map((node)=>{const b=node.getBBox(),style=getComputedStyle(node),s=style.stroke==='none'?0:parseFloat(style.strokeWidth)/2;return[b.x-s,b.y-s,b.x+b.width+s,b.y+b.height+s];}));
      assert(bounds.every(([x,y,r,b])=>x>=2&&y>=2&&r<=22&&b<=22),id);
    }
    const nav_icons=await page.locator('nav [data-nav-mode] svg').evaluateAll((nodes)=>nodes.map((node)=>node.getBoundingClientRect().width));assert(nav_icons.length>0&&nav_icons.every((width)=>width===14));
    await page.getByRole('button',{name:'查看技能',exact:true}).focus();await page.keyboard.press('Space');assert.match(await page.getByRole('status').textContent(),/技能/);
    const paths=()=>page.locator('[data-navbar-icon] path').evaluateAll((nodes)=>nodes.map((node)=>node.getAttribute('d')));
    const baseline=await paths();await page.waitForTimeout(100);assert.deepEqual(await paths(),baseline);
    const raf=await page.evaluate(()=>icon_raf);await page.waitForTimeout(200);assert.equal(await page.evaluate(()=>icon_raf),raf); // 宽度预算可安排有界RAF，静态图不持续循环。
    for(const dark of [false,true]){
      const checkbox=page.getByRole('checkbox',{name:'深色',exact:true});if(dark)await checkbox.check();else await checkbox.uncheck();await page.waitForTimeout(80);
      const contrast=await measure_contrast(page);assert(contrast.line_ratio>=3);assert(contrast.plane_ratio>=3);report.contrast.push({dpr,dark,...contrast});
      await capture(page,`${dark?'dark':'light'}-dpr${dpr}`);
      await page.locator('.line-plane-sizes').scrollIntoViewIfNeeded();await capture(page,`sizes-${dark?'dark':'light'}-dpr${dpr}`);await page.evaluate(()=>scrollTo(0,0));
    }
    await page.setViewportSize({width:375,height:1000});await page.waitForTimeout(200);
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await capture(page,`375-top-dpr${dpr}`);
    const more=page.getByRole('button',{name:'更多导航',exact:true});await more.click();await page.getByRole('menu').waitFor({state:'visible'});
    const menu=page.getByRole('menuitem',{name:'邮件',exact:true});await menu.focus();await page.keyboard.press('Enter');assert.match(await page.getByRole('status').textContent(),/邮件/);
    await page.getByRole('button',{name:'更多导航',exact:true}).click();await page.getByRole('menu').waitFor({state:'visible'});await capture(page,`375-more-dpr${dpr}`);await page.keyboard.press('Escape');
    await page.locator('.line-plane-sizes').scrollIntoViewIfNeeded();await capture(page,`375-sizes-dpr${dpr}`);
    await page.getByRole('button',{name:'查看设置',exact:true}).click();await page.locator('.folder-source summary').click();
    assert.equal(await page.locator('.folder-source pre').last().textContent(),await readFile(new URL('../src/definitions/settings.ts',import.meta.url),'utf8'));
    await page.emulateMedia({reducedMotion:'reduce'});const after=await paths();assert.deepEqual(after,baseline);
    report.checks.push({dpr,label:'12图、10主体单M+单面、14px导航、Space/Enter、窄屏更多菜单、Escape、同源源码、深浅、reduce静态'});
    await context.close();
  }
  const context=await browser.newContext();const page=await context.newPage();
  const tree=h('div',null,...names.map((name,key)=>h(icons[name],{key,variant:'layered',motion:'auto'})));
  const markup=renderToString(tree,{identifierPrefix:'navbar'});
  const bundle=await build({stdin:{resolveDir:process.cwd(),contents:`import{createElement as h}from'react';import{hydrateRoot}from'react-dom/client';import*as icons from'@downcity/icons/react';const names=${JSON.stringify(names)};hydrateRoot(document.getElementById('root'),h('div',null,...names.map((name,key)=>h(icons[name],{key,variant:'layered',motion:'auto'}))),{identifierPrefix:'navbar',onRecoverableError:e=>console.error(e.message)});`},bundle:true,format:'iife',write:false,define:{'process.env.NODE_ENV':'"development"'},logLevel:'silent'});
  page.on('pageerror',(e)=>report.errors.push(e.message));page.on('console',(m)=>{if(m.type()==='error')report.errors.push(m.text());});
  await page.setContent(`<div id="root">${markup}</div>`);await page.addScriptTag({content:bundle.outputFiles[0].text});await page.waitForTimeout(100);assert.equal(await page.locator('svg').count(),12);
  assert.deepEqual(report.errors,[]);report.checks.push('12枚公开组件真正SSR hydrate，零恢复警告');
  await context.close();await writeFile(new URL('navbar-browser-results.json',output),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
} finally {await browser.close();}
