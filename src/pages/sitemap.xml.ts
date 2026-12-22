import type { APIRoute } from 'astro';
import { projects } from '../content/shared';
import { LOCALES } from '../content/types';
import { htmlLang, localePath } from '../i18n';

/**
 * Indexable pages only (the resume print pages and 404 are noindex), each with its language
 * alternates, so search engines pair /x and /tr/x. No dependency: the page list is small and static.
 */
export const GET: APIRoute = ({ site }) => {
  const base = site ?? new URL('http://127.0.0.1:4500');
  const paths = ['/', ...projects.map((p) => `/work/${p.slug}/`)];
  const url = (path: string) => {
    const alts = LOCALES.map((l) => `    <xhtml:link rel="alternate" hreflang="${htmlLang[l]}" href="${new URL(localePath(l, path), base).href}"/>`);
    alts.push(`    <xhtml:link rel="alternate" hreflang="x-default" href="${new URL(localePath('en', path), base).href}"/>`);
    return LOCALES.map((l) => `  <url>\n    <loc>${new URL(localePath(l, path), base).href}</loc>\n${alts.join('\n')}\n  </url>`).join('\n');
  };
  const body = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${paths.map(url).join('\n')}\n</urlset>\n`;
  return new Response(body, { headers: { 'Content-Type': 'application/xml; charset=utf-8' } });
};
