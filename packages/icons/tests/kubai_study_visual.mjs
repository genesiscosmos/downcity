/** 三图视觉/自然播放验证；原站参考不进入包或HTML。普通file://，finally关闭Chrome。 */
import { chromium } from '../../../../node_modules/.pnpm/playwright-core@1.64.0/node_modules/playwright-core/index.mjs';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { get_static_svg } from '../dist/index.js';
import { folder_definition } from '../dist/definitions/folder.js';
import { mail_definition } from '../dist/definitions/mail.js';
import { inbox_definition } from '../dist/definitions/inbox.js';
const definitions=[folder_definition,mail_definition,inbox_definition];
const output=new URL('../../../../reports/icons-evidence/',import.meta.url); await mkdir(output,{recursive:true});
const browser=await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true});
const report={errors:[],checks:[],playback:[]};
try{
 const page=await browser.newPage({viewport:{width:1000,height:1000},deviceScaleFactor:2});
 page.on('pageerror',(error)=>report.errors.push(error.message)); page.on('requestfailed',(request)=>report.errors.push(request.url()));
 await page.goto(new URL('../.preview/index.html',import.meta.url).href); await page.waitForSelector('.study-grid svg');
 assert.equal(await page.locator('.study-grid button').count(),3);
 for(const dark of [false,true]){await page.getByRole('checkbox',{name:'深色',exact:true}).setChecked(dark);await page.waitForTimeout(200);await page.screenshot({path:new URL(`kubai-study-${dark?'dark':'light'}-page.png`,output).pathname,fullPage:true});}
 await page.getByRole('checkbox',{name:'深色',exact:true}).uncheck();
 const frames=[];
 for(const definition of definitions){
  const sample=page.locator(`[data-study="${definition.id}"]`);await page.mouse.move(0,0);await page.waitForTimeout(400);
  await sample.locator('button').evaluate((button)=>button.click()); const start=Date.now();const images=[];
  for(const delay of [0,70,140,240,360,460,600,780]){await page.waitForTimeout(Math.max(0,delay-(Date.now()-start)));images.push({time:Date.now()-start,png:(await sample.locator('button').screenshot()).toString('base64')});}
  frames.push({id:definition.id,images});report.playback.push({id:definition.id,times:images.map((image)=>image.time)});
 }
 const sheet=await browser.newPage({viewport:{width:1100,height:850},deviceScaleFactor:2});
 await sheet.setContent(`<style>body{font:12px system-ui}.row{display:flex;gap:14px;align-items:center;margin:24px 0}.row>span{width:65px}.cell{display:grid;gap:6px}img{width:72px;height:72px}small{font-size:9px}</style>${frames.map((row)=>`<div class="row"><span>${row.id}</span>${row.images.map((image)=>`<div class="cell"><img src="data:image/png;base64,${image.png}"><small>${image.time}ms</small></div>`).join('')}</div>`).join('')}`);
 await sheet.locator('body').screenshot({path:new URL('kubai-study-live-strip.png',output).pathname});
 for(const dark of [false,true]) for(const size of [32,24,16]){
  await sheet.setContent(`<style>body{font:12px system-ui;background:${dark?'#191919':'white'};color:#5393ff;padding:24px}.row{display:flex;gap:24px;align-items:center;margin:32px 0}.row>span{width:65px;color:${dark?'#ccc':'#555'}}small{display:block;font-size:10px;color:#888}</style><h3>${size}px · 0/25/50/75/100%</h3>${definitions.map((definition)=>`<div class="row"><span>${definition.id}</span>${[0,.25,.5,.75,1].map((time)=>`<div>${get_static_svg(definition,{variant:'layered',size,progress:time})}<small>${time*100}%</small></div>`).join('')}</div>`).join('')}`);
  await sheet.locator('body').screenshot({path:new URL(`kubai-study-${dark?'dark':'light'}-${size}px.png`,output).pathname});
 }
 await page.setViewportSize({width:375,height:950}); assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)); await page.screenshot({path:new URL('kubai-study-375.png',output).pathname,fullPage:true});
 await page.locator('.study-inspector>summary').click();assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 await page.emulateMedia({reducedMotion:'reduce'});await page.waitForTimeout(100);const button=page.locator('[data-study="mail"] button');await button.evaluate((node)=>node.click());assert.equal(await page.locator('[data-study="mail"]').getAttribute('data-playing'),'false');
 // 检查整个动态行程含线重留在新视窗内；不退回旧[2,22]限制。
 for(const definition of definitions){
  const samples=[];for(let index=0;index<=40;index++)for(const amplitude of [1,1.5])samples.push(get_static_svg(definition,{variant:'layered',progress:index/40,motion_spec:{...definition.motion,amplitude}}));
  await sheet.setContent(samples.join(''));
  const boxes=await sheet.locator('svg').evaluateAll((svgs)=>svgs.map((svg)=>{const view=svg.viewBox.baseVal;return [...svg.querySelectorAll('path')].map((path)=>{const box=path.getBBox();const half=getComputedStyle(path).stroke==='none'?0:parseFloat(getComputedStyle(path).strokeWidth)/2;return {ok:box.x-half>=view.x&&box.y-half>=view.y&&box.x+box.width+half<=view.x+view.width&&box.y+box.height+half<=view.y+view.height,box:{x:box.x,y:box.y,width:box.width,height:box.height,half}}})}));
  assert(boxes.flat().every((box)=>box.ok),JSON.stringify({id:definition.id,bad:boxes.flat().filter((box)=>!box.ok)}));
 }
 report.checks.push('246 material frames (41 times x2 amplitudes x3): path+stroke in padded viewBox;filter padding separately explicit');
 const refs=await page.locator('svg').evaluateAll((svgs)=>svgs.flatMap((svg)=>[...svg.querySelectorAll('path')].flatMap((path)=>[path.getAttribute('fill'),path.getAttribute('filter')].filter((value)=>value?.startsWith('url(')).map((value)=>!!document.getElementById(value.slice(5,-1))))));assert(refs.every(Boolean));
 report.checks.push('3 buttons; light/dark; 32/24/16 five frames; natural RAF playback;375 default/inspector;reduced-motion;all resource references resolve');assert.deepEqual(report.errors,[]);await writeFile(new URL('kubai-study-visual-results.json',output),JSON.stringify(report,null,2));console.log(JSON.stringify(report));
}finally{await browser.close();}
