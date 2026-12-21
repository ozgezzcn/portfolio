/**
 * Story controller: native scroll → chapter progress, nav state, reveals, the architecture
 * diagram, the signature stage and the lazy Lab. No scroll-jacking: it only reads positions.
 *
 * Stage: three aria-hidden slots reserve space in the layout (hero, explode, map). The WebGL scene
 * is fitted into a blend of their live rectangles, driven by two progress values:
 *   e  0 → 1  from the top of the page until the explode slot is centred in the viewport;
 *   m  0 → 1  from there until the map is in place (centred, or under the header if taller).
 * In two-column layouts the stack is one object travelling down the text-free right column: hero
 * slot → explode slot → a landing rectangle (below the architecture copy, left of the detail panel)
 * → the map. `ma` is the share of m spent reaching the landing. In one column it stays in its slots.
 * The scene renders only while the hero or the architecture chapter is on screen.
 */
import type { SceneHandle } from './gl/host';
import './menu';

const root = document.documentElement;
const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
const narrow = window.matchMedia('(max-width: 760px)');
const columns = window.matchMedia('(max-width: 719.98px)'); // map lanes as columns (Architecture.astro)
const twoCol = window.matchMedia('(min-width: 960px)'); // hero and architecture intro side by side (Hero/Architecture.astro)
const chapters = Array.from(document.querySelectorAll<HTMLElement>('[data-chapter]'));
const navLinks = Array.from(document.querySelectorAll<HTMLAnchorElement>('[data-nav]'));
const nowN = document.querySelector<HTMLElement>('[data-now-n]');
const nowLabel = document.querySelector<HTMLElement>('[data-now-label]');
const progress = document.querySelector<HTMLElement>('[data-progress]');

let tops: number[] = [];
let vh = window.innerHeight;
let current = -1;
/* Stage state (declared first: selection and measuring talk to the scene once it exists). */
let scene: SceneHandle | null = null;
let stageOn = false;
let labels: Float32Array | null = null;
let cardKey = '';
let pulses = 0;

const clamp = (x: number) => Math.min(1, Math.max(0, x));
const smooth = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };

function measure() {
  vh = window.innerHeight;
  tops = chapters.map((c) => c.getBoundingClientRect().top + window.scrollY);
  measureCards();
}

/** Continuous chapter progress (0 … n-1) from scroll. */
function chapterProgress() {
  const y = window.scrollY + vh * 0.55;
  let p = 0;
  for (let i = 1; i < tops.length; i++) p += smooth(tops[i]! - vh * 0.45, tops[i]! + vh * 0.2, y);
  return p;
}

function update() {
  ticking = false;
  const idx = Math.round(chapterProgress());
  if (idx !== current) {
    current = idx;
    const id = chapters[idx]?.dataset.chapter ?? 'signal';
    root.dataset.scene = id;
    navLinks.forEach((l) => (l.dataset.nav === id ? l.setAttribute('aria-current', 'location') : l.removeAttribute('aria-current')));
    const link = navLinks.find((l) => l.dataset.nav === id);
    if (nowN && nowLabel && link) {
      nowN.textContent = link.querySelector('[aria-hidden]')?.textContent ?? '';
      nowLabel.textContent = link.querySelector('.menu__label')?.textContent ?? link.textContent?.replace(/^\d+/, '') ?? '';
    }
  }
  const max = root.scrollHeight - vh;
  progress?.style.setProperty('--p', String(max > 0 ? Math.min(1, window.scrollY / max) : 0));
  if (scene && stageOn) updateStage();
}
let ticking = false;
const request = () => { if (!ticking) { ticking = true; requestAnimationFrame(update); } };

/* ---------- reveals ---------- */
// A fully clip-path'ed element never intersects, so line reveals are observed through their parent.
const revealTargets = new Map<Element, Element[]>();
document.querySelectorAll('[data-reveal], [data-reveal-lines]').forEach((el) => {
  const target = el.hasAttribute('data-reveal-lines') ? el.parentElement ?? el : el;
  revealTargets.set(target, [...(revealTargets.get(target) ?? []), el]);
});
const io = new IntersectionObserver(
  (entries) => entries.forEach((e) => {
    if (!e.isIntersecting) return;
    revealTargets.get(e.target)?.forEach((el) => el.classList.add('is-in'));
    io.unobserve(e.target);
  }),
  { rootMargin: '0px 0px -8% 0px', threshold: 0 },
);
revealTargets.forEach((_, target) => io.observe(target));
root.classList.add('story-ready');

/* ---------- architecture: select a component, show its detail, highlight its connections ---------- */
const nodeBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-arch-node]'));
const details = Array.from(document.querySelectorAll<HTMLElement>('[data-detail]'));
const routes = Array.from(document.querySelectorAll<SVGElement>('[data-edge]'));
const idxOf = (b: HTMLElement) => Number(b.dataset.archNode);
const linksOf = (i: number) => (nodeBtns.find((b) => idxOf(b) === i)?.dataset.linked ?? '').split(',').filter(Boolean).map(Number);
let sel = Math.max(0, nodeBtns.findIndex((b) => b.getAttribute('aria-pressed') === 'true'));
sel = nodeBtns[sel] ? idxOf(nodeBtns[sel]!) : 0;
let hov = -1;

function select(i: number) {
  sel = i;
  const near = linksOf(i);
  nodeBtns.forEach((b) => {
    const j = idxOf(b);
    b.setAttribute('aria-pressed', String(j === i));
    b.classList.toggle('is-dim', j !== i && !near.includes(j));
  });
  details.forEach((d) => d.classList.toggle('is-on', Number(d.dataset.detail) === i));
  routes.forEach((r) => {
    const [a, b] = (r.dataset.edge ?? '').split(',').map(Number);
    const hot = a === i || b === i;
    r.classList.toggle('is-hot', hot);
    r.classList.toggle('is-dim', !hot);
  });
  scene?.set({ sel, hov });
}
nodeBtns.forEach((btn) => {
  const i = idxOf(btn);
  btn.addEventListener('click', () => select(i));
  btn.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') { hov = i; scene?.set({ hov }); } });
  btn.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') { hov = -1; scene?.set({ hov }); } });
});
if (nodeBtns.length) select(sel);

/* ---------- signature stage ---------- */
const stage = document.querySelector<HTMLElement>('[data-stage]');
const canvas = document.querySelector<HTMLCanvasElement>('[data-core]');
const tagLayer = document.querySelector<HTMLElement>('[data-layer-labels]');
const tags = tagLayer ? Array.from(tagLayer.children) as HTMLElement[] : [];
const slotHero = document.querySelector<HTMLElement>('[data-slot="hero"]');
const slotExplode = document.querySelector<HTMLElement>('[data-slot="explode"]');
const slotMap = document.querySelector<HTMLElement>('[data-slot="map"]');
const archMap = document.querySelector<HTMLElement>('[data-arch-map]');
const archCopy = document.querySelector<HTMLElement>('[data-arch-copy]');
const archDetail = document.getElementById('arch-detail');
const heroSec = document.getElementById('signal');
const archSec = document.getElementById('architecture');

/*
 * The map lays out lazily (content-visibility). Reading rectangles inside it before then would force
 * that layout early, so the map slot is only measured once the map is near the viewport.
 */
let mapNear = !archMap;
if (archMap) new IntersectionObserver(([en]) => {
  mapNear = !!en?.isIntersecting;
  if (mapNear) requestAnimationFrame(() => { measureCards(); request(); });
}, { rootMargin: '60% 0px' }).observe(archMap);

/** Card rectangles relative to the map slot: the blueprint tiles are fitted under them. */
function measureCards() {
  if (!scene || !slotMap || !mapNear) return;
  const base = slotMap.getBoundingClientRect();
  const s: Record<string, number> = { lay: columns.matches ? 1 : 0 };
  nodeBtns.forEach((b) => {
    const r = b.getBoundingClientRect(), i = idxOf(b);
    s[`c${i}x`] = r.left - base.left; s[`c${i}y`] = r.top - base.top; s[`c${i}w`] = r.width; s[`c${i}h`] = r.height;
  });
  const key = Object.values(s).map((v) => v.toFixed(1)).join();
  if (key !== cardKey) { cardKey = key; scene.set(s); }
}

function updateStage() {
  if (!scene || !slotHero || !slotExplode || !slotMap) return;
  const sy = window.scrollY;
  const h = slotHero.getBoundingClientRect(), x = slotExplode.getBoundingClientRect();
  const a = mapNear || !archMap ? slotMap.getBoundingClientRect() : archMap.getBoundingClientRect();
  const head = parseFloat(getComputedStyle(root).scrollPaddingTop) || 64;
  // e: until the explode slot is centred; m: until the map is about centred (or just under the header when taller).
  const e0 = x.top + sy + x.height / 2 - vh / 2;
  const e = e0 > 1 ? clamp(sy / e0) : 1;
  const m1 = a.top + sy - Math.max(head, (vh - a.height) / 2 + vh * 0.08); // in place a little below centre
  const m = m1 > e0 ? clamp((sy - e0) / (m1 - e0)) : sy >= m1 ? 1 : 0;
  // Landing: the explode slot moved below the copy and narrowed to end before a detail panel beside the map.
  const path = twoCol.matches;
  let sTop = x.top, sRight = x.right, sH = x.height, ma = 0;
  if (path && archCopy) {
    sTop = Math.max(x.top, archCopy.getBoundingClientRect().bottom + 24);
    if (mapNear && archDetail) {
      const d = archDetail.getBoundingClientRect();
      if (d.left >= a.right - 1) sRight = Math.min(sRight, d.left - 24);
    }
    // As tall as the exploded stack is at that width (renderer: 2.75 wide × 3.75 tall), so it hangs from sTop.
    sH = Math.min(x.height, (sRight - x.left) * 1.36);
    const travel = a.top + a.height / 2 - (x.top + x.height / 2);
    ma = travel > 1 ? Math.min(0.8, Math.max(0, (sTop + sH / 2 - (x.top + x.height / 2)) / travel)) : 0;
  }
  const mB = clamp((m - ma) / (1 - ma));
  scene.set({
    e, m, path: path ? 1 : 0, ma,
    hx: h.left, hy: h.top, hw: h.width, hh: h.height,
    xx: x.left, xy: x.top, xw: x.width, xh: x.height,
    sx: x.left, sy: sTop, sw: Math.max(1, sRight - x.left), sh: sH,
    ax: a.left, ay: a.top, aw: a.width, ah: a.height,
  });
  // Tags follow the exploded layers (and leave before the stack moves on); the diagram's labels assemble with the blueprint.
  const lo = smooth(0.35, 0.8, e) * (1 - smooth(0, 0.12, m)) * (labels?.[tags.length * 2] ?? 0);
  if (tagLayer) tagLayer.style.opacity = lo.toFixed(3);
  archMap?.style.setProperty('--m', smooth(0.72, 1, mB).toFixed(3));
  if (labels && lo > 0.001) {
    tags.forEach((el, i) => { el.style.transform = `translate3d(${labels![i * 2]!.toFixed(1)}px, ${labels![i * 2 + 1]!.toFixed(1)}px, 0)`; });
  }
}

function bootStage() {
  if (!stage || !canvas || !heroSec || !archSec || reduce.matches) return;
  import('./gl/host')
    .then(({ mountScene }) => mountScene(canvas, {
      worker: () => new Worker(new URL('./core/worker.ts', import.meta.url), { type: 'module' }),
      fallback: () => import('./core/renderer').then((m) => m.createRenderer),
      observe: [heroSec, archSec],
      reducedMotion: false,
      mobile: narrow.matches,
      onVisible: (v) => {
        stageOn = v;
        if (v) stage.dataset.on = ''; else delete stage.dataset.on;
        if (v) request();
      },
      onEmit: (name, data) => {
        if (name === 'labels') { labels = data; request(); }
        // GPU context lost: the static drawing stands in until the renderer has rebuilt itself.
        else if (name === 'context') { root.classList.toggle('has-core', data[0] === 1); if (data[0] === 1) request(); }
      },
    }))
    .then((h) => {
      if (!h) return; // no WebGL: the static SVG stack and diagram stay
      scene = h;
      root.classList.add('has-core');
      scene.set({ sel, hov });
      measure();
      updateStage();
      // A page kept in the back/forward cache is frozen as is and resumes on return: release only on a real unload.
      window.addEventListener('pagehide', (e) => { if (!e.persisted) { scene?.destroy(); scene = null; } });
    })
    .catch(() => { /* static fallback stays */ });
}

/* ---------- lab (lazy) ---------- */
const lab = document.querySelector<HTMLElement>('[data-lab]');
if (lab) {
  const labIo = new IntersectionObserver((entries) => {
    if (!entries.some((e) => e.isIntersecting)) return;
    labIo.disconnect();
    import('./lab/view').then(({ mountLab }) => {
      // An alert in the Lab pulses the routes, but only if the stage is alive and on screen.
      const dispose = mountLab(lab, { reduced: reduce.matches, onAlert: () => { if (scene && stageOn) scene.set({ pulse: ++pulses }); } });
      window.addEventListener('pagehide', (e) => { if (!e.persisted) dispose(); });
    }).catch(() => {});
  }, { rootMargin: '600px 0px' });
  labIo.observe(lab);
}

measure();
update();
window.addEventListener('scroll', request, { passive: true });
window.addEventListener('resize', () => { measure(); request(); });
window.addEventListener('pageshow', (e) => { if (e.persisted) { measure(); request(); } });
new ResizeObserver(() => { measure(); request(); }).observe(document.querySelector('main') ?? document.body);

const idle = (cb: () => void) =>
  'requestIdleCallback' in window ? window.requestIdleCallback(cb, { timeout: 2000 }) : setTimeout(cb, 600);
if (document.readyState === 'complete') idle(bootStage);
else window.addEventListener('load', () => idle(bootStage), { once: true });
