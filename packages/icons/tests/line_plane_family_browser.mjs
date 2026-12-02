/** 五枚线面静态家族浏览器验收：原生尺寸、单笔连续性、同源源码、无RAF与真正水合。 */
import assert from 'node:assert/strict';
import { writeFile, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createElement as h } from 'react';
import { renderToString } from 'react-dom/server';
import { build } from 'esbuild';
import { FolderIcon, SearchIcon, MessageIcon, FileIcon, InboxIcon } from '@downcity/icons/react';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright-core');
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
const output = new URL('../../../../reports/icons-evidence/', import.meta.url);
const report = { errors: [], checks: [], images: [] };
const capture = async (page, name) => { const filename = `line-plane-family-${name}.png`; await page.screenshot({ path: fileURLToPath(new URL(filename, output)), fullPage: true }); report.images.push(filename); };
try {
  for (const dpr of [1, 2]) {
    const context = await browser.newContext({ viewport: { width: 1080, height: 1100 }, deviceScaleFactor: dpr });
    await context.addInitScript(() => { window.pilot_raf = 0; const request = requestAnimationFrame.bind(window); window.requestAnimationFrame = (callback) => { window.pilot_raf++; return request(callback); }; });
    const page = await context.newPage();
    page.on('pageerror', (e) => report.errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') report.errors.push(m.text()); });
    page.on('requestfailed', (r) => report.errors.push(r.url()));
    await page.goto(new URL('../.preview/index.html', import.meta.url).href); await page.waitForSelector('[data-family="inbox"]');
    assert.equal(await page.locator('[data-family]').count(), 5);
    const nodes = await page.locator('[data-family] svg').evaluateAll((svgs) => svgs.map((svg) => [...svg.querySelectorAll('path')].map((p) => ({ d: p.getAttribute('d'), stroke: getComputedStyle(p).stroke, width: getComputedStyle(p).strokeWidth, box: (() => { const b = p.getBBox(); const s = getComputedStyle(p).stroke === 'none' ? 0 : parseFloat(getComputedStyle(p).strokeWidth) / 2; return [b.x - s, b.y - s, b.x + b.width + s, b.y + b.height + s]; })() }))));
    for (const paths of nodes) {
      assert.equal(paths.length, 2);
      const line = paths.filter((p) => p.stroke !== 'none'); assert.equal(line.length, 1); assert.equal(line[0].width, '1.25px');
      assert.equal((line[0].d.match(/M/g) ?? []).length, 1);
      for (const p of paths) assert(p.box[0] >= 2 && p.box[1] >= 2 && p.box[2] <= 22 && p.box[3] <= 22);
    }
    assert.equal(await page.locator('[data-family] defs').count(), 0);
    const geometry = await page.locator('[data-family] path').evaluateAll((paths) => paths.map((p) => p.getAttribute('d')));
    await page.getByRole('button', { name: '查看搜索', exact: true }).focus(); await page.keyboard.press('Space');
    assert.match(await page.getByRole('status').textContent(), /搜索/);
    await page.waitForTimeout(300); assert.equal(await page.evaluate(() => pilot_raf), 0);
    assert.deepEqual(await page.locator('[data-family] path').evaluateAll((paths) => paths.map((p) => p.getAttribute('d'))), geometry);
    await capture(page, `light-dpr${dpr}`);
    await page.getByRole('checkbox', { name: '深色', exact: true }).check(); await capture(page, `dark-dpr${dpr}`);
    await page.setViewportSize({ width: 375, height: 1100 }); assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); await capture(page, `375-dpr${dpr}`);
    await page.getByRole('checkbox', { name: '深色', exact: true }).uncheck();
    await page.locator('.folder-source summary').click();
    assert.equal(await page.locator('.folder-source pre').last().textContent(), await readFile(new URL('../src/definitions/search.ts', import.meta.url), 'utf8'));
    await page.emulateMedia({ reducedMotion: 'reduce' }); await page.waitForTimeout(100); assert.equal(await page.evaluate(() => pilot_raf), 0);
    report.checks.push({ dpr, label: '五图各单M线与单色面/1.25线重/24画框、Space选择、无RAF、同源源码、深浅375' });
    await context.close();
  }
  const context = await browser.newContext(); const page = await context.newPage();
  const components = [FolderIcon, SearchIcon, MessageIcon, FileIcon, InboxIcon];
  const tree = h('section', null, ...components.map((Component, key) => h(Component, { key, variant: 'layered', motion: 'auto' })));
  const markup = renderToString(tree, { identifierPrefix: 'family' });
  const bundle = await build({ stdin: { resolveDir: process.cwd(), contents: `import{createElement as h}from'react';import{hydrateRoot}from'react-dom/client';import{FolderIcon,SearchIcon,MessageIcon,FileIcon,InboxIcon}from'@downcity/icons/react';hydrateRoot(document.getElementById('root'),h('section',null,...[FolderIcon,SearchIcon,MessageIcon,FileIcon,InboxIcon].map((Component,key)=>h(Component,{key,variant:'layered',motion:'auto'}))),{identifierPrefix:'family',onRecoverableError:e=>console.error(e.message)});` }, bundle: true, format: 'iife', write: false, define: { 'process.env.NODE_ENV': '"development"' }, logLevel: 'silent' });
  page.on('pageerror', (e) => report.errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') report.errors.push(m.text()); });
  await page.setContent(`<div id="root">${markup}</div>`); await page.addScriptTag({ content: bundle.outputFiles[0].text }); await page.waitForTimeout(100); assert.equal(await page.locator('svg').count(), 5);
  assert.deepEqual(report.errors, []); report.checks.push('五枚公开组件SSR真正hydrate，无恢复警告');
  await writeFile(new URL('line-plane-family-results.json', output), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report, null, 2));
  await context.close();
} finally { await browser.close(); }
