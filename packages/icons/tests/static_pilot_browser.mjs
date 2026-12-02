/** v1静态验收：普通file://公开组件、选择/源码、无动作时钟、原生尺寸/主题与水合。 */
import assert from 'node:assert/strict';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createElement as h } from 'react';
import { renderToString } from 'react-dom/server';
import { build } from 'esbuild';
import { FolderIcon, SearchIcon, MessageIcon } from '@downcity/icons/react';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright-core');
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
const output = new URL('../../../../reports/icons-evidence/', import.meta.url);
await mkdir(output, { recursive: true });
const report = { checks: [], errors: [], visual: [], contrast: [] };
const url = new URL('../.preview/index.html', import.meta.url).href;
const capture = async (page, name) => { const filename = `v1-static-${name}.png`; await page.screenshot({ path: fileURLToPath(new URL(filename, output)), fullPage: true }); report.visual.push(filename); };
try {
  for (const dpr of [1, 2]) {
    const context = await browser.newContext({ viewport: { width: 1080, height: 1100 }, deviceScaleFactor: dpr, reducedMotion: 'no-preference' });
    await context.addInitScript(() => {
      const callbacks = new Set(); const request = requestAnimationFrame.bind(window), cancel = cancelAnimationFrame.bind(window);
      window.requestAnimationFrame = (fn) => { const id = request((time) => { callbacks.delete(id); fn(time); }); callbacks.add(id); return id; };
      window.cancelAnimationFrame = (id) => { callbacks.delete(id); cancel(id); };
      window.pilot_pending = () => callbacks.size;
    });
    const page = await context.newPage();
    page.on('pageerror', (error) => report.errors.push(error.message));
    page.on('requestfailed', (request) => report.errors.push(request.url()));
    page.on('console', (message) => { if (message.type() === 'error') report.errors.push(message.text()); });
    await page.goto(url); await page.waitForSelector('[data-pilot="folder"]'); await page.waitForTimeout(200);
    assert.equal(await page.locator('[data-pilot]').count(), 3);
    const before = await page.locator('[data-pilot] path').evaluateAll((paths) => paths.map((path) => path.getAttribute('d')));
    await page.getByRole('button', { name: '查看搜索材质', exact: true }).click();
    await page.getByRole('button', { name: '查看对话轮廓', exact: true }).focus(); await page.keyboard.press('Space');
    assert.match(await page.getByRole('status').textContent(), /对话.*轮廓/);
    await page.waitForTimeout(700);
    assert.deepEqual(await page.locator('[data-pilot] path').evaluateAll((paths) => paths.map((path) => path.getAttribute('d'))), before);
    assert.equal(await page.evaluate(() => pilot_pending()), 0);
    await page.getByRole('button', { name: '查看文件夹材质', exact: true }).click();
    await page.waitForTimeout(350);
    for (const dark of [false, true]) {
      const checkbox = page.getByRole('checkbox', { name: '深色', exact: true }); if (dark) await checkbox.check(); else await checkbox.uncheck();
      for (const name of ['中明蓝', '浅杏', '低饱和']) {
        await page.getByRole('button', { name, exact: true }).click(); await page.waitForTimeout(350);
        await capture(page, `${dark ? 'dark' : 'light'}-${name}-dpr${dpr}`);
        // 仅记录真实角色/背景对比，不把任何强调色都宣称达标。
        report.contrast.push(await page.locator('.pilot-pair').first().evaluate((container, label) => {
          const color = (value) => { const probe = document.createElement('span'); probe.style.color = value; container.append(probe); const resolved = getComputedStyle(probe).color; probe.remove(); const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1; const ctx = canvas.getContext('2d'); ctx.fillStyle = resolved; ctx.fillRect(0, 0, 1, 1); const numbers = [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3); return { resolved, numbers }; };
          const luminance = (rgb) => rgb.map((v) => { const c = v / 255; return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4; }).reduce((sum, value, i) => sum + value * [.2126, .7152, .0722][i], 0);
          const edge = color('var(--icon-edge, color-mix(in srgb, currentColor 84%, black))');
          const background = color('var(--background)');
          const a = luminance(edge.numbers), b = luminance(background.numbers);
          return { label, edge: edge.resolved, background: background.resolved, ratio: +((Math.max(a, b) + .05) / (Math.min(a, b) + .05)).toFixed(2) };
        }, `${dark ? 'dark' : 'light'}-${name}-dpr${dpr}`));
      }
    }
    await page.getByRole('button', { name: '中明蓝', exact: true }).click();
    await page.getByRole('checkbox', { name: '深色', exact: true }).uncheck();
    const geometry = await page.locator('.pilot-contexts button').first().evaluate((button) => ({ button: button.getBoundingClientRect().height, svg: button.querySelector('svg').getBoundingClientRect().height }));
    assert.equal(geometry.button, 24); assert.equal(geometry.svg, 14);
    const paths = await page.locator('[data-pilot] svg path').evaluateAll((nodes) => nodes.map((node) => { const b = node.getBBox(); const style = getComputedStyle(node); const s = style.stroke === 'none' ? 0 : parseFloat(style.strokeWidth) / 2; return [b.x - s, b.y - s, b.x + b.width + s, b.y + b.height + s]; }));
    assert(paths.every(([left, top, right, bottom]) => left >= 2 && top >= 2 && right <= 22 && bottom <= 22));
    const ids = await page.locator('[id]').evaluateAll((nodes) => nodes.map((node) => node.id)); assert.equal(new Set(ids).size, ids.length);
    await page.locator('.study-inspector > summary').click(); await page.getByText('同源定义源码', { exact: true }).click();
    const source = await page.locator('.study-inspector pre').last().textContent();
    assert.equal(source, await readFile(new URL('../src/definitions/folder.ts', import.meta.url), 'utf8'));
    await capture(page, `source-dpr${dpr}`);
    await page.setViewportSize({ width: 375, height: 1100 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await capture(page, `375-dpr${dpr}`);
    await page.emulateMedia({ reducedMotion: 'reduce' }); await page.waitForTimeout(100);
    assert.equal(await page.evaluate(() => pilot_pending()), 0);
    // 通过根字号200%模拟相对单位放大，不冒充真实OS缩放。
    await page.setViewportSize({ width: 1080, height: 1100 }); await page.evaluate(() => document.documentElement.style.fontSize = '32px');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await capture(page, `root-200-dpr${dpr}`);
    report.checks.push({ dpr, geometry, label: '3静态公开组件、Space选择、无RAF、同源源码、6主题配色组合、375与根字号200%模拟' });
    await context.close();
  }
  const context = await browser.newContext(); const page = await context.newPage();
  const components = [FolderIcon, SearchIcon, MessageIcon, FolderIcon, SearchIcon, MessageIcon];
  const tree = h('section', null, components.map((Component, key) => h(Component, { key, variant: 'layered', motion: 'auto' })));
  const markup = renderToString(tree, { identifierPrefix: 'pilot' });
  const bundle = await build({ stdin: { resolveDir: process.cwd(), contents: `import{createElement as h}from'react';import{hydrateRoot}from'react-dom/client';import{FolderIcon,SearchIcon,MessageIcon}from'@downcity/icons/react';hydrateRoot(document.getElementById('root'),h('section',null,[FolderIcon,SearchIcon,MessageIcon,FolderIcon,SearchIcon,MessageIcon].map((Component,key)=>h(Component,{key,variant:'layered',motion:'auto'}))),{identifierPrefix:'pilot',onRecoverableError:e=>console.error(e.message)});` }, bundle: true, format: 'iife', write: false, define: { 'process.env.NODE_ENV': '"development"' }, logLevel: 'silent' });
  page.on('console', (message) => { if (message.type() === 'error') report.errors.push(message.text()); }); page.on('pageerror', (error) => report.errors.push(error.message));
  await page.setContent(`<div id="root">${markup}</div>`); await page.addScriptTag({ content: bundle.outputFiles[0].text }); await page.waitForTimeout(100);
  const ids = await page.locator('[id]').evaluateAll((nodes) => nodes.map((node) => node.id)); assert.equal(new Set(ids).size, ids.length);
  report.checks.push('6实例SSR真正hydrate，无ID碰撞或恢复警告');
  assert.deepEqual(report.errors, []);
  await writeFile(new URL('v1-static-browser-results.json', output), JSON.stringify(report, null, 2)); console.log(JSON.stringify({ checks: report.checks, errors: report.errors, contrast: report.contrast.slice(0, 6) }, null, 2)); await context.close();
} finally { await browser.close(); }
