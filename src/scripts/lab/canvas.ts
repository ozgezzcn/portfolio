/**
 * Engineering Lab canvas: draws the engine as a light, readable blueprint. Every state carries a
 * shape, a line style or a text label, never colour alone:
 *   event ● · alert ■ · waiting for redelivery ○ (amber ring) · malformed ◇ · dead-lettered ◆
 *   worker down: dashed outline + "✕ down" · failover: dashed arrow "P2 → W3".
 * Horizontal on wide canvases, vertical (stages as rows) on narrow ones so nothing has to shrink
 * below a readable size. Long callouts live in the DOM status pills, not on the canvas.
 */
import { LANES, STAGE_COUNT, U, type Engine, type Ev } from './engine';
import { fill, type LabStrings } from './strings';
import type { Trace } from './trace';

/* Palette for the light instrument surface (mirrors tokens.css: --ink*, *-ink states). `panel` is the
 * instrument's card colour in Lab.astro (--paper-2 mixed 50 % toward --paper). */
const K = {
  ink: '#0a1324', inkMuted: '#33435a', inkSubtle: '#55657c',
  link: '#a9b6c7', guide: '#dfe5ee', band: 'rgba(36, 86, 214, 0.07)', panel: '#f4f7fa',
  ok: '#00857a', okInk: '#00756c', blue: '#2456d6', blueInk: '#2456d6',
  warn: '#c27100', warnInk: '#8a5000', danger: '#d92d3a', dangerInk: '#b42318', dangerBg: '#fff4f4',
};
const MONO = '"Geist Mono", ui-monospace, "Cascadia Mono", monospace';

export interface DrawState {
  selected: number;
  clock: number;
  restartedAt: number;
  alertAt: number;
  trace: Trace | null;
  reduced: boolean;
}

export function createRenderer(canvas: HTMLCanvasElement, engine: Engine, S: LabStrings) {
  const g = canvas.getContext('2d', { alpha: false });
  let W = 0, H = 0, dpr = 1, vertical = false;
  const up = (s: string) => s.toLocaleUpperCase(S.lang);
  const stageLabels = S.stages.map((s, i) => `${String(i + 1).padStart(2, '0')} ${up(s.label)}`);

  /* ---------- layout: engine (u, v) → canvas px ---------- */
  const pad = { l: 22, r: 22, t: 44, b: 30 };
  let xc = 0, lane = 0;
  function P(u: number, v: number): [number, number] {
    if (!vertical) return [pad.l + u * (W - pad.l - pad.r), pad.t + ((v + 0.8) / 2.1) * (H - pad.t - pad.b)];
    const y = 6 + u * (H - 12);
    let x: number;
    if (v <= 0.62) x = xc + (v / 0.62) * lane;
    else if (v <= 1.02) x = xc + lane + ((v - 0.62) / 0.4) * (W - 46 - xc - lane);
    else x = W - 46 + (v - 1.02) * 120;
    return [x, y];
  }
  /** Processing events sit inside their worker box, left of the label. */
  function place(e: Ev): [number, number] {
    const [u, v] = engine.posOf(e);
    const [x, y] = P(u, v);
    const inBox = e.phase === 'processing' || e.phase === 'stalled';
    return inBox ? [x - workerBox().w / 2 + 9, y] : [x, y];
  }
  const span = () => (vertical ? (H - 12) / STAGE_COUNT : (W - pad.l - pad.r) / STAGE_COUNT);
  const workerBox = () => (vertical ? { w: Math.min(56, lane * 0.92), h: 24 } : { w: Math.min(92, span() * 0.78), h: 28 });

  function resize(w: number, h: number) {
    W = w; H = h; vertical = W < 600;
    xc = W * 0.42; lane = Math.min(W * 0.24, 82);
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
  }

  /* ---------- primitives ---------- */
  const rr = (x: number, y: number, w: number, h: number, r: number) => { g!.beginPath(); g!.roundRect(x, y, w, h, r); };
  function text(s: string, x: number, y: number, color: string, size = 11, align: CanvasTextAlign = 'center', weight = 500) {
    g!.font = `${weight} ${size}px ${MONO}`;
    g!.fillStyle = color; g!.textAlign = align; g!.fillText(s, x, y);
  }
  /** Small boxed label with a white backing so it stays legible over lines. */
  function tag(s: string, x: number, y: number, color: string, align: CanvasTextAlign = 'center') {
    g!.font = `600 10.5px ${MONO}`;
    const w = g!.measureText(s).width + 10;
    let left = align === 'center' ? x - w / 2 : align === 'left' ? x : x - w;
    left = Math.max(3, Math.min(W - w - 3, left));
    rr(left, y - 9, w, 17, 3); g!.fillStyle = K.panel; g!.fill(); g!.strokeStyle = color; g!.lineWidth = 1; g!.stroke();
    g!.fillStyle = color; g!.textAlign = 'center'; g!.fillText(s, left + w / 2, y + 3.5);
  }
  function diamond(x: number, y: number, s: number) {
    g!.beginPath(); g!.moveTo(x, y - s); g!.lineTo(x + s, y); g!.lineTo(x, y + s); g!.lineTo(x - s, y); g!.closePath();
  }
  function link(a: [number, number], b: [number, number], dash: number[] = [], color = K.link, width = 1.25) {
    g!.strokeStyle = color; g!.lineWidth = width; g!.setLineDash(dash);
    g!.beginPath(); g!.moveTo(a[0], a[1]);
    if (vertical) { const my = (a[1] + b[1]) / 2; g!.bezierCurveTo(a[0], my, b[0], my, b[0], b[1]); }
    else { const mx = (a[0] + b[0]) / 2; g!.bezierCurveTo(mx, a[1], mx, b[1], b[0], b[1]); }
    g!.stroke(); g!.setLineDash([]);
  }
  function arrowHead(x: number, y: number, angle: number, color: string) {
    g!.save(); g!.translate(x, y); g!.rotate(angle);
    g!.beginPath(); g!.moveTo(0, 0); g!.lineTo(-7, -3.5); g!.lineTo(-7, 3.5); g!.closePath();
    g!.fillStyle = color; g!.fill(); g!.restore();
  }

  /* ---------- scene ---------- */
  function draw(st: DrawState) {
    if (!g || !W) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = K.panel; g.fillRect(0, 0, W, H);
    g.textBaseline = 'alphabetic';
    const sp = span();

    // Stage bands, guides and labels. The selected stage gets a tinted band and a bold label.
    for (let i = 0; i < STAGE_COUNT; i++) {
      const [x, y] = P(U(i), 0);
      const hi = i === st.selected;
      if (hi) {
        g.fillStyle = K.band;
        if (vertical) g.fillRect(0, y - sp / 2, W, sp); else g.fillRect(x - sp / 2, 0, sp, H);
      }
      if (i > 0) {
        g.strokeStyle = K.guide; g.lineWidth = 1; g.setLineDash([2, 4]);
        g.beginPath();
        if (vertical) { g.moveTo(0, y - sp / 2); g.lineTo(W, y - sp / 2); } else { g.moveTo(x - sp / 2, 0); g.lineTo(x - sp / 2, H); }
        g.stroke(); g.setLineDash([]);
      }
      const color = hi ? K.blueInk : K.inkSubtle, weight = hi ? 650 : 500;
      if (vertical) text(stageLabels[i]!, 8, y - sp / 2 + 12, color, 9.5, 'left', weight);
      else text(stageLabels[i]!, x, 24, color, 10.5, 'center', weight);
    }

    // Links. A stopped worker's links turn dashed.
    const wb = workerBox();
    link(P(U(0) - 0.06, 0), P(U(1), 0));
    for (let w = 0; w < 3; w++) {
      const dash = engine.alive[w] ? [] : [4, 4];
      link(P(U(1), 0), P(U(2), LANES[w]!), dash);
      link(P(U(2), LANES[w]!), P(U(3), 0), dash);
    }
    link(P(U(3), 0), P(U(4), 0)); link(P(U(4), 0), P(U(5), 0));

    // Retry path (dashed amber) back from the workers to the queue.
    const ra = P(U(2), LANES[2]!), rb = P(U(1) + 0.03, 0.66), rc = P((U(1) + U(2)) / 2, 0.92);
    g.strokeStyle = K.warn; g.lineWidth = 1.25; g.setLineDash([5, 4]);
    g.beginPath();
    if (vertical) { g.moveTo(ra[0] + wb.w / 2, ra[1]); g.quadraticCurveTo(rc[0], rc[1], rb[0] + 6, rb[1] + 10); }
    else { g.moveTo(ra[0] - 6, ra[1] + wb.h / 2); g.quadraticCurveTo(rc[0], rc[1], rb[0], rb[1] + 6); }
    g.stroke(); g.setLineDash([]);
    // On narrow canvases the retry label is left to the legend and the status pill (no room without overlap).
    if (!vertical) text(`↺ ${S.canvas.retry}`, rc[0] - 4, rc[1] + 2, K.warnInk, 10.5, 'center', 600);

    // Dead-letter queue: dashed red box; the markers inside are the dead-lettered events.
    const dl = P((U(1) + U(2)) / 2, 1.07);
    const dw = vertical ? 44 : Math.min(130, sp * 1.05), dh = vertical ? Math.min(64, sp * 0.9) : 36;
    rr(dl[0] - dw / 2, dl[1] - dh / 2, dw, dh, 4);
    g.fillStyle = K.dangerBg; g.fill();
    g.strokeStyle = K.danger; g.lineWidth = 1.25; g.setLineDash([4, 3]); g.stroke(); g.setLineDash([]);
    const dlqLabel = `${S.canvas.dlq} ${engine.counters.dlq}`;
    if (vertical) text(dlqLabel, dl[0], dl[1] + dh / 2 + 13, K.dangerInk, 10.5, 'center', 650);
    else text(dlqLabel, dl[0], dl[1] + dh / 2 + 14, K.dangerInk, 11, 'center', 650);

    // Nodes for collect, correlate, index, observe.
    for (const i of [0, 3, 4, 5]) {
      const [x, y] = P(U(i), 0);
      g.beginPath(); g.arc(x, y, 8, 0, Math.PI * 2); g.fillStyle = K.panel; g.fill();
      g.strokeStyle = i === st.selected ? K.blueInk : K.inkMuted; g.lineWidth = 1.5; g.stroke();
      if (i === 3 && !st.reduced) {
        const k = (st.clock - st.alertAt) / 0.7;
        if (k >= 0 && k < 1) {
          g.beginPath(); g.arc(x, y, 8 + k * 14, 0, Math.PI * 2);
          g.strokeStyle = `rgba(36, 86, 214, ${0.6 * (1 - k)})`; g.lineWidth = 1.5; g.stroke();
        }
      }
    }

    // Queue: a box spanning the lanes; depth label turns bold with ▲ under a burst.
    const [qx, qy] = P(U(1), 0);
    const qa = P(U(1), -0.62), qb = P(U(1), 0.62);
    const qw = vertical ? qb[0] - qa[0] + 24 : 56, qh = vertical ? Math.min(34, sp * 0.45) : qb[1] - qa[1] + 18;
    rr(qx - qw / 2, qy - qh / 2, qw, qh, 4); g.fillStyle = K.panel; g.fill();
    g.strokeStyle = st.selected === 1 ? K.blueInk : K.inkMuted; g.lineWidth = 1.25; g.stroke();
    const depth = engine.queueDepth(), high = depth >= 8;
    const qLabel = `${up(S.canvas.queue)} ${depth}${high ? ' ▲' : ''}`;
    if (vertical) text(qLabel, qx + qw / 2 - 2, qy - qh / 2 - 5, high ? K.warnInk : K.inkMuted, 10, 'right', high ? 700 : 600);
    else text(qLabel, qx, qy + qh / 2 + 15, high ? K.warnInk : K.inkMuted, 11, 'center', high ? 700 : 600);

    // Workers with the partitions they own.
    const since = st.clock - st.restartedAt;
    for (let w = 0; w < 3; w++) {
      const [x, y] = P(U(2), LANES[w]!);
      const alive = engine.alive[w];
      rr(x - wb.w / 2, y - wb.h / 2, wb.w, wb.h, 4);
      g.fillStyle = alive ? K.panel : K.dangerBg; g.fill();
      g.setLineDash(alive ? [] : [4, 3]);
      g.strokeStyle = alive ? (st.selected === 2 ? K.blueInk : K.inkMuted) : K.danger; g.lineWidth = alive ? 1.25 : 1.5; g.stroke(); g.setLineDash([]);
      text(alive ? `W${w + 1}` : `W${w + 1} ✕`, x + (alive ? 6 : 0), y + 4, alive ? K.ink : K.dangerInk, vertical ? 11 : 11.5, 'center', 650);
      const parts = engine.owner.map((o, p) => (o === w ? `P${p + 1}` : '')).filter(Boolean).join(' ');
      let sub = alive ? parts || S.canvas.idle : up(S.canvas.down), subColor = alive ? K.inkSubtle : K.dangerInk;
      if (alive && w === 1 && since >= 0 && since < 4) { sub = `${parts} ✓ ${S.canvas.back}`; subColor = K.okInk; }
      if (vertical) text(sub, x, y + wb.h / 2 + 12, subColor, 9.5, 'center', 600);
      else text(sub, x, y + wb.h / 2 + 13, subColor, 10.5, 'center', 600);
    }

    // Failover: partition 2 now consumed by worker 3 → a dashed arrow from W2 to W3.
    if (!engine.alive[1] && engine.owner[1] !== 1) {
      const to = engine.owner[1]!;
      const [x2, y2] = P(U(2), LANES[1]!), [x3, y3] = P(U(2), LANES[to]!);
      g.strokeStyle = K.blue; g.lineWidth = 1.5; g.setLineDash([5, 3]);
      g.beginPath();
      if (vertical) {
        const y0 = y2 + wb.h / 2 + 17, yb = y0 + 12;
        g.moveTo(x2 + 10, y0); g.bezierCurveTo(x2 + 10, yb, x3 - 10, yb, x3 - 10, y0 + 1);
        g.stroke(); g.setLineDash([]);
        arrowHead(x3 - 10, y0 + 1, -Math.PI / 2 - 0.35, K.blue);
      } else {
        const xr = x2 + wb.w / 2 + 26;
        g.moveTo(x2 + wb.w / 2 + 2, y2); g.bezierCurveTo(xr, y2, xr, y3, x3 + wb.w / 2 + 2, y3 - 6);
        g.stroke(); g.setLineDash([]);
        arrowHead(x3 + wb.w / 2 + 2, y3 - 6, Math.PI + 0.35, K.blue);
        tag(`P2 → W${to + 1}`, xr + 4, (y2 + y3) / 2, K.blueInk, 'left');
      }
    }

    // Trail of the traced event.
    const tr = st.trace;
    if (tr && tr.trail.length > 1) {
      g.strokeStyle = 'rgba(194, 113, 0, 0.6)'; g.lineWidth = 1.5; g.setLineDash([2, 3]);
      g.beginPath(); tr.trail.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.stroke(); g.setLineDash([]);
    }

    // Events.
    const r = vertical ? 3.6 : 4.2;
    let traced: [number, number] | null = null;
    for (const e of engine.events) {
      const [x, y] = place(e);
      if (tr && e.id === tr.id) {
        traced = [x, y];
        if (!tr.result) { tr.trail.push([x, y]); if (tr.trail.length > 48) tr.trail.shift(); }
      }
      g.globalAlpha = Math.max(0, Math.min(1, e.fade));
      const dead = e.phase === 'dlq' || e.phase === 'toDlq';
      const waiting = e.phase === 'stalled' || e.phase === 'retry';
      if (dead) { diamond(x, y, r + 1.6); g.fillStyle = K.danger; g.fill(); }
      else if (e.poison) { diamond(x, y, r + 1.8); g.fillStyle = K.panel; g.fill(); g.strokeStyle = K.danger; g.lineWidth = 1.75; g.stroke(); }
      else if (waiting) { g.beginPath(); g.arc(x, y, r + 1, 0, Math.PI * 2); g.fillStyle = K.panel; g.fill(); g.strokeStyle = K.warn; g.lineWidth = 2; g.stroke(); }
      else if (e.alert) { const s = r + 0.6; g.fillStyle = K.blue; g.fillRect(x - s, y - s, s * 2, s * 2); }
      else { g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fillStyle = K.ok; g.fill(); }
    }
    g.globalAlpha = 1;

    // Traced event: ring plus a short id tag. The full explanation is in the status pill.
    if (tr && traced) {
      const [x, y] = traced;
      const color = tr.result === 'dlq' ? K.dangerInk : tr.result === 'indexed' ? K.okInk : K.warnInk;
      g.beginPath(); g.arc(x, y, r + 6, 0, Math.PI * 2); g.strokeStyle = color; g.lineWidth = 1.5; g.stroke();
      if (!vertical) {
        const what = tr.result === 'dlq' ? S.canvas.deadLettered : tr.result === 'indexed' ? S.canvas.indexedAfter
          : tr.phase === 'stalled' ? S.canvas.waitingAck : tr.poison ? fill(S.canvas.attempt, { a: Math.min(3, tr.attempts + 1) }) : S.canvas.retry;
        tag(`#${tr.id} ${what}`, x, Math.max(42, y - 20), color);
      }
    }
  }

  return { resize, draw, place, get size() { return [W, H] as const; } };
}

export type Renderer = ReturnType<typeof createRenderer>;
