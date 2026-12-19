/** 真实 Remote CDP 回归。只使用测试进程创建的临时配置、回环地址和合成页面。 */
import assert from "node:assert/strict";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { chromium } from "playwright-core";
import { PlaywrightBrowserProvider } from "../bin/web/providers/PlaywrightBrowserProvider.js";

const chrome = [process.env.DOWNCITY_TEST_CHROME, chromium.executablePath(),
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/chromium", "/usr/bin/google-chrome"]
  .find(path => path && existsSync(path));

test("同一真实 CDP 端点按调用方隔离 Cookie、localStorage 与 HTTP 缓存", {
  skip: chrome ? false : "Set DOWNCITY_TEST_CHROME to a local Chromium executable", timeout: 45000,
}, async t => {
  let hits = 0;
  const server = createServer((req, res) => {
    if (req.url === "/cache.js") {
      res.writeHead(200, { "Content-Type": "application/javascript", "Cache-Control": "private, max-age=600" });
      res.end(`window.cache_id = ${++hits};`);
      return;
    }
    // 同步脚本在 DOMContentLoaded 前完成读取。缓存脚本的 URL 始终相同。
    res.writeHead(200, { "Content-Type": "text/html", "Cache-Control": "no-store" });
    res.end(`<body><script src="/cache.js"></script><script>
      const owner = location.search.slice(1);
      const before = [document.cookie, localStorage.owner || '', window.cache_id];
      if (owner) { document.cookie = 'owner=' + owner; localStorage.owner = owner; }
      document.body.textContent = JSON.stringify(before);
    </script></body>`);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = `http://127.0.0.1:${server.address().port}/`;
  const profile = await mkdtemp(join(tmpdir(), "city-cdp-"));
  const providers = [];
  let browser;
  t.after(async () => {
    try {
      await Promise.allSettled(providers.map(provider => provider.dispose()));
      await browser?.close();
    } finally {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
      await rm(profile, { recursive: true, force: true });
    }
  });
  browser = await chromium.launchPersistentContext(profile, {
    executablePath: chrome, headless: true, timeout: 15000, args: ["--remote-debugging-port=0"],
  });
  const [port] = (await readFile(join(profile, "DevToolsActivePort"), "utf8")).split("\n");
  assert.match(port, /^\d+$/u);
  function provider() {
    const instance = new PlaywrightBrowserProvider({ cdp_url: `http://127.0.0.1:${port}` });
    providers.push(instance);
    return instance;
  }
  async function visit(instance, owner = "") {
    const observation = await instance.create_session({ url: url + "?" + owner });
    return JSON.parse(observation.text);
  }
  const original = await browser.newPage();
  await original.goto(url + "?original");
  const a = provider();
  const b = provider();
  assert.deepEqual(await visit(a, "ada"), ["", "", 2]);
  assert.deepEqual(await visit(b, "ben"), ["", "", 3]);
  assert.deepEqual(await visit(a), ["owner=ada", "ada", 2]);
  await a.dispose();
  assert.deepEqual(await visit(b), ["owner=ben", "ben", 3]);
  assert.deepEqual(await visit(provider()), ["", "", 4]);
  await original.goto(url);
  assert.deepEqual(JSON.parse(await original.locator("body").innerText()), ["owner=original", "original", 1]);
  assert.equal(hits, 4);
});
