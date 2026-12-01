/** 实际浏览器设计验收：普通file://，整组/原尺寸/五帧/最大力度/深浅/375px，finally释放Chrome。 */
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from '../../../../node_modules/.pnpm/playwright-core@1.64.0/node_modules/playwright-core/index.mjs';
import { icon_definitions } from '../dist/registry.js';
import { get_static_svg, icon_tokens } from '../dist/index.js';
const output = new URL('../../../../reports/icons-evidence/', import.meta.url);
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
const report = { errors: [], bounds: [], screenshots: [], checks: [] };
try {
  const page = await browser.newPage({ viewport: { width: 1100, height: 1000 }, deviceScaleFactor: 2 });
  page.on('pageerror', (error) => report.errors.push(error.message));
  page.on('requestfailed', (request) => report.errors.push(request.url()));
  await page.goto(new URL('../.preview/index.html', import.meta.url).href);
  await page.waitForSelector('.test-grid svg');
  assert.equal(await page.locator('.icon-test-button').count(), 12);
  await page.locator('.secondary-family > summary').click();
  async function capture(selector, suffix) {
    const name = `material-motion-${suffix}.png`;
    await page.locator(selector).screenshot({ path: new URL(name, output).pathname });
    report.screenshots.push(name);
  }
  for (const dark of [false, true]) {
    await page.getByRole('checkbox', { name: '深色', exact: true }).setChecked(dark);
    await page.waitForTimeout(350);
    await capture('main', dark ? 'dark-page' : 'light-page');
    await capture('.test-grid', dark ? 'dark-buttons' : 'light-buttons');
    await capture('.family-grid', dark ? 'dark-family' : 'light-family');
    await capture('[aria-label="尺寸对照"]', dark ? 'dark-sizes' : 'light-sizes');
    await capture('[aria-label="真实控件"]', dark ? 'dark-controls' : 'light-controls');
  }
  await page.getByRole('checkbox', { name: '深色', exact: true }).uncheck();
  await page.locator('.frame-details > summary').click();
  await capture('.frame-sheet', 'three-object-five-frames');
  for (const time of [0, .25, .5, .75, 1]) {
    await page.getByLabel('共同时间', { exact: true }).fill(String(time));
    await capture('.key-comparison', `shared-${time * 100}`);
  }
  await page.setViewportSize({ width: 375, height: 1000 });
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await capture('main', '375-page');
  report.checks.push('375px默认展示无溢出');
  await page.locator('.advanced-details').first().locator('summary').first().click();
  await page.locator('.advanced-motion > summary').click();
  await page.locator('.anatomy-code').evaluate((node) => { node.parentElement.open = true; });
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  report.checks.push('375px高级工具展开无溢出');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForFunction(() => [...document.querySelectorAll('button')].find((button) => button.textContent === '统一播放')?.disabled === true);
  assert(await page.getByRole('button', { name: '统一播放', exact: true }).isDisabled());
  await page.getByLabel('共同时间', { exact: true }).fill('0.5');
  report.checks.push('reduced-motion关闭播放，保留手动看帧');
  // 五帧与最大力度从已编译公开入口产生；浏览器getBBox测实际曲线极值，不用控制点假充轮廓。
  const frames = icon_definitions.flatMap((definition) => (definition.layered ? ['outline', 'layered'] : ['outline']).flatMap((variant) => [1, 1.5].flatMap((amplitude) => Array.from({ length: 41 }, (_, index) => index / 40).map((time) => ({ id: definition.id, variant, amplitude, time, svg: get_static_svg(definition, { variant, progress: time, motion_spec: { ...(definition.motion ?? { duration: icon_tokens.motion.interaction_duration, cubic_bezier: icon_tokens.motion.curve, amplitude: 1, tracks: {} }), amplitude } }) })))));
  const sheet = await browser.newPage({ viewport: { width: 1000, height: 1000 }, deviceScaleFactor: 2 });
  await sheet.setContent(`<style>body{font:12px system-ui;color:#5676c7;background:white}h3{color:#222} .row{display:flex;align-items:center;gap:28px;margin:22px 0}.row span{width:90px;color:#666}small{font-size:10px;color:#777} .cell{display:grid;gap:10px}</style><h3>24px · 最大力度1.5 · 0 / 25 / 50 / 75 / 100%</h3>${icon_definitions.map((definition) => definition.id).map((id) => `<div class="row"><span>${id}</span>${frames.filter((frame) => frame.id === id && frame.amplitude === 1.5 && frame.variant === 'layered' && [0,.25,.5,.75,1].includes(frame.time)).map((frame) => `<div class="cell">${frame.svg}<small>${frame.time * 100}%</small></div>`).join('')}</div>`).join('')}`);
  await sheet.locator('body').screenshot({ path: new URL('material-motion-max-five-frames.png', output).pathname });
  report.screenshots.push('material-motion-max-five-frames.png');
  for (const dark of [false, true]) {
    for (const size of [12, 14, 16, 20, 24, 32]) {
      const body = icon_definitions.map((definition) => `<div class="row"><span>${definition.id}</span>${[0,.25,.5,.75,1].map((time) => `<div class="cell">${get_static_svg(definition, { size, progress: time, variant: 'layered' })}<small>${time * 100}%</small></div>`).join('')}</div>`).join('');
      await sheet.setContent(`<style>body{font:12px system-ui;color:#5676c7;background:${dark ? '#191919' : '#fff'};padding:20px}.row{display:flex;align-items:center;gap:28px;margin:24px 0}.row span{width:100px;color:${dark ? '#ccc' : '#555'}}.cell{display:grid;gap:10px;width:40px}small{font-size:10px;color:#888}</style><h3>${size}px · ${dark ? 'Dark' : 'Light'} · 0/25/50/75/100%</h3>${body}`);
      const name = `material-motion-${dark ? 'dark' : 'light'}-${size}px-five-frames.png`;
      await sheet.locator('body').screenshot({ path: new URL(name, output).pathname });
      report.screenshots.push(name);
    }
  }
  await sheet.setContent(frames.map((frame, index) => `<div data-index="${index}">${frame.svg}</div>`).join(''));
  const bounds = await sheet.locator('svg').evaluateAll((svgs) => svgs.map((svg) => [...svg.querySelectorAll('path')].map((path) => { const box = path.getBBox(); const half = parseFloat(getComputedStyle(path).strokeWidth) / 2; return { left: box.x - half, right: box.x + box.width + half, top: box.y - half, bottom: box.y + box.height + half }; })));
  for (let index = 0; index < frames.length; index++) {
    const { svg, ...frame } = frames[index];
    for (const box of bounds[index]) assert(box.left >= 1.99 && box.right <= 22.01 && box.top >= 1.99 && box.bottom <= 22.01, JSON.stringify({ ...frame, box }));
  }
  report.checks.push(`${frames.length}组实际path边界含线重均在[2,22]内`);
  report.bounds = frames.map(({ svg, ...frame }, index) => ({ ...frame, bounds: bounds[index] }));
  assert.deepEqual(report.errors, []);
  await writeFile(new URL('material-motion-visual-results.json', output), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ checks: report.checks, screenshots: report.screenshots, errors: report.errors }, null, 2));
} finally { await browser.close(); }
