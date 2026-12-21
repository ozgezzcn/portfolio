/**
 * "The Stack" model, shared by the WebGL renderer and the static (no-WebGL / no-JS) fallbacks.
 * The eight system components (`archNodes`, in order) are the eight layers of the hero stack and
 * the eight tiles of the architecture blueprint; the nine `archEdges` are the routes between them.
 * Pure data and geometry: no DOM, safe to import at build time and in a worker.
 */
import { archEdges, archNodes } from '../../content/shared';

export const N = archNodes.length; // 8
const IDX = new Map(archNodes.map((n, i) => [n.id, i] as const));
export const EDGES: [number, number][] = archEdges.map(([a, b]) => [IDX.get(a)!, IDX.get(b)!]);
/** 0 = request path, 1 = event path. */
export const LANE = archNodes.map((n) => (n.lane === 'request' ? 0 : 1));
/** Position of a node within its lane (0…3, in the direction of the flow). */
export const SLOT = archNodes.map((n, i) => archNodes.slice(0, i).filter((m) => m.lane === n.lane).length);
/** Short technical code shown on the diagram: R1…R4 on the request path, E1…E4 on the event path. */
export const code = (i: number) => `${LANE[i] === 0 ? 'R' : 'E'}${SLOT[i]! + 1}`;
/** Nodes directly connected to `i`, in either direction. */
export const linked = (i: number) => EDGES.filter(([a, b]) => a === i || b === i).map(([a, b]) => (a === i ? b : a));

/** Where each route pierces the layers of the compact stack (layer-local u, v in -1…1), per edge. */
export const VIA: [number, number][] = [
  [-0.7, -0.58], [-0.18, -0.74], [0.5, -0.62],
  [-0.66, 0.46], [0.02, 0.7], [0.7, 0.4],
  [-0.22, 0.12], [0.26, -0.16], [0.12, 0.34],
];

/**
 * Cross-lane routes in the blueprint. `a`/`b`: leg offset at the source/target tile along the lane,
 * as a fraction of the slot pitch; `t`: the corridor between the lanes, 0 = request lane centre line,
 * 1 = event lane centre line. Chosen so legs never overlap and only the unavoidable crossing remains.
 */
export const CROSS: Record<string, { a: number; b: number; t: number }> = {
  [`${IDX.get('search')}-${IDX.get('api')}`]: { a: -0.1, b: 0.1, t: 0.43 },
  [`${IDX.get('realtime')}-${IDX.get('modular')}`]: { a: 0, b: 0.14, t: 0.5 },
  [`${IDX.get('modular')}-${IDX.get('broker')}`]: { a: 0.02, b: -0.1, t: 0.57 },
};
export const crossOf = (k: number) => {
  const [a, b] = EDGES[k]!;
  return LANE[a] !== LANE[b] ? CROSS[`${a}-${b}`] ?? { a: 0, b: 0, t: 0.5 } : null;
};

/**
 * Static diagram routes (fallback SVG), in percent of the card area.
 * 'row': lanes are rows (request on top), cards `cardH` tall with a `corridor` between the rows.
 * 'col': lanes are columns (request on the left) with a 12 % gap, cards `cardH` tall, `gap` apart.
 */
export function staticRoutes(layout: 'row' | 'col', g: { cardH: number; corridor?: number; gap?: number }): string[] {
  const at = (lane: number, s: number, across: number | null, along = 0): [number, number] => {
    if (layout === 'row') {
      const total = g.cardH * 2 + (g.corridor ?? 0);
      const yR = (g.cardH / 2 / total) * 100, yE = 100 - yR;
      return [12.5 + 25 * (s + along), across === null ? (lane === 0 ? yR : yE) : yR + (yE - yR) * across];
    }
    const pitch = g.cardH + (g.gap ?? 0), total = g.cardH * 4 + (g.gap ?? 0) * 3;
    const xR = 22, xE = 78;
    return [across === null ? (lane === 0 ? xR : xE) : xR + (xE - xR) * across, ((g.cardH / 2 + (s + along) * pitch) / total) * 100];
  };
  return EDGES.map(([a, b], k) => {
    const c = crossOf(k);
    const pts = c
      ? [at(LANE[a]!, SLOT[a]!, null, c.a), at(LANE[a]!, SLOT[a]!, c.t, c.a), at(LANE[b]!, SLOT[b]!, c.t, c.b), at(LANE[b]!, SLOT[b]!, null, c.b)]
      : [at(LANE[a]!, SLOT[a]!, null), at(LANE[b]!, SLOT[b]!, null)];
    return pts.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(' ');
  });
}

/**
 * Static isometric drawing of the stack (fallback for no WebGL, reduced motion and no JS).
 * Returns per-layer polygons (top face and the two visible sides) in a 400 × `h` viewBox.
 */
export function isoStack(opts: { gap: number; split: number; half: number; h: number; cx?: number }) {
  const S = 112, cx = opts.cx ?? 200;
  const top = (opts.gap * 7 + opts.split) / 2;
  const th = 0.05;
  const iso = (x: number, y: number, z: number): string => `${((x - z) * 0.866 * S + cx).toFixed(1)},${((x + z) * 0.5 * S - y * S + opts.h / 2).toFixed(1)}`;
  return archNodes.map((n, i) => {
    const y = top - i * opts.gap - (i >= 4 ? opts.split : 0);
    const h = opts.half;
    const t = y + th / 2, b = y - th / 2;
    return {
      lane: n.lane,
      top: [iso(-h, t, -h), iso(h, t, -h), iso(h, t, h), iso(-h, t, h)].join(' '),
      left: [iso(-h, t, h), iso(h, t, h), iso(h, b, h), iso(-h, b, h)].join(' '),
      right: [iso(h, t, -h), iso(h, t, h), iso(h, b, h), iso(h, b, -h)].join(' '),
      /** Label anchor: the right-most corner of the top face. */
      label: iso(h, t, -h).split(',').map(Number) as [number, number],
    };
  });
}
