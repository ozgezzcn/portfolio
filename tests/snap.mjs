// Visual self-check. Usage: node tests/snap.mjs <route: home|tr|work/kesfiyat|resume…> <outDir> [widths] [mode: chapters|steps]
// Saves screenshots per chapter (or uniform steps) and prints overflow + console errors.
import { chromium } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const [routeName = 'home', outDir = 'qa-artifacts/snap', widthsArg = '1440,390', mode = 'chapters'] = process.argv.slice(2);
const route = routeName === 'home' ? '/' : `/${routeName.replace(/^.*?([a-z].*)$/i, '$1')}/`.replace(/\/+$/, '/');
const widths = widthsArg.split(',').map(Number);
fs.mkdirSync(outDir, { recursive: true });
const base = process.env.BASE_URL ?? 'http://127.0.0.1:4500';
const browser = await chromium.launch({ args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
const slug = routeName.replace(/\W+/g, '-');
for (const w of widths) {
  const h = w >= 1024 ? 900 : w >= 700 ? 1024 : w <= 320 ? 640 : 844;
  const page = await browser.newPage({ viewport: { width: w, height: h } });
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`[${m.type()}] ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
  page.on('requestfailed', (r) => errors.push(`[requestfailed] ${r.url()}`));
  await page.goto(base + route, { waitUntil: 'networkidle' });
  await page.waitForTimeout(2200);
  const total = await page.evaluate(() => document.documentElement.scrollHeight);
  const overflow = await page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    return [...document.querySelectorAll('body *')].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && (r.right > vw + 1 || r.left < -1) && getComputedStyle(el).position !== 'fixed'; })
      .slice(0, 6).map((el) => `${el.tagName.toLowerCase()}.${String(el.className).split(' ')[0]} r=${Math.round(el.getBoundingClientRect().right)}`);
  });
  const stops = mode === 'chapters'
    ? await page.evaluate(() => {
        const out = [0];
        document.querySelectorAll('[data-chapter]').forEach((c, i) => {
          if (i === 0) return;
          const top = c.getBoundingClientRect().top + scrollY;
          out.push(top - 40);
          const hgt = c.getBoundingClientRect().height;
          for (let k = 1; k < Math.floor(hgt / innerHeight); k++) out.push(top + k * innerHeight * 0.95);
        });
        return out;
      })
    : Array.from({ length: 7 }, (_, i) => Math.round(((total - h) * i) / 6));
  let i = 0;
  for (const y of stops) {
    await page.evaluate((yy) => window.scrollTo({ top: yy, behavior: 'instant' }), y);
    await page.waitForTimeout(1100);
    await page.screenshot({ path: path.join(outDir, `${slug}-${w}-${String(i++).padStart(2, '0')}.png`) });
  }
  console.log(`${route} @${w}px: height=${total}px shots=${stops.length} overflow=${JSON.stringify(overflow)} errors=${errors.length}`);
  for (const e of errors.slice(0, 15)) console.log('   ', e);
  await page.close();
}
await browser.close();
