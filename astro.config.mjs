// @ts-check
import { defineConfig } from 'astro/config';

// Production site. SITE_URL must be set to the real domain before deploying
// (used for canonical and hreflang URLs).
export default defineConfig({
  site: process.env.SITE_URL ?? 'http://127.0.0.1:4500',
  trailingSlash: 'ignore',
  server: { host: '127.0.0.1' },
  devToolbar: { enabled: false },
  i18n: {
    locales: ['en', 'tr'],
    defaultLocale: 'en',
    routing: { prefixDefaultLocale: false },
  },
  build: { inlineStylesheets: 'auto' },
  image: { responsiveStyles: false },
});
