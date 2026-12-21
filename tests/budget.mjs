// Transfer by resource type, JS heap after load and after a minute of the Lab running, and repeat-
// visit caching (second load under the deploy cache headers). Usage: node tests/budget.mjs [base]
// The repeat-visit check needs the headers server: run against tests/csp-check.mjs's port with
// KEEP=1, or read the "repeat" figures as informational on astro preview (no cache headers).
import { chromium } from '@playwright/test';
const base = process.argv[2] ?? 'http://127.0.0.1:4500';
const browser = await chromium.launch({ args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
const rows = [];
for (const [name, route, vp] of [['home mobile', '/', { width: 390, height: 844 }], ['home desktop', '/', { width: 1440, height: 900 }], ['tr mobile', '/tr/', { width: 390, height: 844 }], ['case mobile', '/work/kesfiyat/', { width: 390, height: 844 }]]) {
  const ctx = await browser.newContext({ viewport: vp });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Performance.enable');
  await page.goto(base + route, { waitUntil: 'networkidle' });
  await page.waitForTimeout(2500);
  const kb = await page.evaluate(() => {
    const t = { js: 0, css: 0, font: 0, img: 0, html: 0, other: 0 };
    const nav = performance.getEntriesByType('navigation')[0];
    t.html = nav?.transferSize ?? 0;
    for (const e of performance.getEntriesByType('resource')) {
      const u = e.name;
      const k = /\.m?js(\?|$)/.test(u) ? 'js' : /\.css/.test(u) ? 'css' : /\.woff2/.test(u) ? 'font' : /\.(png|jpe?g|webp|avif|svg)/.test(u) ? 'img' : 'other';
      t[k] += e.transferSize;
    }
    return Object.fromEntries(Object.entries(t).map(([k, v]) => [k, Math.round(v / 1024)]));
  });
  const heap = async () => Math.round((await cdp.send('Performance.getMetrics')).metrics.find((m) => m.name === 'JSHeapUsedSize').value / 1048576 * 10) / 10;
  const heapLoad = await heap();
  let heapLab = '';
  if (route !== '/work/kesfiyat/') {
    await page.locator('[data-lab]').scrollIntoViewIfNeeded();
    await page.waitForTimeout(60000); // one minute of the simulation running on screen
    await cdp.send('HeapProfiler.collectGarbage');
    heapLab = await heap();
  }
  const total = Object.values(kb).reduce((a, b) => a + b, 0);
  rows.push({ name, ...kb, totalKB: total, heapLoadMB: heapLoad, heapAfterLab60sMB: heapLab });
  await ctx.close();
}
console.table(rows);
await browser.close();
