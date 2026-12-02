/** 三枚原创母版：普通file://、公开组件重播、生命周期、真实路径边界和水合。 */
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createElement as h } from 'react';
import { renderToString } from 'react-dom/server';
import { build } from 'esbuild';
import { WorkspaceIcon, SessionIcon, TaskIcon } from '@downcity/icons/react';
import { resolve_icon } from '@downcity/icons/registry';
import { get_static_svg } from '@downcity/icons';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright-core');
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
const output = new URL('../../../../reports/icons-evidence/', import.meta.url);
await mkdir(output, { recursive: true });
const result = { errors: [], checks: [], visual: [] };
const url = new URL('../.preview/index.html', import.meta.url).href;
const capture = async (page, name) => { const filename = `downcity-core-${name}.png`; await page.screenshot({ path: fileURLToPath(new URL(filename, output)), fullPage: true }); result.visual.push(filename); };
try {
  const context = await browser.newContext({ viewport: { width: 1120, height: 1100 }, deviceScaleFactor: 2, reducedMotion: 'no-preference' });
  const page = await context.newPage();
  page.on('pageerror', (error) => result.errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') result.errors.push(message.text()); });
  page.on('requestfailed', (request) => result.errors.push(request.url()));
  await page.goto(url); await page.waitForSelector('[data-core="workspace"] button'); await page.waitForTimeout(100);
  assert.equal(await page.locator('[data-core]').count(), 3);
  await capture(page, 'light');
  for (const id of ['workspace', 'session', 'task']) {
    const paths = () => page.locator(`[data-core="${id}"] path`).evaluateAll((items) => items.map((item) => item.getAttribute('d')));
    const rest = await paths();
    await page.getByRole('button', { name: `测试${resolve_icon(id).label}`, exact: true }).click();
    await page.waitForTimeout(300);
    assert.notDeepEqual(await paths(), rest);
    await capture(page, `${id}-playing`);
    await page.getByRole('button', { name: `测试${resolve_icon(id).label}`, exact: true }).click();
    await page.waitForTimeout(1100);
    assert.deepEqual(await paths(), rest);
  }
  result.checks.push('3公开React组件：点击、中途重播、880ms完整循环后回静止');
  await page.getByRole('checkbox', { name: '深色', exact: true }).check(); await page.waitForTimeout(350); await capture(page, 'dark');
  await page.locator('.study-inspector > summary').click();
  await page.getByRole('button', { name: '任务', exact: true }).click();
  await page.locator('[aria-label="结构动作帧"]').fill('0.5');
  await capture(page, 'structure');
  await page.setViewportSize({ width: 375, height: 1200 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await capture(page, '375');
  await page.emulateMedia({ reducedMotion: 'reduce' }); await page.waitForTimeout(80);
  await page.getByRole('button', { name: '测试工作空间' }).click();
  const reduced_frame = await page.locator('[data-core="workspace"] path').evaluateAll((items) => items.map((item) => item.getAttribute('d')));
  await page.waitForTimeout(400);
  assert.deepEqual(await page.locator('[data-core="workspace"] path').evaluateAll((items) => items.map((item) => item.getAttribute('d'))), reduced_frame);
  result.checks.push('深浅、375px结构展开无溢出；减少动态手动看帧、不自动播放');
  // 控制RAF以便精确检查单轮完成、卸载和环境切换；不用录像/等待器自身的RAF。
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.addInitScript(() => {
    let id = 0, now = 0; const callbacks = new Map();
    window.requestAnimationFrame = (callback) => { callbacks.set(++id, callback); return id; };
    window.cancelAnimationFrame = (key) => callbacks.delete(key);
    window.core_clock = { pending: () => callbacks.size, tick: (delta) => { now += delta; const items = [...callbacks.values()]; callbacks.clear(); items.forEach((fn) => fn(now)); } };
  });
  await page.reload(); await page.waitForSelector('[data-core="workspace"] button'); await page.waitForTimeout(100);
  const flush = async (delta) => { await page.evaluate((value) => window.core_clock.tick(value), delta); await page.waitForTimeout(30); };
  await page.getByRole('button', { name: '测试工作空间' }).click(); await page.waitForTimeout(30); await flush(0); await flush(400);
  assert.equal(await page.evaluate(() => window.core_clock.pending()), 1);
  await flush(600); assert.equal(await page.evaluate(() => window.core_clock.pending()), 0);
  await page.getByRole('button', { name: '测试会话' }).focus(); await page.keyboard.press('Enter'); await page.waitForTimeout(30);
  assert.equal(await page.evaluate(() => window.core_clock.pending()), 1);
  await page.emulateMedia({ reducedMotion: 'reduce' }); await page.waitForTimeout(80);
  assert.equal(await page.evaluate(() => window.core_clock.pending()), 0);
  await page.emulateMedia({ reducedMotion: 'no-preference' }); await page.waitForTimeout(80);
  await page.getByRole('button', { name: '测试任务' }).focus(); await page.keyboard.press('Space'); await page.waitForTimeout(30);
  assert.equal(await page.evaluate(() => window.core_clock.pending()), 1);
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); }); await page.waitForTimeout(30);
  assert.equal(await page.evaluate(() => window.core_clock.pending()), 0);
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { value: false, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  await page.getByRole('button', { name: '测试任务' }).click(); await page.waitForTimeout(30);
  await page.getByText('设计规则与验证工具', { exact: true }).click(); await page.getByRole('button', { name: '卸载样例' }).click(); await page.waitForTimeout(30);
  assert.equal(await page.evaluate(() => window.core_clock.pending()), 0);
  result.checks.push('Enter/Space、单轮无倒放、hidden/reduced-motion/StrictMode卸载RAF清理');
  // 由公开静态渲染生成五帧；路径边界使用DOM真实getBBox，不假设数字串等于坐标。
  const grid = await context.newPage();
  let index = 0; const cells = [];
  for (const size of [32, 24, 16]) for (const id of ['workspace', 'session', 'task']) for (const time of [0, .25, .5, .75, 1]) {
    const svg = get_static_svg(resolve_icon(id), { size, progress: time, variant: 'layered', id_prefix: `core-${++index}` });
    cells.push(`<div><small>${id} ${size}px / ${time}</small>${svg}</div>`);
  }
  await grid.setContent(`<html><style>body{font:12px system-ui;color:#557ea4;background:#f7f8fa;padding:24px}.grid{display:grid;grid-template-columns:repeat(5,1fr);gap:24px}.grid>div{display:flex;align-items:center;gap:12px;min-height:52px}small{color:#667;width:125px;font-size:10px}</style><div class="grid">${cells.join('')}</div></html>`);
  await capture(grid, 'five-frames-sizes');
  const boxes = await grid.locator('svg').evaluateAll((svgs) => svgs.map((svg) => [...svg.querySelectorAll('path')].map((path) => { const box = path.getBBox(); const stroke = parseFloat(getComputedStyle(path).strokeWidth) / 2; return [box.x - stroke, box.y - stroke, box.x + box.width + stroke, box.y + box.height + stroke]; })));
  assert(boxes.flat().every(([left, top, right, bottom]) => left >= 0 && top >= 0 && right <= 24 && bottom <= 24));
  result.checks.push('3图×3实际尺寸×五帧：所有path含线重在24视窗内');
  // 服务端与客户端同一树，三图各两实例共享资源策略但不共享ID。
  const tree = h('section', null, [WorkspaceIcon, SessionIcon, TaskIcon, WorkspaceIcon, SessionIcon, TaskIcon].map((Component, key) => h(Component, { key, variant: 'layered' })));
  const server = renderToString(tree, { identifierPrefix: 'core' });
  const bundle = await build({ stdin: { resolveDir: process.cwd(), contents: `import{createElement as h}from'react';import{hydrateRoot}from'react-dom/client';import{WorkspaceIcon,SessionIcon,TaskIcon}from'@downcity/icons/react';const tree=h('section',null,[WorkspaceIcon,SessionIcon,TaskIcon,WorkspaceIcon,SessionIcon,TaskIcon].map((Component,key)=>h(Component,{key,variant:'layered'})));hydrateRoot(document.getElementById('root'),tree,{identifierPrefix:'core',onRecoverableError:e=>console.error(e.message)});` }, bundle: true, format: 'iife', write: false, define: { 'process.env.NODE_ENV': '"development"' }, logLevel: 'silent' });
  const hydration = await context.newPage(); hydration.on('console', (message) => { if (message.type() === 'error') result.errors.push(message.text()); }); hydration.on('pageerror', (error) => result.errors.push(error.message));
  await hydration.setContent(`<div id="root">${server}</div>`); await hydration.addScriptTag({ content: bundle.outputFiles[0].text }); await hydration.waitForTimeout(100);
  const ids = await hydration.locator('[id]').evaluateAll((items) => items.map((item) => item.id)); assert.equal(new Set(ids).size, ids.length);
  result.checks.push('同树6实例真正hydrate：资源ID唯一、无水合错误');
  assert.deepEqual(result.errors, []);
  await writeFile(new URL('downcity-core-results.json', output), JSON.stringify(result, null, 2)); console.log(JSON.stringify(result, null, 2));
  await context.close();
} finally { await browser.close(); }
