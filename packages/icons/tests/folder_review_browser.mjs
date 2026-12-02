/** 单枚精修验收：同色旧/新对照，真实公开组件、原生尺寸和无动画；普通file安全策略。 */
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright-core');
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
const output = new URL('../../../../reports/icons-evidence/', import.meta.url);
await mkdir(output, { recursive: true });
const report = { errors: [], checks: [], images: [] };
const capture = async (page, name) => { const filename = `folder-offset2-${name}.png`; await page.screenshot({ path: fileURLToPath(new URL(filename, output)), fullPage: true }); report.images.push(filename); };
try {
  for (const dpr of [1, 2]) {
    const context = await browser.newContext({ viewport: { width: 900, height: 850 }, deviceScaleFactor: dpr });
    const page = await context.newPage();
    page.on('pageerror', (error) => report.errors.push(error.message));
    page.on('requestfailed', (request) => report.errors.push(request.url()));
    page.on('console', (message) => { if (message.type() === 'error') report.errors.push(message.text()); });
    await page.goto(new URL('../.preview/index.html', import.meta.url).href);
    await page.waitForSelector('[data-folder="after"] svg');
    assert.equal(await page.locator('h1').count(), 1);
    assert.equal(await page.locator('[data-folder="after"] path').count(), 2);
    const colors = await page.locator('.folder-stage svg').evaluateAll((nodes) => nodes.map((node) => getComputedStyle(node).color));
    assert.equal(colors[0], colors[1]);
    const paths = () => page.locator('[data-folder="after"] path').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('d')));
    const before = await paths(); await page.waitForTimeout(500); assert.deepEqual(await paths(), before);
    const old_paths = await page.locator('[data-folder="before"] path').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('d')));
    assert.equal(old_paths[0], before[1]); // 外轮廓不变；内嵌面按最新要求加大offset。
    const inset = await page.locator('[data-folder="after"] path').first().evaluate((node) => { const b = node.getBBox(); return [b.x - 3, 21 - b.x - b.width, 20 - b.y - b.height]; });
    assert.deepEqual(inset, [2, 2, 2]);
    const line = await page.locator('[data-folder="after"] path').nth(1).getAttribute('d');
    assert.equal((line.match(/M/g) ?? []).length, 1);
    assert.equal(await page.locator('[data-folder="after"] defs').count(), 0);
    await capture(page, `light-dpr${dpr}`);
    await page.getByRole('checkbox', { name: '深色', exact: true }).check(); await page.waitForTimeout(350);
    await capture(page, `dark-dpr${dpr}`);
    await page.setViewportSize({ width: 375, height: 1000 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await capture(page, `375-dpr${dpr}`);
    const ids = await page.locator('[id]').evaluateAll((nodes) => nodes.map((node) => node.id));
    assert.equal(new Set(ids).size, ids.length);
    const boxes = await page.locator('[data-folder="after"] path').evaluateAll((nodes) => nodes.map((node) => { const b = node.getBBox(); const s = parseFloat(getComputedStyle(node).strokeWidth) / 2; return [b.x - s, b.y - s, b.x + b.width + s, b.y + b.height + s]; }));
    assert(boxes.every(([left, top, right, bottom]) => left >= 2 && top >= 2 && right <= 22 && bottom <= 22));
    report.checks.push({ dpr, label: '外轮廓不变，色面左右底offset实测为2；一线一面、无渐变滤镜、深浅375' });
    await context.close();
  }
  assert.deepEqual(report.errors, []);
  await writeFile(new URL('folder-offset2-results.json', output), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
} finally { await browser.close(); }
