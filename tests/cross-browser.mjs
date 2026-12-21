// Cross-engine smoke check (Chromium, Firefox, WebKit) against the production preview.
// Per engine and viewport: console/page errors, failed requests, horizontal overflow, the Lab controls,
// the architecture selection, the menu, and one screenshot per key view.
// Usage: node tests/cross-browser.mjs [base=http://127.0.0.1:4500] [outDir=qa-artifacts/cross-browser]
import { chromium, firefox, webkit } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const [base = 'http://127.0.0.1:4500', outDir = 'qa-artifacts/cross-browser'] = process.argv.slice(2);
fs.mkdirSync(outDir, { recursive: true });
const engines = { chromium, firefox, webkit };
const vps = { d: { viewport: { width: 1440, height: 900 } }, m: { viewport: { width: 390, height: 844 }, hasTouch: true } };
const rows = [];
for (const [name, engine] of Object.entries(engines)) {
  let browser;
  try { browser = await engine.launch(); } catch (e) { rows.push({ engine: name, error: 'launch failed: ' + e.message.split('\n')[0] }); continue; }
  for (const [vk, vp] of Object.entries(vps)) {
    // Firefox does not support isMobile; touch + width is enough for layout checks.
    const ctx = await browser.newContext(vp);
    const page = await ctx.newPage();
    const errors = [];
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 160)); });
    page.on('pageerror', (e) => errors.push('pageerror: ' + e.message.slice(0, 160)));
    page.on('requestfailed', (r) => errors.push('requestfailed: ' + r.url()));
    const row = { engine: name, vp: vk, errors, checks: {} };
    for (const route of ['/', '/tr/', '/work/kesfiyat/', '/tr/work/event-driven-alert-processing/']) {
      await page.goto(base + route, { waitUntil: 'load' });
      await page.waitForTimeout(1200);
      const of = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      row.checks[`overflow ${route}`] = of;
    }
    await page.goto(base + '/', { waitUntil: 'load' });
    await page.waitForTimeout(2500);
    await page.screenshot({ path: path.join(outDir, `${name}-${vk}-hero.png`) });
    // Architecture: select a node.
    // Scroll in steps like a reader (a single programmatic jump past never-rendered content-visibility
    // blocks leaves WebKit's scrollIntoView without a target; keyboard focus is checked separately).
    for (let i = 0; i < 40; i++) {
      const done = await page.evaluate(() => { const m = document.querySelector('.map'); const end = (m?.getBoundingClientRect().top ?? 0) + scrollY - 90; scrollTo(0, Math.min(end, scrollY + innerHeight * 0.6)); return scrollY >= end - 2; });
      await page.waitForTimeout(120);
      if (done) break;
    }
    await page.waitForTimeout(1500);
    // Playwright's own scroll-before-click never settles under scroll-behavior: smooth in WebKit; a reader's
    // scroll is unaffected, so the harness turns smoothing off for its own clicks.
    await page.addStyleTag({ content: 'html{scroll-behavior:auto!important}' });
    const node = page.locator('[data-arch-node]').nth(5);
    try { await node.click({ timeout: 4000 }); row.checks.archSelect = await node.getAttribute('aria-pressed'); } catch { row.checks.archSelect = 'not clickable'; }
    // Keyboard: focusing another node from the top of the page must bring it into view and select on Enter.
    await page.evaluate(() => scrollTo(0, 0)); await page.waitForTimeout(400);
    await page.evaluate(() => (document.querySelectorAll('[data-arch-node]')[2]).focus());
    await page.keyboard.press('Enter'); await page.waitForTimeout(600);
    row.checks.archKeyboard = await page.evaluate(() => { const n = document.querySelectorAll('[data-arch-node]')[2]; const r = n.getBoundingClientRect(); return n.getAttribute('aria-pressed') + (r.top >= 0 && r.bottom <= innerHeight ? ' in view' : ' OUT of view'); });
    await page.screenshot({ path: path.join(outDir, `${name}-${vk}-architecture.png`) });
    // Lab: stop worker → failover; malformed → DLQ; invariant.
    await page.locator('[data-lab]').scrollIntoViewIfNeeded();
    try {
      await page.locator('[data-lab].lab--live').waitFor({ timeout: 10000 });
      // Bring each control on screen before tapping, as a reader would: in WebKit, Playwright's combined
      // scroll-and-click on an off-screen control intermittently loses the click.
      const tap = async (act) => { const b = page.locator(`[data-act="${act}"]`); await b.scrollIntoViewIfNeeded(); await page.waitForTimeout(300); await b.click(); };
      await tap('worker');
      await page.waitForFunction(() => /Failover/i.test(document.querySelector('[data-lab-live]')?.textContent ?? ''), null, { timeout: 10000 });
      await tap('poison');
      await page.waitForFunction(() => document.querySelector('[data-stat="dlq"]')?.textContent?.trim() === '1', null, { timeout: 25000 });
      row.checks.lab = 'failover+dlq ok, inv=' + (await page.locator('[data-stat="inv"]').textContent())?.trim();
    } catch (e) { row.checks.lab = 'FAILED: ' + e.message.split('\n')[0] + ' | state: ' + (await page.evaluate(() => [Math.round(scrollY), Math.round(document.querySelector('[data-lab]').getBoundingClientRect().top), document.querySelector('[data-lab-live]')?.textContent?.slice(0, 60), document.querySelector('[data-act="worker"]')?.getAttribute('aria-pressed'), document.querySelector('[data-act="worker"]')?.textContent?.trim().slice(0,30)].join(' / ')).catch(() => '?')); }
    await page.locator('[data-lab]').screenshot({ path: path.join(outDir, `${name}-${vk}-lab.png`) }).catch(() => {});
    if (vk === 'm') {
      await page.evaluate(() => scrollTo(0, 0));
      await page.locator('[data-menu] summary').click();
      await page.waitForTimeout(400);
      row.checks.menuOpen = await page.locator('[data-menu]').evaluate((d) => d.hasAttribute('open'));
      await page.screenshot({ path: path.join(outDir, `${name}-${vk}-menu.png`) });
    }
    rows.push(row);
    console.log(JSON.stringify(row));
    await ctx.close();
  }
  await browser.close();
}
fs.writeFileSync(path.join(outDir, 'summary.json'), JSON.stringify(rows, null, 2));
