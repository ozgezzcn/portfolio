import { en } from '../content/en';
import { tr } from '../content/tr';
import { LOCALES, type Dictionary, type Locale } from '../content/types';

const dictionaries: Record<Locale, Dictionary> = { en, tr };

export const getDict = (locale: Locale): Dictionary => dictionaries[locale];

export const isLocale = (v: string | undefined): v is Locale => !!v && (LOCALES as readonly string[]).includes(v);

/** Path for a route in a locale. English is unprefixed, Turkish lives under /tr/. */
export function localePath(locale: Locale, path = '/'): string {
  const clean = '/' + path.replace(/^\/+/, '');
  if (locale === 'en') return clean;
  return clean === '/' ? '/tr/' : `/tr${clean}`;
}

/** Strip a locale prefix so a path can be re-prefixed for the other language. */
export function stripLocale(pathname: string): string {
  const p = pathname.replace(/^\/tr(?=\/|$)/, '');
  return p === '' ? '/' : p;
}

export const otherLocale = (l: Locale): Locale => (l === 'en' ? 'tr' : 'en');
export const htmlLang: Record<Locale, string> = { en: 'en', tr: 'tr' };
