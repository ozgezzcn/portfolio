// Responsive sweep: horizontal overflow and overlapping text boxes per route and width (EN and TR).
// Full layout (content-visibility lifted, reveals shown, reduced motion) so every block is measured.
import { chromium } from '@playwright/test';
const base = process.env.BASE ?? 'http://127.0.0.1:4500';
const routes = ['/', '/tr/', '/work/kesfiyat/', '/tr/work/walio/', '/work/event-driven-alert-processing/', '/tr/work/event-driven-alert-processing/', '/resume/'];
const widths = [320, 360, 390, 430, 768, 1024, 1440, 1920];
const b = await chromium.launch();
let bad = 0;
for (const w of widths) {
  const ctx = await b.newContext({ viewport: { width: w, height: w < 700 ? 760 : 900 }, reducedMotion: 'reduce' });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  for (const r of routes) {
    await p.goto(base + r, { waitUntil: 'networkidle' });
    await p.addStyleTag({ content: '.chapter,.arch__map{content-visibility:visible!important}[data-reveal],[data-reveal-lines]{opacity:1!important;transform:none!important;clip-path:none!important}' });
    await p.waitForTimeout(300);
    const res = await p.evaluate(() => {
      const of = document.documentElement.scrollWidth - document.documentElement.clientWidth;
      const sel = 'h1,h2,h3,h4,p,li,dt,dd,a,button,summary,figcaption,label,.mono,.label,.eyebrow';
      const els = [...document.querySelectorAll(sel)].filter((e) => {
        if (e.closest('[aria-hidden="true"],header,.skip,svg,[hidden],dialog,details:not([open]) > :not(summary)')) return false;
        const s = getComputedStyle(e); const r = e.getBoundingClientRect();
        return s.visibility !== 'hidden' && +s.opacity > 0.05 && r.width > 2 && r.height > 2 && e.textContent.trim().length > 0;
      });
      const boxes = els.map((e) => { const rs = [...e.getClientRects()]; return { e, rs }; });
      const hits = [];
      for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
        const A = boxes[i], B = boxes[j];
        if (A.e.contains(B.e) || B.e.contains(A.e)) continue;
        let ov = 0;
        for (const a of A.rs) for (const c of B.rs) ov = Math.max(ov, Math.min(a.right, c.right) - Math.max(a.left, c.left) > 4 && Math.min(a.bottom, c.bottom) - Math.max(a.top, c.top) > 4 ? 1 : 0);
        if (ov) hits.push(`${A.e.tagName}.${A.e.className}「${A.e.textContent.trim().slice(0, 24)}」 × ${B.e.tagName}.${B.e.className}「${B.e.textContent.trim().slice(0, 24)}」`);
      }
      return { of, hits: hits.slice(0, 6), n: hits.length };
    });
    if (res.of || res.n) { bad++; console.log(w, r, 'overflow', res.of, 'overlaps', res.n, '\n   ' + res.hits.join('\n   ')); }
  }
  if (errs.length) { bad++; console.log(w, 'errors', errs.slice(0, 3)); }
  await ctx.close();
}
console.log(bad ? `ISSUES: ${bad}` : `clean: ${routes.length} routes × ${widths.length} widths`);
await b.close();
