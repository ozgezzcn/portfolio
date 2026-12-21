import type { APIRoute } from 'astro';

// Generated so the sitemap URL follows SITE_URL (set it to the real domain for a release build).
export const GET: APIRoute = ({ site }) => {
  const base = site ?? new URL('http://127.0.0.1:4500');
  return new Response(`User-agent: *\nAllow: /\n\nSitemap: ${new URL('/sitemap.xml', base).href}\n`, {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
};
