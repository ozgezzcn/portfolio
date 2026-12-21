// Serves dist/ with the generated deploy headers (tests/../deploy/headers.json) and walks every
// page and the interactive parts, failing on any CSP violation, console error or failed request.
// Local, plain-HTTP check: 'upgrade-insecure-requests' and HSTS are dropped because they only
// apply over HTTPS. This verifies the policy against the build; it is not a live deployment check.
import { chromium } from '@playwright/test';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const dist = path.join(root, 'dist');
const { security, cache } = JSON.parse(fs.readFileSync(path.join(root, 'deploy/headers.json'), 'utf8'));
const csp = security['Content-Security-Policy'].split('; ').filter((d) => d !== 'upgrade-insecure-requests').join('; ');
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.avif': 'image/avif', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.pdf': 'application/pdf', '.xml': 'application/xml', '.txt': 'text/plain' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p.endsWith('/')) p += 'index.html';
  let f = path.join(dist, p);
  if (!fs.existsSync(f) && fs.existsSync(f + '.html')) f += '.html';
  if (!f.startsWith(dist) || !fs.existsSync(f)) { res.writeHead(404, { 'Content-Type': types['.html'] }); res.end(fs.readFileSync(path.join(dist, '404.html'))); return; }
  const h = { ...security, 'Content-Security-Policy': csp, 'Content-Type': types[path.extname(f)] ?? 'application/octet-stream' };
  delete h['Strict-Transport-Security'];
  for (const [pat, v] of Object.entries(cache)) if (p.startsWith(pat.replace('*', ''))) h['Cache-Control'] = v;
  res.writeHead(200, h); res.end(fs.readFileSync(f));
});
await new Promise((r) => server.listen(4510, '127.0.0.1', r));
const base = 'http://127.0.0.1:4510';
const pages = fs.readdirSync(path.join(dist, 'work')).flatMap((s) => [`/work/${s}/`, `/tr/work/${s}/`]);
const routes = ['/', '/tr/', '/resume/', '/tr/resume/', '/nope/', ...pages];
const browser = await chromium.launch({ args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
const problems = [];
for (const [vk, vp] of [['d', { width: 1440, height: 900 }], ['m', { width: 390, height: 844 }]]) {
  const ctx = await browser.newContext({ viewport: vp });
  await ctx.addInitScript(() => document.addEventListener('securitypolicyviolation', (e) => console.error(`CSP ${e.violatedDirective} ${e.blockedURI}`)));
  const page = await ctx.newPage();
  page.on('console', (m) => { if (page.url().endsWith('/nope/') && /status of 404/.test(m.text())) return; if (m.type() === 'error' || /Content.Security|Permissions-Policy|Unrecognized feature/i.test(m.text())) problems.push(`${vk} ${page.url()} console: ${m.text().slice(0, 200)}`); });
  page.on('pageerror', (e) => problems.push(`${vk} ${page.url()} pageerror: ${e.message}`));
  page.on('requestfailed', (r) => problems.push(`${vk} requestfailed: ${r.url()}`));
  for (const r of routes) {
    await page.goto(base + r, { waitUntil: 'load' });
    // Scroll the whole page so lazy modules (stage worker, lab) load and run under the policy.
    for (let i = 0; i < 60; i++) { const done = await page.evaluate(() => { scrollBy(0, innerHeight * 0.8); return innerHeight + scrollY >= document.documentElement.scrollHeight - 2; }); await page.waitForTimeout(90); if (done) break; }
    if (r === '/' || r === '/tr/') {
      await page.locator('[data-lab].lab--live').waitFor({ timeout: 10000 }).catch(() => problems.push(`${vk} ${r} lab never live`));
      const b = page.locator('[data-act="burst"]'); await b.scrollIntoViewIfNeeded(); await page.waitForTimeout(200); await b.click();
      await page.waitForTimeout(800);
    }
  }
  await ctx.close();
}
await browser.close();
server.close();
console.log(problems.length ? `CSP CHECK FAILED (${problems.length})\n${[...new Set(problems)].slice(0, 20).join('\n')}` : `csp-check: ${routes.length} routes × 2 viewports, 0 violations, 0 console errors`);
process.exitCode = problems.length ? 1 : 0;
