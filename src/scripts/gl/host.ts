/**
 * Page side: mounts a WebGL scene on a canvas. Prefers a worker with an OffscreenCanvas (context
 * creation, shader compilation and every frame stay off the main thread), falls back to the same
 * renderer on the main thread, and resolves null when WebGL is unavailable (the page keeps its
 * static fallback). Rendering pauses when none of the observed elements is on screen or the tab is
 * hidden; `destroy` releases the worker, the GL resources and every listener.
 */
import type { CreateRenderer, FromWorker, SceneState, ToWorker } from './types';

export interface SceneHandle { set(state: SceneState): void; destroy(): void }
interface Options {
  worker: () => Worker;
  fallback: () => Promise<CreateRenderer>;
  onEmit?: (name: string, data: Float32Array) => void;
  /** Elements whose visibility gates rendering (default: the canvas). Rendering runs while any is on screen. */
  observe?: Element[];
  /** Called whenever the gated visibility changes. */
  onVisible?: (visible: boolean) => void;
  reducedMotion: boolean;
  mobile: boolean;
}

export function mountScene(canvas: HTMLCanvasElement, opts: Options): Promise<SceneHandle | null> {
  const size = () => ({ width: canvas.clientWidth, height: canvas.clientHeight, dpr: window.devicePixelRatio || 1 });

  const wire = (send: (m: ToWorker) => void) => {
    const targets = opts.observe?.length ? opts.observe : [canvas];
    const onScreen = new Set<Element>();
    let shown: boolean | null = null;
    const vis = () => {
      const v = onScreen.size > 0 && !document.hidden;
      if (v === shown) return;
      shown = v;
      send({ type: 'visible', visible: v });
      opts.onVisible?.(v);
    };
    const ro = new ResizeObserver(() => send({ type: 'resize', ...size() }));
    ro.observe(canvas);
    const io = new IntersectionObserver((entries) => {
      entries.forEach((e) => (e.isIntersecting ? onScreen.add(e.target) : onScreen.delete(e.target)));
      vis();
    });
    targets.forEach((t) => io.observe(t));
    const onPointer = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      send({ type: 'pointer', x: (e.clientX / window.innerWidth - 0.5) * 2, y: (e.clientY / window.innerHeight - 0.5) * 2 });
    };
    window.addEventListener('pointermove', onPointer, { passive: true });
    document.addEventListener('visibilitychange', vis);
    return () => {
      ro.disconnect(); io.disconnect();
      window.removeEventListener('pointermove', onPointer);
      document.removeEventListener('visibilitychange', vis);
    };
  };
  const handle = (send: (m: ToWorker) => void, unwire: () => void, end: () => void): SceneHandle => {
    let alive = true;
    return {
      set: (state) => { if (alive) send({ type: 'set', state }); },
      destroy: () => { if (!alive) return; alive = false; unwire(); send({ type: 'destroy' }); end(); },
    };
  };
  const init = () => ({ ...size(), reducedMotion: opts.reducedMotion, mobile: opts.mobile });

  const onMain = async (): Promise<SceneHandle | null> => {
    const create = await opts.fallback();
    const r = await create(canvas, init(), (n, d) => opts.onEmit?.(n, d)).catch(() => null);
    if (!r) return null;
    const s = size();
    r.resize(s.width, s.height, s.dpr);
    const send = (m: ToWorker) => {
      if (m.type === 'resize') r.resize(m.width, m.height, m.dpr);
      else if (m.type === 'set') r.set(m.state);
      else if (m.type === 'pointer') r.pointer(m.x, m.y);
      else if (m.type === 'visible') r.setVisible(m.visible);
      else if (m.type === 'destroy') r.destroy();
    };
    return handle(send, wire(send), () => {});
  };

  if (!('transferControlToOffscreen' in canvas) || typeof Worker !== 'function') return onMain();
  return new Promise((resolve) => {
    let worker: Worker;
    try { worker = opts.worker(); } catch { resolve(onMain()); return; }
    const offscreen = canvas.transferControlToOffscreen();
    const send = (m: ToWorker) => worker.postMessage(m);
    let unwire = () => {};
    worker.onmessage = (e: MessageEvent<FromWorker>) => {
      const m = e.data;
      if (m.type === 'emit') opts.onEmit?.(m.name, m.data);
      else if (m.type === 'ready') { unwire = wire(send); resolve(handle(send, () => unwire(), () => setTimeout(() => worker.terminate(), 100))); }
      else { worker.terminate(); resolve(null); } // the canvas was transferred, so no main-thread retry
    };
    worker.onerror = () => { worker.terminate(); resolve(null); };
    worker.postMessage({ type: 'init', canvas: offscreen, ...init() } satisfies ToWorker, [offscreen]);
  });
}
