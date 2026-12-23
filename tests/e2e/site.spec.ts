import fs from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import sharp from 'sharp';

const SHOTS = 'qa-artifacts/screenshots';

/**
 * Full-page capture for review only. Production skips layout/paint of off-screen chapters
 * (content-visibility) and reveals content on intersection; a full-page screenshot never scrolls,
 * so both would show as empty bands. Override them in this page only, then capture.
 */
async function fullPageShot(page: Page, file: string, scripted = true) {
  // Without JavaScript there are no reveals and page scripts cannot run; capture as is.
  if (!scripted) { await page.screenshot({ path: file, fullPage: true }); return; }
  await page.addStyleTag({ content: '.chapter{content-visibility:visible!important}[data-reveal],[data-reveal-lines]{opacity:1!important;transform:none!important;clip-path:none!important;transition:none!important}' });
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  // Chromium repeats content in single captures taller than ~16k px: capture in segments and stitch.
  const { width, height } = await page.evaluate(() => ({ width: document.documentElement.clientWidth, height: document.documentElement.scrollHeight }));
  const SEG = 4000;
  const parts: { input: Buffer; top: number; left: number }[] = [];
  for (let y = 0; y < height; y += SEG) {
    parts.push({ input: await page.screenshot({ fullPage: true, clip: { x: 0, y, width, height: Math.min(SEG, height - y) } }), top: y, left: 0 });
  }
  await sharp({ create: { width, height, channels: 3, background: '#000' } }).composite(parts).png().toFile(file);
}
const WIDTHS = [1440, 1024, 768, 390, 320];
const heightFor = (w: number) => (w >= 1024 ? 900 : w >= 700 ? 1024 : w <= 320 ? 640 : 844);

function watch(page: Page) {
  const problems: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('requestfailed', (r) => problems.push(`failed: ${r.url()}`));
  page.on('response', (r) => { if (r.status() >= 400 && !r.url().includes('favicon')) problems.push(`${r.status()}: ${r.url()}`); });
  return problems;
}

async function overflowOffenders(page: Page) {
  return page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const fixedAncestor = (el: Element | null): boolean => { for (let e = el; e; e = e.parentElement) if (getComputedStyle(e).position === 'fixed') return true; return false; };
    return [...document.querySelectorAll('main *, header *')]
      .filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && (r.right > vw + 1 || r.left < -1) && !fixedAncestor(el); })
      .slice(0, 5).map((el) => `${el.tagName}.${String(el.className).split(' ')[0]}`);
  });
}

for (const locale of ['en', 'tr'] as const) {
  const path = locale === 'en' ? '/' : '/tr/';
  for (const w of WIDTHS) {
    test(`home ${locale} @${w}: renders cleanly without overflow or errors`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: heightFor(w) });
      const problems = watch(page);
      await page.goto(path, { waitUntil: 'networkidle' });
      await expect(page.locator('html')).toHaveAttribute('lang', locale);
      await expect(page.locator('h1')).toHaveCount(1);
      await page.waitForTimeout(1500);
      fs.mkdirSync(SHOTS, { recursive: true });
      await page.screenshot({ path: `${SHOTS}/home-${locale}-${w}-first.png` });
      // Scroll through once so lazy modules (core, lab) boot, then capture the full page.
      const total = await page.evaluate(() => document.documentElement.scrollHeight);
      for (let y = 0; y < total; y += heightFor(w) * 0.8) { await page.evaluate((yy) => scrollTo(0, yy), y); await page.waitForTimeout(120); }
      await page.evaluate(() => document.querySelectorAll('[data-reveal],[data-reveal-lines]').forEach((e) => e.classList.add('is-in')));
      expect(await overflowOffenders(page)).toEqual([]);
      if (locale === 'en' || w === 390) await fullPageShot(page, `${SHOTS}/home-${locale}-${w}-full.png`);
      expect(problems).toEqual([]);
    });
  }
}

test('desktop nav marks the current chapter and scrolls to it', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/', { waitUntil: 'networkidle' });
  await page.locator('.nav a[data-nav="lab"]').click();
  await expect(page.locator('.nav a[data-nav="lab"]')).toHaveAttribute('aria-current', 'location', { timeout: 5000 });
  await expect.poll(() => page.locator('#lab').evaluate((el) => Math.abs(el.getBoundingClientRect().top)), { timeout: 8000 }).toBeLessThan(120);
});

test('mobile menu shows chapter names with hints and closes after navigation', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/', { waitUntil: 'networkidle' });
  await expect(page.locator('[data-now-label]')).toHaveText('Signal');
  await page.locator('.menu__btn').click();
  const items = page.locator('.menu__list a');
  await expect(items).toHaveCount(7);
  await expect(items.nth(2)).toContainText('Experience');
  await expect(items.nth(2)).toContainText('Karmasis and Aras Elektrik');
  await page.screenshot({ path: `${SHOTS}/menu-390-open.png` });
  await items.nth(4).click();
  await expect(page.locator('[data-menu]')).not.toHaveAttribute('open', '');
  await expect(page.locator('[data-now-label]')).toHaveText('Work', { timeout: 5000 });
});

test('language switch keeps the page and translates it', async ({ page }) => {
  await page.goto('/work/walio/', { waitUntil: 'networkidle' });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.locator('.tools .lang').click();
  await expect(page).toHaveURL(/\/tr\/work\/walio\/$/);
  await expect(page.locator('html')).toHaveAttribute('lang', 'tr');
  await expect(page.locator('h1')).toHaveText('Walio');
  await expect(page.locator('.case__tag')).toHaveText('Bu ay daha ne kadar harcayabilirim?');
});

test('lab: worker failure, failover and dead-letter queue are observable and accounted for', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#lab', { waitUntil: 'networkidle' });
  const lab = page.locator('[data-lab]');
  await lab.scrollIntoViewIfNeeded();
  await expect(lab).toHaveClass(/lab--live/, { timeout: 8000 });
  await expect(page.locator('.badge--sim')).toContainText('synthetic data');
  await page.locator('[data-act="worker"]').click();
  await expect(page.locator('[data-act="worker"]')).toHaveText('Restart worker 2');
  await expect(page.locator('[data-lab-live]')).toContainText('Worker 2 stopped');
  await expect(page.locator('[data-lab-live]')).toContainText('Failover complete', { timeout: 8000 });
  await page.locator('[data-act="poison"]').click();
  await expect(page.locator('[data-stat="dlq"]')).toHaveText('1', { timeout: 20000 });
  await expect(page.locator('[data-stat="inv"]')).toHaveText('0 / 0');
  await page.locator('[data-stage-btn]').nth(2).press('ArrowRight');
  await expect(page.locator('[data-stage-btn]').nth(3)).toHaveAttribute('aria-pressed', 'true');
  await lab.screenshot({ path: `${SHOTS}/lab-1440-failover.png` });
});

test('architecture components are buttons that focus the scene', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#architecture', { waitUntil: 'networkidle' });
  const btn = page.locator('[data-arch-node="5"]');
  await btn.click();
  await expect(btn).toHaveAttribute('aria-pressed', 'true');
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${SHOTS}/architecture-1440-focus.png` });
});

test('resume downloads exist, are PDFs and pages link to them', async ({ page, request }) => {
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  for (const [sel, href] of [['.hero__cta a[download]', '/resume/Ozgenur-Ozcan-Resume-EN.pdf']] as const) {
    await expect(page.locator(sel)).toHaveAttribute('href', href);
  }
  for (const f of ['/resume/Ozgenur-Ozcan-Resume-EN.pdf', '/resume/Ozgenur-Ozcan-CV-TR.pdf']) {
    const r = await request.get(f);
    expect(r.status()).toBe(200);
    expect((await r.body()).subarray(0, 4).toString()).toBe('%PDF');
  }
});

test('every case study renders in both languages', async ({ page }) => {
  const slugs = ['telemgrid', 'kesfiyat', 'walio', 'kelmino', 'event-driven-alert-processing', 'hybrid-cloud-ui-architecture', 'mini-kibana', 'siem-frontend'];
  for (const prefix of ['', '/tr']) {
    for (const s of slugs) {
      const problems = watch(page);
      const res = await page.goto(`${prefix}/work/${s}/`, { waitUntil: 'networkidle' });
      expect(res?.status()).toBe(200);
      await expect(page.locator('h1')).toHaveCount(1);
      expect(problems).toEqual([]);
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/work/kesfiyat/', { waitUntil: 'networkidle' });
  await fullPageShot(page, `${SHOTS}/case-kesfiyat-1440-full.png`);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/work/event-driven-alert-processing/', { waitUntil: 'networkidle' });
  await fullPageShot(page, `${SHOTS}/case-nats-390-full.png`);
});

test('TelemGrid case study: video, captions, screens, showcase link and language switch', async ({ page, request }) => {
  for (const [prefix, lang] of [['', 'en'], ['/tr', 'tr']] as const) {
    const problems = watch(page);
    await page.goto(`${prefix}/work/telemgrid/`, { waitUntil: 'networkidle' });
    await expect(page.locator('h1')).toHaveText('TelemGrid');
    const video = page.locator('#demo video');
    await expect(video).toHaveAttribute('preload', 'none');
    const src = await video.locator('source').getAttribute('src');
    const head = await request.get(src!, { headers: { Range: 'bytes=0-3' } });
    expect([200, 206]).toContain(head.status());
    expect((await head.body()).subarray(0, 4).toString('hex')).toBe('1a45dfa3'); // WebM/EBML magic
    const track = video.locator('track');
    await expect(track).toHaveAttribute('srclang', lang);
    expect((await (await request.get((await track.getAttribute('src'))!)).text()).startsWith('WEBVTT')).toBe(true);
    // Every image on the page has loaded (no broken screenshot, poster or diagram).
    await page.evaluate(() => Promise.all([...document.images].map((i) => { i.loading = 'eager'; return i.decode().catch(() => undefined); })));
    const broken = await page.evaluate(() => [...document.images].filter((i) => !i.complete || i.naturalWidth === 0).map((i) => i.currentSrc || i.src));
    expect(broken).toEqual([]);
    expect(await page.locator('.case__grid li').count()).toBe(9);
    await expect(page.locator('a[href="https://github.com/ozgezzcn/telemgrid-showcase"]').first()).toBeVisible();
    await expect(page.locator('a[href*="github.com/ozgezzcn/telemgrid"]:not([href$="-showcase"])')).toHaveCount(0);
    await expect(page.locator('a[href="#demo"]').first()).toBeVisible();
    expect(problems).toEqual([]);
  }
  // Home: the featured platform leads Selected Work and links to the case study and the demo anchor.
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('#work-featured')).toBeVisible();
  await expect(page.locator('#p-telemgrid')).toHaveText('TelemGrid');
  await expect(page.locator('#work a[href="/work/telemgrid/#demo"]')).toHaveCount(1);
  await expect(page.locator('#work a[href="/work/telemgrid/"]')).toHaveCount(1);
  // Language switch keeps the case study.
  await page.goto('/work/telemgrid/', { waitUntil: 'domcontentloaded' });
  await page.locator('a[hreflang="tr"]').first().click();
  await expect(page).toHaveURL(/\/tr\/work\/telemgrid\/$/);
  for (const w of [1440, 390]) {
    await page.setViewportSize({ width: w, height: heightFor(w) });
    await page.goto('/work/telemgrid/', { waitUntil: 'networkidle' });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    await fullPageShot(page, `${SHOTS}/case-telemgrid-${w}-full.png`);
  }
});

for (const route of ['/', '/tr/', '/work/kesfiyat/', '/tr/work/event-driven-alert-processing/', '/work/telemgrid/', '/tr/work/telemgrid/', '/resume/']) {
  for (const w of [1440, 390]) {
    test(`axe ${route} @${w}`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.setViewportSize({ width: w, height: heightFor(w) });
      await page.goto(route, { waitUntil: 'networkidle' });
      await page.evaluate(() => document.querySelectorAll('[data-reveal],[data-reveal-lines]').forEach((e) => e.classList.add('is-in')));
      // Evaluate the real layout: off-screen chapters otherwise sit at estimated sizes (content-visibility),
      // which makes axe pair text with backgrounds from other chapters. QA-only; production keeps the optimisation.
      await page.addStyleTag({ content: '.chapter{content-visibility:visible!important}' });
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']).analyze();
      const summary = results.violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`);
      expect(summary).toEqual([]);
    });
  }
}

test('keyboard: skip link appears and moves focus to content', async ({ page }) => {
  await page.goto('/', { waitUntil: 'networkidle' });
  await page.keyboard.press('Tab');
  const skip = page.locator('.skip');
  await expect(skip).toBeFocused();
  const box = await skip.boundingBox();
  expect(box && box.y).toBeGreaterThanOrEqual(0);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#content$/);
  await expect(page.locator('main')).toBeFocused();
});

test('reduced motion: content is fully visible and the page still works', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/', { waitUntil: 'networkidle' });
  await page.locator('#work').scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  const hidden = await page.evaluate(() => [...document.querySelectorAll('[data-reveal],[data-reveal-lines]')].filter((e) => getComputedStyle(e).opacity !== '1').length);
  expect(hidden).toBe(0);
  await page.screenshot({ path: `${SHOTS}/reduced-motion-work-1440.png` });
});

test('no JavaScript: every chapter is readable', async ({ browser }) => {
  const ctx = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  await page.goto('/', { waitUntil: 'load' });
  for (const id of ['signal', 'architecture', 'experience', 'lab', 'work', 'approach', 'contact']) {
    const h = page.locator(`#${id} h1, #${id} h2`).first();
    await expect(h).toBeVisible();
    expect(await h.evaluate((e) => getComputedStyle(e).opacity)).toBe('1');
  }
  await expect(page.locator('.stage-nojs').first()).toBeVisible();
  await fullPageShot(page, `${SHOTS}/no-js-390-full.png`, false);
  await ctx.close();
});

for (const w of [1440, 390]) {
  test(`scroll recording @${w}`, async ({ browser }) => {
    const h = heightFor(w);
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, recordVideo: { dir: 'qa-artifacts/videos/raw', size: { width: w === 1440 ? 1280 : 390, height: w === 1440 ? 800 : 844 } } });
    const page = await ctx.newPage();
    await page.goto('/', { waitUntil: 'networkidle' });
    await page.waitForTimeout(2500);
    const total = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
    test.setTimeout(150_000);
    // Continuous in-page scroll at a reading pace (~420 px/s), recorded as one take.
    await page.evaluate((max) => new Promise<void>((done) => {
      const start = performance.now();
      const tick = (now: number) => { const y = ((now - start) / 1000) * 420; scrollTo(0, Math.min(y, max)); if (y < max) requestAnimationFrame(tick); else done(); };
      requestAnimationFrame(tick);
    }), total);
    await page.waitForTimeout(1500);
    const video = page.video();
    await ctx.close();
    fs.mkdirSync('qa-artifacts/videos', { recursive: true });
    if (video) fs.copyFileSync(await video.path(), `qa-artifacts/videos/site-${w}.webm`);
  });
}

test('rapid anchor jumps settle on the last target, back/forward restore the chapter', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/', { waitUntil: 'networkidle' });
  // Three quick jumps: earlier jumps must not pull the page back once scrolling ends.
  for (const id of ['lab', 'architecture', 'work']) await page.locator(`.nav a[href$="#${id}"]`).click();
  await page.waitForTimeout(2500);
  const top = await page.evaluate(() => document.getElementById('work')!.getBoundingClientRect().top);
  expect(Math.abs(top - 76)).toBeLessThan(12);
  await expect(page.locator('[data-now-label]')).toHaveText(/Work/);
  await page.goBack(); await page.waitForTimeout(1200);
  expect(page.url()).toMatch(/#architecture$/);
  await page.goForward(); await page.waitForTimeout(1200);
  expect(page.url()).toMatch(/#work$/);
});

test('SEO: unique titles, canonical/hreflang pairs, Open Graph, JSON-LD, sitemap and robots', async ({ page, request }) => {
  const sitemap = await (await request.get('/sitemap.xml')).text();
  const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]!).pathname);
  expect(locs.length).toBe(18); // EN/TR home + 8 case studies × 2
  expect(await (await request.get('/robots.txt')).text()).toMatch(/Sitemap: .*\/sitemap\.xml/);
  const titles = new Set<string>();
  for (const path of locs) {
    await page.goto(path);
    const head = await page.evaluate(() => ({
      title: document.title,
      desc: document.querySelector('meta[name="description"]')?.getAttribute('content') ?? '',
      canonical: document.querySelector('link[rel="canonical"]')?.getAttribute('href') ?? '',
      alternates: [...document.querySelectorAll('link[rel="alternate"][hreflang]')].map((l) => l.getAttribute('hreflang')),
      og: ['og:title', 'og:description', 'og:url', 'og:image', 'og:locale'].map((p) => document.querySelector(`meta[property="${p}"]`)?.getAttribute('content') ?? ''),
      robots: document.querySelector('meta[name="robots"]')?.getAttribute('content') ?? '',
      ld: [...document.querySelectorAll('script[type="application/ld+json"]')].map((s) => s.textContent ?? ''),
      h1: document.querySelectorAll('h1').length,
    }));
    expect(head.robots, path).not.toMatch(/noindex/);
    expect(new URL(head.canonical).pathname, path).toBe(path);
    expect(head.alternates.sort(), path).toEqual(['en', 'tr', 'x-default']);
    expect(head.og.every(Boolean), path).toBe(true);
    expect(head.desc.length, path).toBeGreaterThan(50);
    expect(head.h1, path).toBe(1);
    for (const ld of head.ld) expect(() => JSON.parse(ld), path).not.toThrow();
    titles.add(head.title);
  }
  expect(titles.size).toBe(locs.length);
  const og = await request.get('/og/og-en.png');
  expect(og.headers()['content-type']).toContain('image/png');
  expect((await request.get('/apple-touch-icon.png')).ok()).toBe(true);
});

test('404: unknown paths get the not-found page, noindex, with a way home', async ({ page }) => {
  const res = await page.goto('/does-not-exist/');
  expect(res?.status()).toBe(404);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
  await expect(page.getByRole('link', { name: 'Home' })).toHaveAttribute('href', '/');
});

test('no WebGL: static drawing replaces the scene, content, navigation and CV stay usable', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.addInitScript(() => {
    const get = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
      return /webgl/.test(type) ? null : get.apply(this, [type, ...rest] as Parameters<typeof get>);
    } as typeof get;
    // Force the main-thread path too: no OffscreenCanvas transfer.
    Object.defineProperty(HTMLCanvasElement.prototype, 'transferControlToOffscreen', { value: undefined });
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/', { waitUntil: 'networkidle' });
  await page.waitForTimeout(1500);
  await expect(page.locator('html')).not.toHaveClass(/has-core/);
  await expect(page.locator('.arch__fallback')).toBeVisible();
  await page.locator('.nav a[href$="#experience"]').click();
  await expect(page.locator('[data-now-label]')).toHaveText(/Experience/, { timeout: 5000 });
  await page.locator('[data-arch-node]').nth(3).click();
  await expect(page.locator('[data-arch-node]').nth(3)).toHaveAttribute('aria-pressed', 'true');
  const pdf = await page.request.get((await page.locator('.hero__cta a[download]').getAttribute('href'))!);
  expect(pdf.headers()['content-type']).toContain('pdf');
  expect(errors).toEqual([]);
});
