// Release gate for a production build (run after `npm run build` with SITE_URL set):
// fails if the build still points at a local address, lacks the SEO files, or leaks the phone
// number, a source map or design-lab / prototype code.
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const dist = path.join(root, 'dist');
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
const files = walk(dist);
const text = files.filter((f) => /\.(html|xml|txt|js|css|json)$/.test(f) || f.endsWith('_headers'));
const fail = [];
// No phone number is published. Any Turkish mobile number (5xx xxx xx xx, with or without +90 / 0
// and separators) fails the check, so the source names no real number.
const hasPhone = (s) => /(?<![\d.])(?:\+?90[\s.-]?|0)?\(?5\d{2}\)?[\s.-]?\d{3}[\s.-]?\d{2}[\s.-]?\d{2}(?![\d.])/.test(s);
const site = process.env.SITE_URL ?? '';
if (!/^https:\/\//.test(site)) fail.push('SITE_URL must be set to the https:// production origin before building');
for (const f of text) {
  const s = fs.readFileSync(f, 'utf8');
  const rel = path.relative(dist, f);
  if (/127\.0\.0\.1|localhost/.test(s)) fail.push(`${rel}: local address`);
  if (hasPhone(s)) fail.push(`${rel}: phone number`);
  if (/design-lab|prototypes\//.test(s)) fail.push(`${rel}: design-lab / prototype reference`);
}
if (files.some((f) => f.endsWith('.map'))) fail.push('source maps present');
for (const need of ['robots.txt', 'sitemap.xml', 'og/og-en.png', 'og/og-tr.png', 'favicon.svg', 'apple-touch-icon.png', 'THIRD-PARTY-NOTICES.txt', 'resume/Ozgenur-Ozcan-Resume-EN.pdf', 'resume/Ozgenur-Ozcan-CV-TR.pdf']) {
  if (!fs.existsSync(path.join(dist, need))) fail.push(`missing ${need}`);
}
const headers = path.join(dist, '_headers');
if (!fs.existsSync(headers)) fail.push('dist/_headers missing (run scripts/build-headers.mjs)');
else if (!/Content-Security-Policy: .*'sha256-/.test(fs.readFileSync(headers, 'utf8'))) fail.push('dist/_headers has no hashed CSP');
console.log(fail.length ? `RELEASE CHECK FAILED\n- ${[...new Set(fail)].slice(0, 25).join('\n- ')}` : `release-check: ok (${files.length} files, site ${site})`);
process.exitCode = fail.length ? 1 : 0;
