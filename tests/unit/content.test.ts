import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { en } from '../../src/content/en';
import { tr } from '../../src/content/tr';
import { archEdges, archNodes, person, projects } from '../../src/content/shared';
import { localePath, stripLocale } from '../../src/i18n';

/** Shape of a value (optional per-locale screenshot captions excluded; English uses the manifest): keys and array lengths must match between locales (functions compared by arity). */
function shape(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(shape);
  if (typeof v === 'function') return `fn/${v.length}`;
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).filter((k) => k !== 'captions').sort().map((k) => [k, shape((v as Record<string, unknown>)[k])]));
  return typeof v;
}

describe('content', () => {
  it('has identical structure in English and Turkish', () => {
    expect(shape(tr)).toEqual(shape(en));
  });

  it('has no empty strings in either locale', () => {
    const walk = (v: unknown, at: string): string[] =>
      typeof v === 'string' ? (v.trim() ? [] : [at])
        : Array.isArray(v) ? v.flatMap((x, i) => walk(x, `${at}[${i}]`))
          : v && typeof v === 'object' ? Object.entries(v).flatMap(([k, x]) => walk(x, `${at}.${k}`)) : [];
    expect(walk(en, 'en')).toEqual([]);
    expect(walk(tr, 'tr')).toEqual([]);
  });

  it('never publishes a phone number', () => {
    const all = JSON.stringify({ en, tr, person, projects });
    expect(all).not.toMatch(/\+?90[\s-]?5\d{2}/);
    // Any Turkish mobile number, same pattern as scripts/release-check.mjs (no digits of a real number in source).
    expect(all).not.toMatch(/(?<![\d.])(?:\+?90[\s.-]?|0)?\(?5\d{2}\)?[\s.-]?\d{3}[\s.-]?\d{2}[\s.-]?\d{2}(?![\d.])/);
  });

  it('has unique slugs, https links and copy for every project', () => {
    const slugs = projects.map((p) => p.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    for (const p of projects) {
      for (const url of [p.demo, p.repo].filter(Boolean)) expect(url).toMatch(/^https:\/\//);
      expect(en.work.projects[p.id].results.length).toBeGreaterThan(0);
      expect(tr.work.projects[p.id].results.length).toBe(en.work.projects[p.id].results.length);
    }
  });

  it('only claims screenshots that exist on disk', () => {
    for (const p of projects.filter((x) => x.visual !== 'diagram')) {
      const dir = path.resolve('src/assets/projects', p.id);
      expect(fs.readdirSync(dir).filter((f) => f.endsWith('.png')).length).toBeGreaterThanOrEqual(3);
    }
  });

  it('keeps the featured platform honest and complete in both locales', () => {
    const p = projects.find((x) => x.id === 'telemgrid')!;
    expect(p.repo).toBeUndefined(); // the source is private: no link to it
    expect(p.showcase).toMatch(/^https:\/\/github\.com\/ozgezzcn\/telemgrid-showcase$/);
    expect(fs.existsSync(path.resolve('public', p.video!.src.slice(1)))).toBe(true);
    for (const c of Object.values(p.video!.captions)) expect(fs.readFileSync(path.resolve('public', c.slice(1)), 'utf8')).toMatch(/^WEBVTT/);
    for (const d of [en.work.projects.telemgrid.detail!, tr.work.projects.telemgrid.detail!]) {
      expect(d.modules).toHaveLength(16);
      expect(d.limits.join(' ')).toMatch(/Webhook/i);
    }
  });

  it('has a consistent architecture graph', () => {
    const ids = new Set(archNodes.map((n) => n.id));
    for (const [a, b] of archEdges) { expect(ids.has(a)).toBe(true); expect(ids.has(b)).toBe(true); }
    expect(archNodes.map((n) => n.id).sort()).toEqual(Object.keys(en.architecture.nodes).sort());
  });

  it('builds locale paths', () => {
    expect(localePath('en', '/')).toBe('/');
    expect(localePath('tr', '/')).toBe('/tr/');
    expect(localePath('tr', '/work/walio/')).toBe('/tr/work/walio/');
    expect(stripLocale('/tr/work/walio/')).toBe('/work/walio/');
    expect(stripLocale('/tr')).toBe('/');
    expect(stripLocale('/work/x/')).toBe('/work/x/');
  });
});
