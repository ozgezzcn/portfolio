// HTTP-level verification of a deployed site: status codes, redirects, security and cache headers,
// SEO metadata, sitemap/robots, downloads and every outbound link.
// Usage: node tests/live-check.mjs https://ozgenurozcan.com [previewUrl]
const base = (process.argv[2] ?? '').replace(/\/$/, '');
const preview = process.argv[3]?.replace(/\/$/, '');
if (!/^https:\/\//.test(base)) throw new Error('usage: live-check.mjs https://origin [previewUrl]');
const host = new URL(base).host;
const fail = [];
const ok = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${msg}`); if (!cond) fail.push(msg); };
const get = (url, init = {}) => fetch(url, { redirect: 'manual', ...init, headers: { 'user-agent': 'portfolio-live-check', ...init.headers } });

// HTTPS: plain HTTP must redirect to HTTPS.
const http = await get(`http://${host}/`);
ok([301, 302, 307, 308].includes(http.status) && http.headers.get('location')?.startsWith('https://'), `http → https redirect (${http.status} → ${http.headers.get('location')})`);

// Pages from the sitemap, plus pages that are deliberately not in it.
const sitemap = await (await get(`${base}/sitemap.xml`)).text();
const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
// EN/TR home + 8 case studies × 2.
ok(locs.length === 18 && locs.every((l) => l.startsWith(`${base}/`)), `sitemap: ${locs.length} URLs on ${base}`);
const robots = await (await get(`${base}/robots.txt`)).text();
ok(/Allow: \//.test(robots) && robots.includes(`Sitemap: ${base}/sitemap.xml`), 'robots.txt allows crawling and names the sitemap');

const outbound = new Set();
const titles = new Set();
for (const url of locs) {
  const res = await get(url);
  const html = await res.text();
  const path = new URL(url).pathname;
  const canonical = html.match(/<link rel="canonical" href="([^"]+)"/)?.[1];
  const alternates = [...html.matchAll(/<link rel="alternate" hreflang="([^"]+)" href="([^"]+)"/g)].map((m) => m[1]);
  const ogUrl = html.match(/<meta property="og:url" content="([^"]+)"/)?.[1];
  const ogImage = html.match(/<meta property="og:image" content="([^"]+)"/)?.[1];
  const title = html.match(/<title>([^<]+)<\/title>/)?.[1];
  const problems = [
    res.status !== 200 && `status ${res.status}`,
    canonical !== url && `canonical ${canonical}`,
    ogUrl !== url && `og:url ${ogUrl}`,
    [...alternates].sort().join() !== 'en,tr,x-default' && `hreflang ${alternates.join()}`,
    !ogImage?.startsWith(`${base}/og/`) && `og:image ${ogImage}`,
    /noindex/.test(html) && 'noindex',
    titles.has(title) && `duplicate title ${title}`,
  ].filter(Boolean);
  ok(problems.length === 0, `${path}: 200, canonical/og:url = self, hreflang en/tr/x-default, og:image, indexable, unique title${problems.length ? ' — ' + problems.join('; ') : ''}`);
  titles.add(title);
  for (const m of html.matchAll(/href="(https?:\/\/[^"]+)"/g)) if (!m[1].startsWith(base)) outbound.add(m[1]);
}
for (const path of ['/resume/', '/tr/resume/']) {
  const res = await get(`${base}${path}`);
  ok(res.status === 200 && /noindex/.test(await res.text()), `${path}: 200 and noindex (print page, not in sitemap)`);
}

// Downloads and static files.
for (const [path, type] of [['/resume/Ozgenur-Ozcan-Resume-EN.pdf', 'application/pdf'], ['/resume/Ozgenur-Ozcan-CV-TR.pdf', 'application/pdf'], ['/og/og-en.png', 'image/png'], ['/og/og-tr.png', 'image/png'], ['/favicon.svg', 'image/svg+xml'], ['/apple-touch-icon.png', 'image/png'], ['/THIRD-PARTY-NOTICES.txt', 'text/plain']]) {
  const res = await get(`${base}${path}`);
  ok(res.status === 200 && (res.headers.get('content-type') ?? '').startsWith(type), `${path}: ${res.status} ${res.headers.get('content-type')}`);
}
const internal = await get(`${base}/_headers`);
ok(internal.status === 404, `/_headers is not served (${internal.status})`);

// 404.
const missing = await get(`${base}/does-not-exist/`);
const missingHtml = await missing.text();
ok(missing.status === 404 && /noindex/.test(missingHtml), `unknown path: ${missing.status}, not-found page with noindex`);

// Security headers on HTML, the 404 page and assets.
const home = await get(`${base}/`);
const homeHtml = await home.text();
const h = (res, k) => res.headers.get(k) ?? '';
const expect = {
  'content-security-policy': (v) => /script-src 'self' 'sha256-/.test(v) && v.includes("frame-ancestors 'none'") && v.includes("object-src 'none'"),
  'strict-transport-security': (v) => /max-age=31536000/.test(v),
  'x-content-type-options': (v) => v === 'nosniff',
  'x-frame-options': (v) => v === 'DENY',
  'referrer-policy': (v) => v === 'strict-origin-when-cross-origin',
  'permissions-policy': (v) => v.includes('camera=()'),
  'cross-origin-opener-policy': (v) => v === 'same-origin',
};
for (const [name, test] of Object.entries(expect)) ok(test(h(home, name)), `header ${name}: ${h(home, name).slice(0, 90)}`);
ok(expect['content-security-policy'](h(missing, 'content-security-policy')), 'security headers also on the 404 response');
const scriptSrc = homeHtml.match(/<script type="module" src="([^"]+)"/)?.[1] ?? homeHtml.match(/src="(\/_astro\/[^"]+\.js)"/)?.[1];
const asset = await get(`${base}${scriptSrc}`);
ok(asset.status === 200 && /max-age=31536000/.test(h(asset, 'cache-control')) && /immutable/.test(h(asset, 'cache-control')), `fingerprinted asset ${scriptSrc}: ${h(asset, 'cache-control')}`);
ok(!/max-age=31536000/.test(h(home, 'cache-control')), `HTML is not long-cached: ${h(home, 'cache-control')}`);
for (const name of ['Ozgenur-Ozcan-Resume-EN.pdf', 'Ozgenur-Ozcan-CV-TR.pdf']) {
  const pdf = await get(`${base}/resume/${name}`);
  ok(/max-age=0\b/.test(h(pdf, 'cache-control')) && /must-revalidate/.test(h(pdf, 'cache-control')), `${name} revalidates on every request, so a new deploy is never served stale: ${h(pdf, 'cache-control')}`);
}
ok(!h(home, 'x-robots-tag').includes('noindex'), `production has no X-Robots-Tag noindex (${h(home, 'x-robots-tag') || 'none'})`);

// Preview deployments must not be indexable.
if (preview) {
  const p = await get(`${preview}/`);
  ok(/noindex/.test(h(p, 'x-robots-tag')), `preview ${preview}: X-Robots-Tag ${h(p, 'x-robots-tag') || 'missing'}`);
}

// Outbound links (GitHub, LinkedIn, demos).
for (const url of [...outbound].sort()) {
  const res = await fetch(url, { redirect: 'follow', headers: { 'user-agent': 'Mozilla/5.0 (portfolio-live-check)' } }).catch((e) => ({ status: 0, error: e }));
  if (/linkedin\.com/.test(url) && res.status === 999) { console.log(`INFO  ${url}: 999 (LinkedIn refuses automated requests; check by hand)`); continue; }
  ok(res.status >= 200 && res.status < 400, `link ${url}: ${res.status}`);
}

console.log(fail.length ? `\nLIVE CHECK FAILED (${fail.length})` : `\nlive-check: all passed (${base})`);
process.exitCode = fail.length ? 1 : 0;
