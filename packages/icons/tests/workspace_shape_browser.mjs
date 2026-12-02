/** 完整六边形单图验收：小尺寸/一体闭合姿态/真实RAF重播/有界几何。普通file://，不放宽安全策略。 */
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { get_static_svg } from '@downcity/icons';
import { workspace_definition as definition } from '@downcity/icons/definitions/workspace';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright-core');
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
const output = new URL('../../../../reports/icons-evidence/', import.meta.url);
await mkdir(output, { recursive: true });
const report = { checks: [], errors: [], visual: [] };
const url = new URL('../.preview/index.html', import.meta.url).href;
const filename = (name) => fileURLToPath(new URL(`workspace-hex-whole-${name}.png`, output));
try {
  const context = await browser.newContext({ viewport: { width: 1000, height: 1000 }, deviceScaleFactor: 2, reducedMotion: 'no-preference' });
  const page = await context.newPage();
  page.on('pageerror', (error) => report.errors.push(error.message));
  page.on('requestfailed', (request) => report.errors.push(request.url()));
  page.on('console', (message) => { if (message.type() === 'error') report.errors.push(message.text()); });
  await page.goto(url); await page.waitForSelector('[data-core="workspace"] button'); await page.waitForTimeout(100);
  assert.equal(await page.locator('[data-core]').count(), 1);
  const paths = () => page.locator('[data-core="workspace"] path').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('d')));
  const rest = await paths();
  const samples = [];
  // 与截图耗时解耦：真实RAF逐帧记录DOM路径，不伪造时钟或用测试帧替代自然播放。
  await page.evaluate(() => {
    window.hex_live_frames = [];
    document.querySelector('[data-core="workspace"] button').addEventListener('click', () => {
      const start = performance.now();
      const sample = () => {
        const elapsed = performance.now() - start;
        window.hex_live_frames.push({ elapsed, paths: [...document.querySelectorAll('[data-core="workspace"] path')].map((node) => node.getAttribute('d')) });
        if (elapsed < 1250) requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    }, { once: true });
  });
  await page.getByRole('button', { name: '测试工作空间' }).click();
  for (const delay of [0, 130, 150, 180, 220, 270, 270]) {
    await page.waitForTimeout(delay);
    samples.push({ delay, paths: await paths(), screenshot: await page.locator('[data-core="workspace"] button').screenshot() });
  }
  assert(samples.some((sample) => JSON.stringify(sample.paths) !== JSON.stringify(rest)));
  assert.deepEqual(await paths(), rest);
  report.raf_frames = await page.evaluate(() => window.hex_live_frames);
  assert(report.raf_frames.length >= 15);
  assert(new Set(report.raf_frames.map((frame) => JSON.stringify(frame.paths))).size >= 8);
  assert.deepEqual(report.raf_frames.at(-1).paths, rest);
  await page.getByRole('button', { name: '测试工作空间' }).click(); await page.waitForTimeout(250);
  await page.getByRole('button', { name: '测试工作空间' }).click(); await page.waitForTimeout(1250);
  assert.deepEqual(await paths(), rest);
  report.checks.push('首屏只保留工作空间；真实RAF中途形变、重播、首尾归位');
  await page.screenshot({ path: filename('light'), fullPage: true });
  await page.getByRole('checkbox', { name: '深色', exact: true }).check(); await page.waitForTimeout(350);
  await page.screenshot({ path: filename('dark'), fullPage: true });
  await page.locator('.study-inspector > summary').click();
  await page.locator('[aria-label="结构动作帧"]').fill('0.5');
  await page.screenshot({ path: filename('structure'), fullPage: true });
  await page.setViewportSize({ width: 375, height: 1100 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.screenshot({ path: filename('375'), fullPage: true });
  await page.emulateMedia({ reducedMotion: 'reduce' }); await page.waitForTimeout(100);
  await page.getByRole('button', { name: '测试工作空间' }).focus(); await page.keyboard.press('Space');
  const reduced = await paths(); await page.waitForTimeout(400); assert.deepEqual(await paths(), reduced);
  report.checks.push('深浅、375px检查器展开无溢出，Space和减少动态手动形变帧');
  const frames = await context.newPage();
  let index = 0; const items = [];
  for (const variant of ['layered', 'outline']) for (const size of [32, 24, 16]) for (const time of [0, .16, .38, .60, .80, 1]) items.push(`<div><small>${variant} ${size}px / ${time}</small>${get_static_svg(definition, { variant, size, progress: time, id_prefix: `shape-${++index}` })}</div>`);
  const large = [0, .16, .38, .60, .80, 1].map((time) => `<div><small>default ${time}</small>${get_static_svg(definition, { variant: 'layered', size: 96, progress: time, id_prefix: `large-${++index}` })}</div>`).join('');
  const maximum = [0, .16, .38, .60, .80, 1].map((time) => `<div><small>max ${time}</small>${get_static_svg(definition, { variant: 'layered', size: 64, progress: time, motion_spec: { ...definition.motion, amplitude: 1.5 }, id_prefix: `max-${++index}` })}</div>`).join('');
  await frames.setContent(`<html><style>body{margin:0;padding:24px;background:#fafbfc;color:#557ea4;font:11px system-ui}.grid{display:grid;grid-template-columns:repeat(6,1fr);gap:18px}.grid>div{display:flex;flex-direction:column;align-items:center;gap:12px;min-height:76px}small{color:#687888}</style><div class="grid">${large}${maximum}${items.join('')}</div></html>`);
  await frames.screenshot({ path: filename('frames-light'), fullPage: true });
  await frames.evaluate(() => { document.body.style.background = '#11141a'; document.querySelector('style').textContent += 'small{color:#9da7b6}'; });
  await frames.screenshot({ path: filename('frames-dark'), fullPage: true });
  await frames.setContent(`<html><style>body{color:#557ea4;padding:24px;font:12px system-ui}.strip{display:flex;gap:20px;align-items:start}.strip img{width:104px;height:104px}.strip>div{display:flex;flex-direction:column;gap:10px}</style><h1>真实点击播放采样 · 按钮裁切</h1><p>自然RAF逐帧路径另外保存；截图因等待截图而不是等距采样。</p><div class="strip">${samples.map((sample, id) => `<div><span>sample ${id + 1}</span><img alt="播放采样" src="data:image/png;base64,${sample.screenshot.toString('base64')}"/></div>`).join('')}</div></html>`);
  await frames.screenshot({ path: filename('live-strip'), fullPage: true });
  // 默认及最大力度的41时点，核对实际路径包含线重的几何边界。
  const svgs = []; index = 0;
  for (const amplitude of [1, 1.5]) for (let tick = 0; tick <= 40; tick++) svgs.push(get_static_svg(definition, { variant: 'layered', progress: tick / 40, motion_spec: { ...definition.motion, amplitude }, id_prefix: `bounds-${++index}` }));
  await frames.setContent(`<div>${svgs.join('')}</div>`);
  const boxes = await frames.locator('svg path').evaluateAll((nodes) => nodes.map((node) => { const b = node.getBBox(); const s = getComputedStyle(node).stroke === 'none' ? 0 : parseFloat(getComputedStyle(node).strokeWidth) / 2; return [b.x - s, b.y - s, b.x + b.width + s, b.y + b.height + s]; }));
  assert(boxes.every(([left, top, right, bottom]) => left >= 0 && top >= 0 && right <= 24 && bottom <= 24));
  report.checks.push('默认/最大力度×41时点：完整六边形与内嵌倒三角含线重不越24视窗');
  // 专门验证本轮组件的RAF卸载与环境切换；禁止等待器依赖受控RAF。
  await page.addInitScript(() => { let next = 0, now = 0; const callbacks = new Map(); window.requestAnimationFrame = (fn) => { callbacks.set(++next, fn); return next; }; window.cancelAnimationFrame = (id) => callbacks.delete(id); window.shape_clock = { pending: () => callbacks.size, tick: (delta) => { now += delta; const tasks = [...callbacks.values()]; callbacks.clear(); tasks.forEach((fn) => fn(now)); } }; });
  await page.emulateMedia({ reducedMotion: 'no-preference' }); await page.reload(); await page.waitForSelector('[data-core="workspace"] button'); await page.waitForTimeout(100);
  await page.getByRole('button', { name: '测试工作空间' }).click(); await page.waitForTimeout(30);
  assert.equal(await page.evaluate(() => shape_clock.pending()), 1);
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, value: true }); document.dispatchEvent(new Event('visibilitychange')); }); await page.waitForTimeout(30);
  assert.equal(await page.evaluate(() => shape_clock.pending()), 0);
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, value: false }); document.dispatchEvent(new Event('visibilitychange')); });
  await page.getByRole('button', { name: '测试工作空间' }).click(); await page.waitForTimeout(30);
  await page.getByText('设计规则与验证工具', { exact: true }).click(); await page.getByRole('button', { name: '卸载样例' }).click(); await page.waitForTimeout(30);
  assert.equal(await page.evaluate(() => shape_clock.pending()), 0);
  report.checks.push('hidden/StrictMode卸载取消形变时钟');
  assert.deepEqual(report.errors, []);
  report.visual = ['light', 'dark', 'structure', '375', 'frames-light', 'frames-dark', 'live-strip'].map((name) => `workspace-hex-whole-${name}.png`);
  report.live_samples = samples.map(({delay, paths}) => ({delay, paths}));
  await writeFile(new URL('workspace-hex-whole-results.json', output), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2)); await context.close();
} finally { await browser.close(); }
