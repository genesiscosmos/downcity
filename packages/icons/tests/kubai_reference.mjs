/** 仅查看公开原站；图形截图为署名参考，不包含到发布包中；浏览器finally关闭。 */
import { chromium } from '../../../../node_modules/.pnpm/playwright-core@1.64.0/node_modules/playwright-core/index.mjs';
import { mkdir, writeFile } from 'node:fs/promises';
const output = new URL('../../../../reports/icons-evidence/', import.meta.url);
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
try {
 const page = await browser.newPage({ viewport: { width: 1280, height: 1000 }, deviceScaleFactor: 2 });
 await page.goto('https://icons.kubai.design/icons/', { waitUntil: 'networkidle' });
 for (const id of ['folder','mail','inbox']) {
  await page.getByLabel('Search icons', { exact: true }).fill(id);
  await page.waitForTimeout(500);
  const icon = page.locator(`button[title="${id}"]`);
  if (!await icon.count()) { console.log(`Missing exact reference: ${id}`); continue; }
  await icon.scrollIntoViewIfNeeded();
  await icon.hover(); await page.waitForTimeout(2000);
  console.log(`${id} node: ${(await icon.innerHTML()).slice(0,350)}`);
  await page.mouse.move(0,0); await page.waitForTimeout(1200);
  await icon.screenshot({ path: new URL(`kubai-study-reference-${id}-rest.png`, output).pathname });
  await icon.hover();
  await page.waitForTimeout(90);
  await icon.screenshot({ path: new URL(`kubai-study-reference-${id}-middle.png`, output).pathname });
  await page.waitForTimeout(500);
  await icon.screenshot({ path: new URL(`kubai-study-reference-${id}-hover.png`, output).pathname });
  console.log(`Viewed ${id} resting, natural hover + middle, held hover`);
 }
 await page.screenshot({ path: new URL('kubai-study-reference-catalog.png', output).pathname, fullPage: true });
 await writeFile(new URL('kubai-study-reference-catalog-dom.json', output), JSON.stringify(await page.locator('button,a,input,svg').evaluateAll((nodes) => nodes.slice(0,500).map((node) => ({ tag:node.tagName,text:node.textContent?.slice(0,90),label:node.getAttribute('aria-label'),placeholder:node.getAttribute('placeholder'),href:node.getAttribute('href'),title:node.getAttribute('title') }))),null,2));
 console.log((await page.locator('body').innerText()).slice(0,7000));
} finally { await browser.close(); }
