// Text clipped by overflow:clip/hidden containers (invisible to scrollWidth overflow checks), all home chapters and case studies, 8 widths. Usage: BASE=... node tests/clip.mjs
import { chromium } from '@playwright/test';
// Finds text whose glyph box extends past the viewport or its own clipping ancestor (overflow:clip hides it from scrollWidth checks).
const b = await chromium.launch(); let bad = 0;
const routes = ['', 'tr/', ...['kesfiyat','event-driven-alert-processing','walio','kelmino','hybrid-cloud-ui-architecture','mini-kibana','siem-frontend'].flatMap((s) => [`work/${s}/`, `tr/work/${s}/`])];
for (const w of [320, 360, 390, 430, 768, 1024, 1440, 1920]) {
  const p = await b.newPage({ viewport: { width: w, height: 800 }, reducedMotion: 'reduce' });
  for (const r of routes) {
    for (let k = 0; k < 3; k++) { try { await p.goto((process.env.BASE ?? 'http://127.0.0.1:4500') + '/' + r, { waitUntil: 'networkidle' }); break; } catch { await p.waitForTimeout(1500); } }
    await p.addStyleTag({ content: '.chapter{content-visibility:visible!important}[data-reveal],[data-reveal-lines]{opacity:1!important;transform:none!important;clip-path:none!important}' });
    const hits = await p.evaluate(() => {
      const out = [];
      const scope = location.pathname.includes('/work/') ? document.querySelectorAll('main') : document.querySelectorAll('#experience,#work,#approach,#contact');
      for (const root of scope) {
        const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        let n; while ((n = tw.nextNode())) {
          if (!n.textContent.trim() || n.parentElement.closest('svg,.visually-hidden,.skip')) continue;
          const rg = document.createRange(); rg.selectNodeContents(n);
          for (const rc of rg.getClientRects()) if (rc.width > 0 && (rc.right > innerWidth - 2 || rc.left < 2)) { out.push(n.textContent.trim().slice(0, 40) + ` [${Math.round(rc.left)}-${Math.round(rc.right)}]`); break; }
        }
      }
      return out;
    });
    if (hits.length) { bad++; console.log(w, r || '/', hits.slice(0, 5)); }
  }
  await p.close();
}
console.log(bad ? `${bad} problems` : 'clean'); await b.close();
