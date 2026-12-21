// Generates the social preview images (public/og/og-{en,tr}.png, 1200×630) and the
// apple-touch-icon from the site's own fonts, palette and glyph. Content is limited to facts
// already on the site. Run after changing the name, role or palette: node scripts/build-og.mjs
import { chromium } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';

const root = path.resolve(import.meta.dirname, '..');
const font = (pkg, file) => pathToFileURL(path.join(root, 'node_modules/@fontsource-variable', pkg, 'files', file)).href;
const faces = `
@font-face{font-family:Sora;font-weight:100 800;src:url(${font('sora', 'sora-latin-wght-normal.woff2')}) format('woff2');unicode-range:U+0000-00FF,U+2000-206F}
@font-face{font-family:Sora;font-weight:100 800;src:url(${font('sora', 'sora-latin-ext-wght-normal.woff2')}) format('woff2');unicode-range:U+0100-02BA,U+1E00-1EFF}
@font-face{font-family:Inter Tight;font-weight:100 900;src:url(${font('inter-tight', 'inter-tight-latin-wght-normal.woff2')}) format('woff2');unicode-range:U+0000-00FF,U+2000-206F}
@font-face{font-family:Inter Tight;font-weight:100 900;src:url(${font('inter-tight', 'inter-tight-latin-ext-wght-normal.woff2')}) format('woff2');unicode-range:U+0100-02BA,U+1E00-1EFF}
@font-face{font-family:Geist Mono;font-weight:100 900;src:url(${font('geist-mono', 'geist-mono-latin-wght-normal.woff2')}) format('woff2')}`;

const copy = {
  en: { kicker: '4+ years · C# and .NET · Ankara, Türkiye', role: 'Software Engineer', line: 'Backend & Full Stack · Cybersecurity Product Engineering', domain: 'SIEM · DAM · Log management · Event-driven systems' },
  tr: { kicker: '4+ yıl · C# ve .NET · Ankara, Türkiye', role: 'Yazılım Mühendisi', line: 'Backend ve Full Stack · Siber Güvenlik Ürün Mühendisliği', domain: 'SIEM · DAM · Log yönetimi · Olay güdümlü sistemler' },
};

// An isometric stack of eight slabs, the hero's motif (request path cyan, event path blue).
const slabs = Array.from({ length: 8 }, (_, i) => {
  const y = 120 + i * 40, c = i < 4 ? '#2ee6d6' : '#3d7bff';
  return `<path d="M210 ${y} 380 ${y + 85} 210 ${y + 170} 40 ${y + 85}Z" fill="${c}" fill-opacity="${0.07 + i * 0.01}" stroke="${c}" stroke-opacity=".75" stroke-width="1.6"/>`;
}).join('');

const html = (c) => `<!doctype html><meta charset="utf-8"><style>${faces}
*{margin:0;box-sizing:border-box}
body{width:1200px;height:630px;overflow:hidden;background:#060b16;color:#eef2f6;font-family:'Inter Tight';position:relative}
.grid{position:absolute;inset:0;background:linear-gradient(rgba(143,163,191,.07) 1px,transparent 1px) 0 0/48px 48px,linear-gradient(90deg,rgba(143,163,191,.07) 1px,transparent 1px) 0 0/48px 48px;-webkit-mask-image:radial-gradient(70% 80% at 78% 50%,#000,transparent 80%)}
.glow{position:absolute;right:40px;top:120px;width:520px;height:420px;background:radial-gradient(closest-side,rgba(46,230,214,.16),transparent)}
svg.stack{position:absolute;right:70px;top:30px;width:420px;height:560px}
.txt{position:absolute;left:72px;top:0;bottom:0;display:flex;flex-direction:column;justify-content:center;width:700px}
.k{font:500 19px/1 'Geist Mono';letter-spacing:.08em;text-transform:uppercase;color:#2ee6d6;display:flex;align-items:center;gap:14px}
.k:before{content:'';width:34px;height:1.5px;background:#2ee6d6}
h1{font:600 92px/1 Sora;letter-spacing:-.045em;margin:30px 0 34px}
.r{font:600 34px/1.15 'Inter Tight';letter-spacing:-.01em}
.l{font:500 24px/1.35 'Inter Tight';color:#b4c0d0;margin-top:10px}
.d{font:500 18px/1.3 'Geist Mono';color:#86a9ff;margin-top:34px;letter-spacing:.02em}
.bar{position:absolute;left:0;right:0;bottom:0;height:6px;background:linear-gradient(90deg,#2ee6d6,#3d7bff)}
</style><div class="grid"></div><div class="glow"></div>
<svg class="stack" viewBox="0 0 420 560">${slabs}</svg>
<div class="txt"><p class="k">${c.kicker}</p><h1>Özgenur Özcan</h1><p class="r">${c.role}</p><p class="l">${c.line}</p><p class="d">${c.domain}</p></div><div class="bar"></div>`;

const out = path.join(root, 'public/og');
fs.mkdirSync(out, { recursive: true });
// Templates live outside public/ so a dev server's file watcher can never hold them there.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'og-'));
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
for (const [locale, c] of Object.entries(copy)) {
  const file = path.join(tmp, `og-${locale}.html`);
  fs.writeFileSync(file, html(c));
  await page.goto(pathToFileURL(file).href);
  await page.evaluate(() => document.fonts.ready);
  // Palette PNG: flat colours and text compress well without visible loss.
  await sharp(await page.screenshot()).png({ palette: true, quality: 90, compressionLevel: 9 }).toFile(path.join(out, `og-${locale}.png`));
  console.log('wrote', `og/og-${locale}.png`);
}
// apple-touch-icon: the favicon on an opaque square (iOS masks its own corners).
const icon = await browser.newPage({ viewport: { width: 180, height: 180 } });
const svg = fs.readFileSync(path.join(root, 'public/favicon.svg'), 'utf8').replace('rx="14"', 'rx="0"');
await icon.setContent(`<body style="margin:0">${svg.replace('<svg ', '<svg width="180" height="180" ')}</body>`);
await icon.screenshot({ path: path.join(root, 'public/apple-touch-icon.png') });
console.log('wrote apple-touch-icon.png');
await browser.close();
fs.rmSync(tmp, { recursive: true, force: true });
