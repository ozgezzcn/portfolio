# Özgenur Özcan: Software Engineer

Source of my personal portfolio. I am a software engineer working on cybersecurity products (SIEM, DAM, log management), mostly backend in C# and .NET: event-processing pipelines, the APIs and SDKs other teams build on, and the modernization of enterprise software.

The site is a static, bilingual (English / Turkish) Astro site. It has a WebGL scene that explains how the systems I work on fit together, an interactive event-pipeline lab, and case studies for seven projects.

![Home page, desktop](docs/screenshot.webp)

> **Status:** release candidate. It is not deployed yet; the live address will be added here once it is.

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
| Hosting | Cloudflare Pages (planned) |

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

Measured on the production build, served locally (`astro preview`), with Lighthouse 13 (3 runs per page, mobile and desktop presets) and Chrome DevTools traces:

| Measure | Result |
|---|---|
| Lighthouse performance, accessibility, best practices, SEO | 100 on all 4 sampled pages (home EN/TR, two case studies), mobile and desktop |
| Largest Contentful Paint, simulated mobile | 0.9–1.7 s |
| Cumulative Layout Shift / Total Blocking Time | 0 / 0 ms |
| Scroll frame time, p95 | 16.7–16.8 ms (desktop and 4× CPU throttling) |
| Home page transfer | ~154 KB (JS 16 KB, CSS 17 KB, fonts 100 KB) |

These are lab measurements on one machine and a local server. They are not field data and do not guarantee the same experience on every device or network.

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

Planned target: **Cloudflare Pages** with its Git integration on the `main` branch.

| Setting | Value |
|---|---|
| Build command | `npm run build && npm run release:check` |
| Build output directory | `dist` |
| Environment variables | `SITE_URL` (the production origin), `NODE_VERSION` = `24.11.1` |

- `dist/_headers` sets the security and cache headers, and `dist/404.html` is served for unknown paths.
- Pull requests and other branches get preview deployments; production follows `main`.
- Rollback: Cloudflare dashboard → the Pages project → Deployments → "Rollback to this deployment".

GitHub Actions (`.github/workflows/ci.yml`) runs lint, type check, unit tests, build, release check and the E2E smoke suite on every push and pull request. It never deploys.

## License

Copyright © 2026 Özgenur Özcan. All rights reserved.

This repository is public so that the code can be read and reviewed. No license is granted: the source code, design, text, images and résumé may not be copied, modified or redistributed without written permission.

Third-party components keep their own licenses. The three web fonts are distributed under the SIL Open Font License 1.1; their notices and full license text are in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
