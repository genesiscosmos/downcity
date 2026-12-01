/** 实际RAF播放连续采样而非手动seek五帧；未安装视频编码器，不假称录制/观看视频。 */
import { chromium } from '../../../../node_modules/.pnpm/playwright-core@1.64.0/node_modules/playwright-core/index.mjs';
import { mkdir, writeFile } from 'node:fs/promises';
const output = new URL('../../../../reports/icons-evidence/', import.meta.url);
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
try {
  const context = await browser.newContext({ viewport: { width: 1100, height: 1000 }, deviceScaleFactor: 2 });
  const page = await context.newPage();
  await page.goto(new URL('../.preview/index.html', import.meta.url).href);
  await page.waitForSelector('.test-grid');
  const records = [];
  for (const id of ['folder', 'inbox', 'message', 'file', 'task-check', 'terminal', 'search', 'copy', 'check', 'chevron-down', 'close', 'loader']) {
    const sample = page.locator(`[data-test-icon="${id}"]`);
    await sample.scrollIntoViewIfNeeded();
    const frames = [];
    await sample.locator('button').click();
    const started = Date.now();
    for (const target of (id === 'loader' ? [0,100,200,350,500,700,850,1100] : [0,60,120,200,300,430,550,700])) {
      await page.waitForTimeout(Math.max(0, target - (Date.now() - started)));
      const time = await sample.getAttribute('data-time');
      const png = await sample.locator('button').screenshot();
      frames.push({ elapsed: Date.now() - started, time, image: png.toString('base64') });
    }
    records.push({ id, frames });
  }
  await context.close();
  const sheet = await browser.newPage({ viewport: { width: 1100, height: 460 }, deviceScaleFactor: 2 });
  await sheet.setContent(`<style>body{font:12px system-ui;background:white;color:#333}.row{display:flex;gap:14px;align-items:center;margin:24px 0}.row>span{width:70px}.cell{display:grid;gap:8px}img{width:72px;height:72px}small{font-size:9px}</style>${records.map((record) => `<div class="row"><span>${record.id}</span>${record.frames.map((frame) => `<div class="cell"><img src="data:image/png;base64,${frame.image}"><small>${frame.elapsed}ms · ${Math.round(Number(frame.time)*100)}%</small></div>`).join('')}</div>`).join('')}`);
  await sheet.screenshot({ path: new URL('material-motion-story-live-strip.png', output).pathname, fullPage: true });
  await writeFile(new URL('material-motion-story-live-times.json', output), JSON.stringify(records.map((record) => ({ id: record.id, frames: record.frames.map(({ image, ...frame }) => frame) })), null, 2));
  console.log('Actual RAF samples saved. No video encoder installed; no video recorded or watched.');
} finally { await browser.close(); }
