/** 三物体试绘：普通file://加载，保存实际24px样例及小尺寸表，不启动服务。 */
import { chromium } from '../../../../node_modules/.pnpm/playwright-core@1.64.0/node_modules/playwright-core/index.mjs';
import { mkdir } from 'node:fs/promises';
const output = new URL('../../../../reports/icons-evidence/', import.meta.url);
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1100, height: 1000 }, deviceScaleFactor: 2 });
  await page.goto(new URL('../.preview/index.html', import.meta.url).href);
  await page.locator('.objects').screenshot({ path: new URL('design-system-pilot-objects.png', output).pathname });
  await page.locator('.size-grid').screenshot({ path: new URL('design-system-pilot-sizes.png', output).pathname });
} finally { await browser.close(); }
