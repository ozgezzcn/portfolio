/**
 * Product identity for the project visuals. Each product keeps its own accent, sampled from its
 * real screenshots, so the site palette (cyan / blue) never repaints a product.
 * - `accent`: the product's brand colour, used for light behind devices and thin rules.
 * - `text`: a lighter tint of the same hue with ≥ 7:1 contrast on --bg, for text and icons.
 * - `glow`: rgb triplet for the light behind the screens (never on top of them).
 * - `ink`: text colour on an `accent-strong` fill (primary action), ≥ 4.5:1.
 */
import type { ProjectId } from '../../content/types';

export interface ProductTone { accent: string; strong: string; text: string; glow: string; glow2: string; ink: string }

const tones: Partial<Record<ProjectId, ProductTone>> = {
  // Keşfiyat: deep workshop green (#00704F / #1C9468 in the app).
  kesfiyat: { accent: '#1c9468', strong: '#4fd9a2', text: '#7fe3bb', glow: '28, 148, 104', glow2: '79, 217, 162', ink: '#04140e' },
  // Walio: indigo of the Aurora theme, deepened by the Midnight navy.
  walio: { accent: '#5b45f0', strong: '#a59bff', text: '#b4abff', glow: '91, 69, 240', glow2: '40, 64, 160', ink: '#0d0930' },
  // Kelmino: violet game card with the green "solved" tiles and the yellow streak badge.
  kelmino: { accent: '#6a44e8', strong: '#c4b2ff', text: '#c9b9ff', glow: '106, 68, 232', glow2: '44, 197, 147', ink: '#140b33' },
};

export const toneFor = (id: ProjectId): ProductTone | undefined => tones[id];

/** Inline custom properties for a product scope (an element with `style={toneStyle(id)}`). */
export function toneStyle(id: ProjectId): string | undefined {
  const t = tones[id];
  if (!t) return undefined;
  return `--p-accent:${t.accent};--p-strong:${t.strong};--p-text:${t.text};--p-glow:${t.glow};--p-glow2:${t.glow2};--p-ink:${t.ink}`;
}
