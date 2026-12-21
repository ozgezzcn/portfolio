// Review videos (QA only). Usage: node tests/review/videos.mjs <outDir> <tmpDir>
// 1) full-page scroll, desktop and mobile; 2) Engineering Lab interaction with a visible cursor and captions.
// Cursor and captions are injected into the recording page only; the production build is untouched.
import { chromium } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const [outDir, tmpDir] = process.argv.slice(2);
fs.mkdirSync(outDir, { recursive: true });
const BASE = 'http://127.0.0.1:4500';
const PREFIX = process.env.PREFIX ?? 'Aplus';
const browser = await chromium.launch({ args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });

async function record(name, opts, fn) {
  const ctx = await browser.newContext({ ...opts, recordVideo: { dir: tmpDir, size: opts.viewport } });
  const page = await ctx.newPage();
  await fn(page);
  const video = page.video();
  await ctx.close();
  await video.saveAs(path.join(outDir, name));
  await video.delete();
  console.log('video', name);
}

// Smooth in-page scroll that pauses at each chapter and at every featured project. Stops are read live
// each frame: off-screen chapters only reach their real height once rendered (content-visibility).
async function scrollThrough(page, speed) {
  await page.goto(BASE + '/', { waitUntil: 'networkidle' });
  await page.waitForTimeout(3000);
  await page.evaluate((pxPerSec) => new Promise((done) => {
    const head = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 64;
    const targets = [...document.querySelectorAll('[data-chapter]:not(:first-child), .map, .films > *, .study-lead, .studies')];
    const passed = new Set();
    let y = 0, last = performance.now(), hold = 0;
    const step = (now) => {
      const dt = Math.min(0.05, (now - last) / 1000); last = now;
      const max = document.documentElement.scrollHeight - innerHeight;
      if (hold > 0) hold -= dt;
      else {
        const next = Math.min(max, y + pxPerSec * dt);
        const stop = targets.find((t) => !passed.has(t) && t.getBoundingClientRect().top + scrollY - head <= next);
        if (stop) { passed.add(stop); y = Math.max(y, stop.getBoundingClientRect().top + scrollY - head); hold = stop.matches('[data-chapter]') ? 1.1 : stop.matches('.map') ? 2.4 : 1.6; } else y = next;
        window.scrollTo(0, y);
      }
      if (y >= max - 1 && hold <= 0) { setTimeout(done, 1500); return; }
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }), speed);
}

if (!process.env.LAB_ONLY) await record(`${PREFIX}-scroll-desktop-1440.webm`, { viewport: { width: 1440, height: 900 } }, (p) => scrollThrough(p, 520));
if (!process.env.LAB_ONLY) await record(`${PREFIX}-scroll-mobile-390.webm`, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }, (p) => scrollThrough(p, 480));

if (!process.env.SCROLL_ONLY) await record(`${PREFIX}-lab-interaction.webm`, { viewport: { width: 1440, height: 900 } }, async (page) => {
  await page.goto(BASE + '/', { waitUntil: 'networkidle' });
  await page.waitForTimeout(1500);
  await page.addStyleTag({ content: `
    #qa-cursor{position:fixed;z-index:9999;width:22px;height:22px;margin:-11px 0 0 -11px;border-radius:50%;border:2px solid #fff;background:rgba(255,255,255,.18);pointer-events:none;transition:transform .12s}
    #qa-cursor.down{transform:scale(.7);background:rgba(232,184,107,.6)}
    #qa-cap{pointer-events:none;position:fixed;z-index:9998;left:50%;top:76px;transform:translateX(-50%);max-width:1100px;padding:14px 22px;border-radius:8px;background:rgba(8,9,13,.94);border:1px solid #e8b86b;color:#f3eee4;font:500 19px/1.4 "Segoe UI",sans-serif;box-shadow:0 10px 40px rgba(0,0,0,.6)}
    #qa-cap b{color:#e8b86b;font-weight:600;margin-right:8px}` });
  await page.evaluate(() => {
    const c = document.createElement('div'); c.id = 'qa-cursor'; document.body.append(c);
    const cap = document.createElement('div'); cap.id = 'qa-cap'; cap.hidden = true; document.body.append(cap);
    addEventListener('mousemove', (e) => { c.style.left = e.clientX + 'px'; c.style.top = e.clientY + 'px'; });
    addEventListener('mousedown', () => c.classList.add('down'));
    addEventListener('mouseup', () => c.classList.remove('down'));
  });
  const caption = (step, text) => page.evaluate(([s, t]) => { const el = document.getElementById('qa-cap'); el.hidden = false; el.innerHTML = `<b>${s}</b>${t}`; }, [step, text]);
  const click = async (sel) => {
    const box = await page.locator(sel).boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 25 });
    await page.waitForTimeout(250);
    await page.locator(sel).click({ position: { x: box.width / 2, y: box.height / 2 } });
  };
  await page.mouse.move(720, 450);
  // Bring the panel in with a smooth scroll.
  await page.evaluate(() => new Promise((r) => {
    const el = document.querySelector('[data-lab]');
    window.scrollTo({ top: el.getBoundingClientRect().top + scrollY - 156, behavior: 'smooth' });
    setTimeout(r, 1800);
  }));
  // Settle: chapters rendered during the scroll can change the target position.
  for (let k = 0; k < 3; k++) {
    await page.evaluate(() => { const el = document.querySelector('[data-lab]'); const d = el.getBoundingClientRect().top - 156; if (Math.abs(d) > 2) window.scrollBy({ top: d, behavior: 'smooth' }); });
    await page.waitForTimeout(700);
  }
  await page.waitForSelector('[data-lab].lab--live');
  await caption('Engineering Lab', 'Browser simulation, synthetic data: events flow from collectors through queue partitions to 3 workers, then correlation, index and dashboards.');
  await page.waitForTimeout(4000);

  await caption('1 · Worker failure', 'Stopping worker 2 while it holds in-flight events.');
  await click('[data-act="worker"]');
  await page.locator('[data-act="worker"][aria-pressed="true"]').waitFor();
  await page.waitForTimeout(1200);
  await caption('2 · Retry and failover', 'Unacknowledged events are redelivered after the ack wait; partition 2 fails over to worker 3.');
  await page.waitForFunction(() => /Failover|Yük devri/i.test(document.querySelector('[data-lab-live]')?.textContent ?? ''), null, { timeout: 15000 }).catch(() => console.log('no failover text'));
  await page.waitForTimeout(3500);

  await caption('3 · Poison event', 'A malformed event fails on every delivery: retried up to the delivery limit…');
  await click('[data-act="poison"]');
  await page.locator('[data-stat="dlq"]').filter({ hasText: '1' }).waitFor({ timeout: 25000 });
  await caption('4 · Dead-letter queue', '…then parked in the DLQ. Invariant counter: 0 lost / 0 duplicated.');
  await page.waitForTimeout(4000);

  await caption('5 · Recovery', 'Worker 2 restarts and rejoins the group.');
  await click('[data-act="worker"]');
  await page.waitForTimeout(3500);

  await caption('6 · Burst and correlation', 'An injected burst raises the event rate and queue depth (telemetry, right); correlation rules turn related events into alerts.');
  await click('[data-act="burst"]');
  await page.waitForTimeout(6500);
  await caption('Note', 'All values in this panel are simulated in the browser; the measured PoC results are shown separately below it.');
  await page.waitForTimeout(3000);
});
await browser.close();
