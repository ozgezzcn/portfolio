# Özgenur Özcan: Software Engineer

Source of my personal portfolio. I am a software engineer working on cybersecurity products (SIEM, DAM, log management), mostly backend in C# and .NET: event-processing pipelines, the APIs and SDKs other teams build on, and the modernization of enterprise software.

The site is a static, bilingual (English / Turkish) Astro site. It has a WebGL scene that explains how the systems I work on fit together, an interactive event-pipeline lab, and case studies for seven projects.

![Home page, desktop](docs/screenshot.webp)

**Live site:** https://ozgenurozcan.com

## Features

- **Signature scene.** One stack of layers travels on a scroll-linked camera path: from the hero, through an exploded view, into an interactive architecture blueprint. Each component is a real button with keyboard support.
- **Engineering Lab.** A deterministic simulation of an event pipeline running in the browser: worker failure, redelivery, failover, retries, a dead-letter queue, bursts, correlation alerts and backpressure. All data is synthetic, and the page says so.
- **Selected Work.** Three personal products with real screenshots and links, plus four engineering studies. Each project has its own case-study page in both languages (14 pages).
- **Résumé.** Downloadable PDFs (EN/TR) generated from the same content as the site, plus printable résumé pages.

## Technology

| Area | Choice |
|---|---|
| Framework | Astro 7 (static output), TypeScript in its strictest mode |
| Rendering | WebGL2 in a Web Worker through `OffscreenCanvas`, with a main-thread fallback |
| Styling | Plain CSS with design tokens, self-hosted variable fonts (Sora, Inter Tight, Geist Mono) |
| Quality | ESLint, `astro check`, Vitest, Playwright, axe-core, Lighthouse |
| Hosting | Cloudflare Pages (Direct Upload from GitHub Actions) |

No UI framework, no analytics, no third-party scripts, no external requests at runtime.

## Architecture

```mermaid
flowchart LR
  content["src/content<br/>en.ts · tr.ts · shared.ts<br/>(typed copy)"] --> pages["src/pages<br/>home · case studies · résumé · 404<br/>sitemap · robots"]
  pages --> build["astro build"]
  build --> dist["dist/<br/>static HTML, CSS, JS, images"]
  build --> headers["scripts/build-headers.mjs<br/>CSP hashes → dist/_headers"]
  headers --> dist
  dist --> gate["scripts/release-check.mjs"]
```

```mermaid
flowchart TB
  story["story.ts<br/>scroll → scene state"] -->|messages| host["gl/host.ts"]
  host -->|OffscreenCanvas available| worker["core/worker.ts<br/>WebGL2 renderer in a worker"]
  host -->|otherwise| main["core/renderer.ts<br/>same renderer on the main thread"]
  host -->|no WebGL2 / context lost| svg["static SVG drawing<br/>(always in the HTML)"]
  lab["lab/engine.ts<br/>deterministic simulation"] --> view["lab/view.ts + canvas.ts<br/>controls, counters, live region"]
```

- `src/content` holds every piece of copy for both languages behind one typed interface, so the two languages cannot drift apart structurally.
- `src/scripts/core` is the renderer, `src/scripts/gl` decides where it runs, and `src/scripts/story.ts` maps scroll position to scene state. There is no scroll-jacking: the page scrolls natively and the scene follows.
- `src/scripts/lab` is the Lab. The engine is pure and seeded, so it is unit-tested to the event: every event is accounted for as delivered, queued, in flight or dead-lettered, and deduplication stays exact.

## Accessibility and fallbacks

- All content is in the HTML. The WebGL scene is decoration on top of a static drawing and readable text. With JavaScript off, every chapter is still readable.
- Fallback chain: worker + `OffscreenCanvas` → main-thread WebGL2 → static SVG. Context loss shows the SVG and rebuilds the scene when the context is restored. Back/forward cache restores are handled.
- Reduced motion: the WebGL scene is not started (the static drawing is shown), and the Lab announces both each action and its result.
- Keyboard: a skip link, visible focus, and architecture components and Lab controls as buttons. The Lab's screen-reader announcements are coalesced, so they do not flood.
- Automated checks: axe (WCAG 2.2 AA rules, target size included) on English and Turkish pages at desktop and mobile widths.

## Localization

English at `/`, Turkish at `/tr/`, with matching case-study URLs. Each page links to its counterpart (`hreflang` en/tr/x-default), and the language switch keeps the current page. The Turkish pages load the `latin-ext` font subsets.

## Performance

All figures are Lighthouse 13 lab measurements (simulated throttling for mobile, the desktop preset for desktop) on four sampled pages: home EN/TR and two case studies. They are not field data and do not guarantee the same experience on every device or network.

**Live site** (`https://ozgenurozcan.pages.dev`, measured from a GitHub Actions Ubuntu runner, 3 runs, December 2026):

| Measure | Result |
|---|---|
| Performance, accessibility, best practices, SEO | 100 in all 24 runs (4 pages × mobile/desktop × 3) |
| Largest Contentful Paint, mobile | 0.9–1.3 s |
| Largest Contentful Paint, desktop | 0.3–0.4 s |
| Cumulative Layout Shift | 0–0.017 |
| Total Blocking Time | 0–10 ms |
| Transfer, mobile | home 153 KB, Turkish home 274 KB, case studies 122–212 KB |

**Local production build** (`astro preview` on a Windows laptop with a GPU, 3 runs, plus Chrome DevTools traces):

| Measure | Result |
|---|---|
| Performance, accessibility, best practices, SEO | 100 in all runs |
| Largest Contentful Paint, mobile | 0.9–1.7 s |
| Cumulative Layout Shift / Total Blocking Time | 0 / 0 ms |
| Scroll frame time, p95 | 16.7–16.8 ms (desktop and 4× CPU throttling) |

## Local development

Requires Node 24.11.1 or later 24.x (see `.nvmrc`) and npm 11.

```bash
npm ci
npm run dev        # http://127.0.0.1:4501
```

## Production build

```bash
SITE_URL=https://your-domain.example npm run build
npm run release:check
npm run preview    # http://127.0.0.1:4500
```

- `SITE_URL` sets the origin used in canonical, `hreflang`, sitemap, robots and Open Graph URLs. Without it the build points at the local preview, and `release:check` fails on purpose. See `.env.example`.
- `npm run build` also writes `dist/_headers` with the security headers: a CSP that allows only hashed inline scripts, Referrer-Policy, Permissions-Policy, frame protection, HSTS, and long-lived caching for fingerprinted assets.
- `release:check` fails if the build still points at a local address. It also checks for missing SEO files, the headers, source maps, prototype code and personal data that must not be published.
- `npm run resume` regenerates the résumé PDFs in `public/resume/` from the site content (run it after a build; it serves `dist/` itself and copies the PDFs into it).

## Testing

| Command | What it runs |
|---|---|
| `npm run lint` | ESLint (TypeScript and Astro) |
| `npm run check` | `astro check`, strict type checking |
| `npm test` | Vitest: content integrity, the Lab engine, deduplication equivalence, long-running Lab scenarios |
| `npm run e2e` | Playwright against the preview: rendering at 5 widths per language, navigation, menu, language switch, Lab failover, architecture interaction, PDFs, axe, keyboard, reduced motion, no-JS, no-WebGL fallback, anchors and history, SEO metadata, 404 |
| `npm run e2e:smoke` | The same suite without the scroll-recording tests (used in CI) |

`tests/*.mjs` are extra local QA scripts, run against the preview: responsive collisions and clipping, cross-browser checks (Chromium, Firefox, WebKit), CSP violations with the production headers, frame timing, transfer budget, and Lighthouse.

## Deployment

The site is hosted on **Cloudflare Pages** (project `ozgenurozcan`) and deployed by GitHub Actions, never by hand. It is served at `ozgenurozcan.com`; `www.ozgenurozcan.com` redirects there, and the original `ozgenurozcan.pages.dev` address keeps working (its pages declare the new domain as canonical).

```mermaid
flowchart LR
  pr["Pull request"] --> check["CI: check<br/>lint · types · unit · build<br/>release gate · E2E smoke"]
  check -->|merge, main is protected| main["main"]
  main --> check2["CI: check"]
  check2 -->|only if it passes| deploy["CI: deploy<br/>build with SITE_URL<br/>wrangler pages deploy"]
  deploy --> live["Live verification<br/>HTTP/headers/SEO/links<br/>E2E · Lighthouse"]
```

- `main` is protected: changes arrive through a pull request whose `check` job has passed; force pushes and deletion are blocked, for administrators too.
- `.github/workflows/ci.yml`: the `check` job runs on every push and pull request. The `deploy` job runs only for pushes to `main`, only after `check` succeeds, and uploads `dist` with a pinned wrangler.
- `.github/workflows/live.yml` then checks the deployed site from outside: `tests/live-check.mjs` (HTTPS redirect, status codes, security and cache headers, canonical/hreflang/Open Graph, sitemap/robots, downloads, outbound links), the E2E suite, and Lighthouse three times. It can also be started by hand.
- Configuration lives in GitHub. The repository variables are `SITE_URL` and `CLOUDFLARE_ACCOUNT_ID`. The secret is `CLOUDFLARE_API_TOKEN`, an API token limited to Cloudflare Pages: Edit.
- `dist/_headers` sets the security and cache headers; `dist/404.html` is served for unknown paths. Preview deployment URLs get `X-Robots-Tag: noindex` from Cloudflare.
- **Rollback:** Cloudflare dashboard → Workers & Pages → `ozgenurozcan` → Deployments → "Rollback to this deployment". Then revert the change on `main` through a pull request, so the next deployment does not bring it back.

## License

Copyright © 2026 Özgenur Özcan. All rights reserved.

This repository is public so that the code can be read and reviewed. No license is granted: the source code, design, text, images and résumé may not be copied, modified or redistributed without written permission.

Third-party components keep their own licenses. The three web fonts are distributed under the SIL Open Font License 1.1; their notices and full license text are in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
