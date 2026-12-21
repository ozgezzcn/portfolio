// Review captures (QA only, no production code involved).
// Usage: node tests/review/capture.mjs <rawDir>
// Viewport screenshots per scene of the production preview (:4500).
import { chromium } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const [rawDir] = process.argv.slice(2);
fs.mkdirSync(rawDir, { recursive: true });
const P = 'http://127.0.0.1:4500';
const GPU = ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'];
const VP = {
  d: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 },
  m: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
};

// [file, url, viewport, selector|null, offset from top, extra action]
const shots = [
  // A+ scenes
  ['p-signal', P + '/', 'd', null], ['p-signal', P + '/', 'm', null],
  ['p-explode', P + '/', 'd', '.arch__explode', 40], ['p-explode', P + '/', 'm', '.arch__explode', 70],
  ['p-architecture', P + '/', 'd', '.map', 76], ['p-architecture', P + '/', 'm', '.map', 64],
  ['p-experience', P + '/', 'd', '#experience', 40], ['p-experience', P + '/', 'm', '#experience', 70],
  ['p-lab', P + '/', 'd', '[data-lab]', 84], ['p-lab', P + '/', 'm', '[data-lab]', 76],
  ['p-work', P + '/', 'd', '.films > :nth-child(1)', 76], ['p-work', P + '/', 'm', '.films > :nth-child(1)', 64],
  ['p-approach', P + '/', 'd', '#approach', 40], ['p-approach', P + '/', 'm', '#approach', 70],
  ['p-contact', P + '/', 'd', '#contact', 40], ['p-contact', P + '/', 'm', '#contact', 70],
  // Selected Work and case studies
  ['p-film2', P + '/', 'd', '.films > :nth-child(2)', 76], ['p-film3', P + '/', 'm', '.films > :nth-child(3)', 64],
  ['p-study', P + '/', 'd', '.study-lead', 90], ['p-studies', P + '/', 'm', '.studies', 64],
  ['p-case-kesfiyat', P + '/work/kesfiyat/', 'd', null], ['p-case-kesfiyat-shots', P + '/work/kesfiyat/', 'm', '.case__stage', 64],
  ['p-case-nats', P + '/work/event-driven-alert-processing/', 'd', '.case__diagram', 90], ['p-case-nats-sheet', P + '/work/event-driven-alert-processing/', 'm', '.case__sheet', 64],
  // Turkish
  ['tr-signal', P + '/tr/', 'd', null], ['tr-signal', P + '/tr/', 'm', null],
  ['tr-architecture', P + '/tr/', 'd', '.map', 76], ['tr-menu', P + '/tr/', 'm', null, 0, 'menu'],
  ['tr-experience', P + '/tr/', 'd', '#experience', 40], ['tr-lab', P + '/tr/', 'm', '[data-lab]', 76],
  ['tr-case-walio', P + '/tr/work/walio/', 'd', null], ['tr-work', P + '/tr/', 'm', '.films > :nth-child(2)', 64],
];

const browser = await chromium.launch({ args: GPU });
const ctx = { d: await browser.newContext(VP.d), m: await browser.newContext(VP.m) };
const pages = {};
for (const [name, url, vp, sel, offset = 0, action] of shots) {
  const key = vp + url;
  let page = pages[key];
  if (!page) {
    page = pages[key] = await ctx[vp].newPage();
    await page.goto(url, { waitUntil: 'networkidle' });
    await page.waitForTimeout(2500);
  }
  // Settle on the target: estimated heights of not-yet-rendered chapters can shift it, so correct twice.
  for (let k = 0; k < 3; k++) {
    await page.evaluate(([s, o]) => {
      const el = s ? document.querySelector(s) : null;
      window.scrollTo({ top: el ? el.getBoundingClientRect().top + scrollY - o : 0, behavior: 'instant' });
    }, [sel, offset]);
    await page.waitForTimeout(350);
  }
  if (action === 'menu') { await page.locator('[data-menu] summary').click(); await page.waitForTimeout(500); }
  await page.waitForTimeout(1400);
  await page.screenshot({ path: path.join(rawDir, `${name}-${vp}.png`) });
  if (action === 'menu') await page.keyboard.press('Escape');
  console.log('shot', name, vp);
}
await browser.close();
