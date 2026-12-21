// Lighthouse (mobile, default simulated throttling) against a production preview.
// Usage: node tests/lighthouse.mjs [baseUrl=http://127.0.0.1:4500] [routes=a,b,c,d]
import lighthouse from 'lighthouse';
import * as chromeLauncher from 'chrome-launcher';
import { chromium } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const base = process.argv[2] ?? 'http://127.0.0.1:4500';
const routes = (process.argv[3] ?? 'home,tr,work/kesfiyat,work/event-driven-alert-processing').split(',');
const out = path.resolve('qa-artifacts/lighthouse');
const run = process.env.RUN ? `-run${process.env.RUN}` : ''; // keep every run's report when measuring repeatedly
fs.mkdirSync(out, { recursive: true });
// Windows dev machine: real GPU. Linux CI runners: no GPU, and Ubuntu 24.04 blocks Chrome's sandbox.
const flags = process.platform === 'win32' ? ['--headless=new', '--use-angle=d3d11', '--enable-gpu'] : ['--headless=new', '--no-sandbox'];
const chrome = await chromeLauncher.launch({ chromePath: chromium.executablePath(), chromeFlags: flags });
const rows = [];
for (const r of routes) {
  for (const formFactor of ['mobile', 'desktop']) {
    const config = formFactor === 'desktop' ? (await import('lighthouse/core/config/desktop-config.js')).default : undefined;
    const res = await lighthouse(`${base}/${r === 'home' ? '' : r + '/'}`, { port: chrome.port, output: 'html', logLevel: 'error', onlyCategories: ['performance', 'accessibility', 'best-practices', 'seo'] }, config);
    const lhr = res.lhr;
    fs.writeFileSync(path.join(out, `${r.replace(/\W+/g, "-")}-${formFactor}${run}.html`), res.report);
    const a = lhr.audits;
    rows.push({
      route: r, formFactor,
      perf: Math.round(lhr.categories.performance.score * 100),
      a11y: Math.round(lhr.categories.accessibility.score * 100),
      bp: Math.round(lhr.categories['best-practices'].score * 100),
      seo: Math.round(lhr.categories.seo.score * 100),
      LCP: a['largest-contentful-paint'].displayValue,
      CLS: a['cumulative-layout-shift'].displayValue,
      TBT: a['total-blocking-time'].displayValue,
      FCP: a['first-contentful-paint'].displayValue,
      transferKB: Math.round((a['total-byte-weight'].numericValue ?? 0) / 1024),
      // What moved, and why (Lighthouse's layout-shift attribution), when anything did.
      shifts: (a['layout-shifts']?.details?.items ?? []).map((i) => `${i.score?.toFixed(3)} ${i.node?.selector ?? '?'} (${(i.subItems?.items ?? []).map((c) => c.cause).join(', ') || 'no cause given'})`),
    });
    console.log(JSON.stringify(rows.at(-1)));
  }
}
fs.writeFileSync(path.join(out, `summary${run}.json`), JSON.stringify(rows, null, 2));
await chrome.kill();
