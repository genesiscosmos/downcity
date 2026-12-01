/** 浏览器验收：使用已有 playwright-core/Chrome；环境变量指定模块，不下载浏览器。 */
import assert from "node:assert/strict";
import { pathToFileURL, fileURLToPath } from "node:url";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { icon_tokens } from '../dist/index.js';
const action_duration = icon_tokens.motion.interaction_duration;
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || "playwright-core");
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true, args: [] });
const output = new URL("../../../../reports/icons-evidence/", import.meta.url);
await mkdir(output, { recursive: true });
const url = new URL("../.preview/index.html", import.meta.url).href;
const prefix = "material-motion-runtime-";
async function open_inspector(page) {
  await page.locator('.advanced-details').first().locator('summary').first().click();
  await page.locator('.advanced-motion > summary').click();
  await page.locator('.anatomy-code').evaluate((node) => { node.parentElement.open = true; });
}
const report = { visual: [], checks: [], errors: [] }; // 普通 file:// 安全策略，不使用文件访问豁免。
try {
  const context = await browser.newContext({ viewport: { width: 1000, height: 1100 }, reducedMotion: "no-preference" });
  const page = await context.newPage();
  page.on("pageerror", (error) => report.errors.push(error.message));
  page.on("requestfailed", (request) => report.errors.push(`${request.url()}: ${request.failure()?.errorText}`));
  page.on("console", (message) => { if (message.type() === "error") report.errors.push(message.text()); });
  await page.goto(url);
  await page.waitForSelector('[data-icon="folder"] svg');
  assert.equal(await page.locator(".icon-row").count(), 12);
  await open_inspector(page);
  await page.getByRole("button", { name: "展开图层", exact: true }).click();
  assert.match(await page.locator('.anatomy-svg [data-node="back"]').getAttribute("transform"), /-7/);
  const structure_before = await page.getByRole("region", { name: "一个 icon，拆开看" }).locator("pre").textContent();
  await page.locator('#anatomy-progress').fill('1');
  const structure_after = await page.getByRole("region", { name: "一个 icon，拆开看" }).locator("pre").textContent();
  assert.notEqual(structure_before, structure_after);
  await page.getByRole("checkbox", { name: "显示前层", exact: true }).uncheck();
  assert.equal(await page.locator('.anatomy-svg [data-node="front"]').getAttribute('opacity'), '0');
  await page.getByRole("button", { name: "显示全部", exact: true }).click();
  await page.getByRole("button", { name: "定义源码", exact: true }).click();
  assert.equal(await page.getByRole("region", { name: "一个 icon，拆开看" }).locator("pre").textContent(), await readFile(new URL('../src/definitions/folder.ts', import.meta.url), 'utf8'));
  await page.getByRole("button", { name: "当前帧数据", exact: true }).click();
  await page.getByRole("button", { name: "合拢图层", exact: true }).click();
  await page.locator('#anatomy-progress').fill('0');
  for (const id of ["file", "inbox", "folder"]) {
    await page.locator('.object-pick').filter({ has: page.locator('code', { hasText: new RegExp(`^${id}$`) }) }).click();
    const data = JSON.parse(await page.getByRole("region", { name: "一个 icon，拆开看" }).locator('pre').textContent());
    assert.equal(data.id, id);
  }
  await page.getByRole('button', { name: '强调色 #2b8a78', exact: true }).click();
  assert.equal(await page.locator('.anatomy-svg').evaluate((svg) => getComputedStyle(svg).color), 'rgb(43, 138, 120)');
  await page.getByRole('button', { name: '强调色 #5676c7', exact: true }).click();
  report.checks.push({ label: "真实图层拆解、隐藏、进度同步、源码、三图切换和强调色" });
  for (const id of ['folder', 'file', 'inbox']) {
    await page.locator('.object-pick').filter({ has: page.locator('code', { hasText: new RegExp(`^${id}$`) }) }).click();
    await page.locator('#anatomy-progress').fill('0.5');
    await page.mouse.move(0, 0);
    await page.waitForTimeout(350);
    await page.locator('.anatomy-workspace').screenshot({ path: fileURLToPath(new URL(`${prefix}${id}-middle.png`, output)) });
    report.visual.push(`${prefix}${id}-middle.png`);
  }
  await page.locator('.object-pick').filter({ has: page.locator('code', { hasText: /^folder$/ }) }).click();
  await page.locator('#anatomy-progress').fill('0.5');
  await page.locator('.motion-studio').screenshot({ path: fileURLToPath(new URL(`${prefix}controls.png`, output)) });
  await page.locator('#anatomy-progress').fill('0');
  for (const theme of ["downcity", "graph", "mono", "code"]) {
    await page.selectOption("select", theme);
    // 现有按钮带颜色 transition；等主题切换完成再验收，避免截到浅色旧文字。
    await page.waitForTimeout(350);
    await page.screenshot({ path: fileURLToPath(new URL(`${prefix}${theme}-wide.png`, output)), fullPage: true });
    report.visual.push(`${prefix}${theme}-wide.png`);
  }
  await page.getByRole("checkbox", { name: "深色", exact: true }).check();
  await page.selectOption("select", "downcity");
  await page.waitForTimeout(350);
  const dark_colors = await page.locator('[data-testid="folder-trigger"]').evaluate((button) => {
    const probe = document.createElement("span");
    probe.style.color = "var(--muted-foreground)";
    button.after(probe);
    const result = { actual: getComputedStyle(button).color, expected: getComputedStyle(probe).color };
    probe.remove();
    return result;
  });
  assert.equal(dark_colors.actual, dark_colors.expected);
  report.checks.push({ label: "深色父按钮继承现有 muted-foreground，等待颜色过渡后截图", ...dark_colors });
  await page.screenshot({ path: fileURLToPath(new URL(`${prefix}downcity-dark.png`, output)), fullPage: true });
  report.visual.push(`${prefix}downcity-dark.png`);
  await page.getByRole("checkbox", { name: "深色", exact: true }).uncheck();
  assert.equal(await page.locator("h1").count(), 1);
  await page.setViewportSize({ width: 375, height: 1400 });
  await page.waitForTimeout(350);
  await page.screenshot({ path: fileURLToPath(new URL(`${prefix}narrow.png`, output)), fullPage: true });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  const geometry = await page.locator('[data-testid="folder-trigger"]').evaluate((button) => ({ button: button.getBoundingClientRect().height, icon: button.querySelector("svg").getBoundingClientRect().height }));
  assert.equal(geometry.icon, 14);
  assert.equal(geometry.button, 24);
  report.checks.push({ label: "375px 无水平溢出，Desktop 按钮 24px / 图标14px", geometry });
  await page.setViewportSize({ width: 1000, height: 1100 });
  await page.locator('[data-testid="folder-trigger"]').focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Shift+Tab");
  const focused = await page.evaluate(() => ({ tag: document.activeElement?.tagName, focus_visible: document.activeElement?.matches(":focus-visible"), label: document.activeElement?.textContent }));
  assert.equal(focused.tag, "BUTTON");
  assert.equal(focused.focus_visible, true);
  report.checks.push({ label: "键盘焦点位于父按钮，不落入 svg", focused });
  await context.close();

  const controlled = await browser.newContext({ reducedMotion: "no-preference" });
  await controlled.addInitScript(() => {
    let next_id = 1;
    let now = 0;
    const callbacks = new Map();
    window.requestAnimationFrame = (callback) => { const id = next_id++; callbacks.set(id, callback); return id; };
    window.cancelAnimationFrame = (id) => callbacks.delete(id);
    window.icon_clock = {
      pending: () => callbacks.size,
      tick: (duration) => { now += duration; const items = [...callbacks]; callbacks.clear(); for (const [, callback] of items) callback(now); },
    };
  });
  const motion = await controlled.newPage();
  motion.on("pageerror", (error) => report.errors.push(error.message));
  motion.on("requestfailed", (request) => report.errors.push(`${request.url()}: ${request.failure()?.errorText}`));
  motion.on("console", (message) => { if (message.type() === "error") report.errors.push(message.text()); });
  await motion.goto(url);
  await motion.waitForSelector('[data-testid="folder-trigger"] path');
  // 等挂载后的环境订阅完成；DOM 出现不代表 StrictMode 的 effect 已结束。
  await motion.waitForTimeout(150);
  const flush = async (duration = 0) => { await motion.waitForTimeout(30); await motion.evaluate((time) => window.icon_clock.tick(time), duration); await motion.waitForTimeout(25); };
  const pending = () => motion.evaluate(() => window.icon_clock.pending());
  const path = () => motion.locator('[data-testid="folder-trigger"] svg').first().locator('path').last().getAttribute("d");
  const rest = await path();
  assert.equal(await pending(), 0);
  for (const id of ['folder', 'file', 'inbox', 'message', 'task-check', 'terminal', 'search', 'copy', 'check', 'chevron-down', 'close', 'loader']) {
    const sample = motion.locator(`[data-test-icon="${id}"]`);
    const button = sample.locator('button');
    const original = await sample.locator('svg').innerHTML();
    await button.evaluate((node) => node.click()); await flush(); await flush(80);
    assert.notEqual(await sample.locator('svg').innerHTML(), original, id);
    assert(Number(await sample.getAttribute('data-time')) > 0);
    assert.equal(await pending(), 1);
    await button.evaluate((node) => node.click());
    assert.equal(Number(await sample.getAttribute('data-time')), 0);
    await flush(); await flush(id === 'loader' ? icon_tokens.motion.running_duration : action_duration);
    assert.equal(Number(await sample.getAttribute('data-time')), 1);
    assert.equal(await pending(), 0);
  }
  const keyboard_test = motion.locator('[data-test-icon="folder"] button');
  await keyboard_test.focus(); await motion.keyboard.press('Enter'); await flush(); await flush(action_duration);
  assert.equal(await pending(), 0);
  await motion.keyboard.press('Space'); await flush(); await flush(action_duration); assert.equal(await pending(), 0);
  await motion.emulateMedia({ reducedMotion: 'reduce' }); await motion.waitForTimeout(50);
  await keyboard_test.evaluate((node) => node.click());
  assert.equal(await pending(), 0);
  assert.equal(Number(await motion.locator('[data-test-icon="folder"]').getAttribute('data-time')), 0);
  await keyboard_test.evaluate((node) => node.click());
  assert.equal(Number(await motion.locator('[data-test-icon="folder"]').getAttribute('data-time')), .5);
  assert.equal(await pending(), 0);
  await motion.emulateMedia({ reducedMotion: 'no-preference' }); await motion.waitForTimeout(50);
  report.checks.push({ label: '12个大按钮全部有中途实际形变/中途重播/运行环仅一周；Enter/Space；reduced-motion切换动作帧' });
  await motion.locator('[data-testid="folder-trigger"]').dispatchEvent("pointerover");
  await motion.waitForFunction(() => window.icon_clock.pending() === 1, null, { polling: 20, timeout: 3000 });
  await flush(); await flush(80);
  const intermediate = await path();
  assert.notEqual(intermediate, rest);
  await motion.locator('[data-testid="folder-trigger"]').dispatchEvent("pointerout");
  assert.equal(await path(), intermediate); // 打断时没有位置跳变。
  await flush(); await flush(200);
  assert.equal(await path(), rest);
  assert.equal(await pending(), 0);
  report.checks.push({ label: "active 中间帧与快速反向，无残留 RAF", rest, intermediate });
  // 事件修订单次播放，结束回到静止姿态。
  await motion.locator('.advanced-details').last().locator('summary').click();
  const copy_path = () => motion.locator('[data-testid="replay"] path').last().getAttribute("d");
  const before_copy = await copy_path();
  await motion.locator('[data-testid="replay"]').evaluate((button) => button.click());
  await flush(); await flush(100);
  assert.notEqual(await copy_path(), before_copy);
  await flush(action_duration * 2);
  assert.equal(await copy_path(), before_copy);
  assert.equal(await pending(), 0);
  report.checks.push({ label: "play_key 单次播放后回到静态" });
  await motion.locator('[data-testid="running"]').evaluate((button) => button.click());
  await flush(); await flush(120);
  assert.equal(await pending(), 1);
  await motion.evaluate(() => { Object.defineProperty(document, "hidden", { configurable: true, value: true }); document.dispatchEvent(new Event("visibilitychange")); });
  await motion.waitForTimeout(50);
  assert.equal(await pending(), 0);
  await motion.evaluate(() => { Object.defineProperty(document, "hidden", { configurable: true, value: false }); document.dispatchEvent(new Event("visibilitychange")); });
  await motion.waitForTimeout(50);
  assert.equal(await pending(), 1);
  report.checks.push({ label: "隐藏信号取消循环，恢复仅对齐当前 running" });
  await motion.emulateMedia({ reducedMotion: "reduce" });
  await motion.waitForTimeout(50);
  assert.equal(await pending(), 0);
  report.checks.push({ label: "真实 running 唯一循环，reduced-motion 热切换立即取消" });
  await motion.emulateMedia({ reducedMotion: "no-preference" });
  await motion.waitForTimeout(50);
  assert.equal(await pending(), 1);
  await motion.locator('[data-testid="running"]').evaluate((button) => button.click());
  await flush(); await flush(200);
  assert.equal(await pending(), 0);
  const first_sample = motion.locator('[data-testid="motion-samples"] button').first();
  await first_sample.dispatchEvent("pointerover"); await flush(); await flush(50);
  assert.equal(await pending(), 1);
  await motion.getByRole("button", { name: "卸载样例", exact: true }).evaluate((button) => button.click());
  await motion.waitForTimeout(50);
  assert.equal(await pending(), 0);
  report.checks.push({ label: "StrictMode 下实例中途卸载取消 RAF" });
  // 调校台同样使用受控 RAF 验证，拖动和编辑都不误称播放。
  await open_inspector(motion);
  const studio_data = async () => JSON.parse(await motion.locator('.anatomy-code pre').textContent());
  const studio_path = () => motion.locator('.anatomy-svg [data-node="front"] path').getAttribute('d');
  await motion.getByRole('button', { name: '播放时间轴', exact: true }).evaluate((button) => button.click());
  await flush(); await flush(90);
  assert.equal(await pending(), 1);
  assert(Math.abs((await studio_data()).frame.linear_time - 90 / action_duration) < 0.001);
  await motion.getByRole('button', { name: '暂停时间轴', exact: true }).evaluate((button) => button.click());
  assert.equal(await pending(), 0);
  const paused = await studio_path(); await flush(100); assert.equal(await studio_path(), paused);
  await motion.locator('#anatomy-progress').fill('0.5');
  const middle = await studio_data();
  assert.equal(middle.frame.linear_time, 0.5);
  assert.equal(middle.frame.parts.front, middle.frame.parts.content); // 默认只有统一节奏；编辑仍可独立验证。
  assert.equal(await pending(), 0);
  await motion.getByLabel('贝塞尔 x1', { exact: true }).fill('0.7');
  const edited = await studio_data(); assert.equal(edited.motion_spec.cubic_bezier[0], 0.7);
  assert.notEqual(edited.frame.progress, middle.frame.progress);
  assert(Math.abs(Number(await motion.locator('.curve-marker').getAttribute('cy')) - edited.frame.progress * 100) < 0.001);
  await motion.getByLabel('运动力度', { exact: true }).fill('0');
  const zero_amplitude = await studio_path();
  await motion.locator('#anatomy-progress').fill('0'); assert.equal(await studio_path(), zero_amplitude);
  await motion.getByRole('button', { name: '重置调校', exact: true }).evaluate((button) => button.click());
  await motion.getByLabel('单程时长', { exact: true }).fill('600');
  await motion.getByLabel('前层轨道开始', { exact: true }).fill('0.4');
  assert.equal((await studio_data()).motion_spec.tracks.front.start, 0.4);
  await motion.getByRole('button', { name: '播放时间轴', exact: true }).evaluate((button) => button.click());
  await flush(); await flush(150); assert.equal((await studio_data()).frame.parts.front, 0);
  assert.equal((await studio_data()).frame.linear_time, 0.25);
  await motion.getByRole('button', { name: '重置调校', exact: true }).evaluate((button) => button.click());
  assert.equal(await pending(), 0); assert.equal((await studio_data()).frame.linear_time, 0);
  await motion.getByRole('button', { name: '播放时间轴', exact: true }).evaluate((button) => button.click());
  await flush(); await flush(action_duration + 1); assert.equal(await pending(), 0); assert.equal((await studio_data()).frame.linear_time, 1);
  await motion.getByRole('checkbox', { name: '往返循环', exact: true }).check();
  await motion.getByRole('button', { name: '播放时间轴', exact: true }).evaluate((button) => button.click());
  await flush(); await flush(75); assert.equal(await pending(), 1);
  const return_time = (await studio_data()).frame.linear_time;
  await motion.getByRole('button', { name: '暂停时间轴', exact: true }).evaluate((button) => button.click());
  await motion.getByRole('button', { name: '播放时间轴', exact: true }).evaluate((button) => button.click());
  await flush(); await flush(15); assert((await studio_data()).frame.linear_time < return_time);
  await motion.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, value: true }); document.dispatchEvent(new Event('visibilitychange')); });
  await motion.waitForTimeout(50); assert.equal(await pending(), 0);
  await motion.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, value: false }); document.dispatchEvent(new Event('visibilitychange')); });
  await motion.waitForTimeout(50); assert.equal(await pending(), 0);
  await motion.getByRole('button', { name: '播放时间轴', exact: true }).evaluate((button) => button.click()); await flush();
  assert.equal(await pending(), 1);
  await motion.locator('.object-pick').filter({ has: motion.locator('code', { hasText: /^file$/ }) }).evaluate((button) => button.click());
  assert.equal(await pending(), 0); assert.equal((await studio_data()).frame.linear_time, 0);
  await motion.getByRole('button', { name: '播放时间轴', exact: true }).evaluate((button) => button.click()); await flush();
  await motion.emulateMedia({ reducedMotion: 'reduce' }); await motion.waitForTimeout(50);
  assert.equal(await pending(), 0); assert.equal(await motion.getByRole('button', { name: '播放时间轴', exact: true }).isDisabled(), true);
  await motion.locator('#anatomy-progress').fill('0.5'); assert.equal((await studio_data()).frame.linear_time, 0.5);
  await motion.emulateMedia({ reducedMotion: 'no-preference' }); await motion.waitForTimeout(50); assert.equal(await pending(), 0);
  report.checks.push({ label: '调校台播放/暂停/完成、线性时间与部件姿态、曲线/力度/时段编辑、重置/切图清理、reduced-motion 手动看帧' });
  await controlled.close();
  assert.deepEqual(report.errors, []);
  await writeFile(new URL(`${prefix}browser-results.json`, output), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
} finally {
  await browser.close();
}
