// Generates the downloadable resume PDFs from the built /resume pages (no phone number by design).
// Usage: npm run build && npm run resume   → writes public/resume/*.pdf and copies them into dist/.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';

const dist = path.resolve('dist');
const out = path.resolve('public/resume');
const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p.endsWith('/')) p += 'index.html';
  const file = path.join(dist, p);
  if (!file.startsWith(dist) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': types[path.extname(file)] ?? 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch();
const jobs = [['/resume/', 'Ozgenur-Ozcan-Resume-EN.pdf'], ['/tr/resume/', 'Ozgenur-Ozcan-CV-TR.pdf']];
for (const [route, name] of jobs) {
  const page = await browser.newPage();
  await page.goto(base + route, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  const text = await page.evaluate(() => document.body.innerText);
  if (/(?<![\d.])(?:\+?90[\s.-]?|0)?\(?5\d{2}\)?[\s.-]?\d{3}[\s.-]?\d{2}[\s.-]?\d{2}(?![\d.])/.test(text)) throw new Error(`Phone number found on ${route}`);
  await page.pdf({ path: path.join(out, name), format: 'A4', printBackground: true, margin: { top: '12mm', bottom: '12mm', left: '13mm', right: '13mm' } });
  fs.mkdirSync(path.join(dist, 'resume'), { recursive: true });
  fs.copyFileSync(path.join(out, name), path.join(dist, 'resume', name));
  console.log('wrote', name);
  await page.close();
}
await browser.close();
server.close();
