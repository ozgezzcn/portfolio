// Runtime smoothness: scrolls each route top→bottom (native scroll, driven in-page) and reports
// main-thread frame intervals (p50/p95, % over 20 ms), long tasks (count/total ms) and JS transferred.
// Runs at 1440×900 unthrottled and 390×844 with 4× CPU throttling. Usage: node tests/perf.mjs <base> [routes=/,/tr/]
import { chromium } from '@playwright/test';
const [base = 'http://127.0.0.1:4500', list = '/,/tr/'] = process.argv.slice(2);
const browser = await chromium.launch({ args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
const rows = [];
for (const c of list.split(',')) {
  for (const [label, vp, cpu] of [['desktop', { viewport: { width: 1440, height: 900 } }, 1], ['mobile 4x CPU', { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, 4]]) {
    const ctx = await browser.newContext(vp);
    const page = await ctx.newPage();
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
    let js = 0;
    page.on('response', async (r) => { if (/\.(m?js)(\?|$)/.test(r.url())) { const h = await r.headerValue('content-length'); js += Number(h ?? 0) || (await r.body().catch(() => Buffer.alloc(0))).length; } });
    await page.addInitScript(() => {
      window.__lt = [];
      new PerformanceObserver((l) => l.getEntries().forEach((e) => window.__lt.push([e.startTime, e.duration]))).observe({ type: 'longtask', buffered: true });
    });
    await page.goto(`${base}${c}`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(2500);
    const r = await page.evaluate(() => new Promise((done) => {
      const max = document.documentElement.scrollHeight - innerHeight, frames = [];
      let last = performance.now(); const t0 = last; const dur = 12000;
      const step = (now) => { frames.push(now - last); last = now; const k = Math.min(1, (now - t0) / dur); scrollTo(0, max * k); if (k < 1) requestAnimationFrame(step); else done(frames); };
      requestAnimationFrame(step);
    }));
    const lt = await page.evaluate(() => window.__lt);
    const s = [...r].sort((a, b) => a - b);
    const q = (p) => s[Math.floor(p * (s.length - 1))].toFixed(1);
    rows.push({ route: c, run: label, frames: s.length, p50: q(0.5), p95: q(0.95), over20: `${((s.filter((x) => x > 20).length / s.length) * 100).toFixed(1)}%`, longTasks: lt.length, longTaskMs: Math.round(lt.reduce((a, [, d]) => a + d, 0)), jsKB: Math.round(js / 1024) });
    console.log(JSON.stringify(rows.at(-1)));
    await ctx.close();
  }
}
await browser.close();
