/**
 * Renderer-side helpers shared by every WebGL scene: `serve` turns a renderer into an OffscreenCanvas
 * worker; `createLoop` is a frame loop with visibility pause and a frame-budget guard; `program`
 * compiles shaders without blocking; `context` creates the WebGL2 context every scene uses.
 */
import type { CreateRenderer, FromWorker, Renderer, ToWorker } from './types';

export function serve(create: CreateRenderer) {
  const scope = self as unknown as {
    postMessage(m: FromWorker, t?: Transferable[]): void;
    onmessage: ((e: MessageEvent<ToWorker>) => void) | null;
    close(): void;
  };
  let r: Renderer | null = null;
  const queue: ToWorker[] = [];
  const apply = (m: ToWorker) => {
    if (!r) return;
    if (m.type === 'resize') r.resize(m.width, m.height, m.dpr);
    else if (m.type === 'set') r.set(m.state);
    else if (m.type === 'pointer') r.pointer(m.x, m.y);
    else if (m.type === 'visible') r.setVisible(m.visible);
    else if (m.type === 'destroy') { r.destroy(); r = null; scope.close(); }
  };
  scope.onmessage = async (e) => {
    const m = e.data;
    if (m.type !== 'init') { if (r) apply(m); else queue.push(m); return; }
    try {
      r = await create(m.canvas, m, (name, data) => scope.postMessage({ type: 'emit', name, data }, [data.buffer]));
    } catch (err) {
      console.warn(err);
      r = null;
    }
    if (!r) { scope.postMessage({ type: 'fail' }); scope.close(); return; }
    r.resize(m.width, m.height, m.dpr);
    queue.splice(0).forEach(apply);
    scope.postMessage({ type: 'ready' });
  };
}

const raf: (cb: (t: number) => void) => number =
  typeof requestAnimationFrame === 'function' ? (cb) => requestAnimationFrame(cb) : (cb) => setTimeout(() => cb(performance.now()), 16) as unknown as number;
const caf = (id: number) => (typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame(id) : clearTimeout(id));

/**
 * Frame loop with visibility pause and a frame-budget guard: if most of ~90 frames run slow it calls
 * `onSlow(1)` (lower resolution); if that is still not enough, `onSlow(2)` and the loop stops (static frame).
 */
export function createLoop(frame: (dt: number, now: number) => void, opts: { reducedMotion: boolean; onSlow?: (level: 1 | 2) => void }) {
  let id = 0, running = false, visible = true, last = performance.now(), pending = 0;
  let frames = 0, slow = 0, level = 0;
  const tick = (now: number) => {
    const gap = now - last;
    const dt = Math.min(0.05, gap / 1000);
    last = now;
    const t0 = performance.now();
    frame(dt, now);
    if (frames < 90) {
      frames++;
      if (gap > 26 || performance.now() - t0 > 12) slow++;
      if (frames === 90 && slow > 45 && level < 2) {
        level++; frames = 0; slow = 0;
        opts.onSlow?.(level as 1 | 2);
        if (level === 2) { stop(); return; }
      }
    }
    id = running ? raf(tick) : 0;
  };
  const start = () => {
    if (running || !visible || opts.reducedMotion || level >= 2) return;
    running = true; last = performance.now(); frames = 0; slow = 0; id = raf(tick);
  };
  const stop = () => { running = false; caf(id); id = 0; };
  return {
    start,
    stop,
    /** Render one frame now (static modes, or a state change while paused). */
    once: () => {
      if (running || pending) return;
      pending = raf((now) => { pending = 0; last = now; frame(0, now); });
    },
    setVisible(v: boolean) { visible = v; if (v) start(); else stop(); },
    cancel() { stop(); if (pending) caf(pending); pending = 0; },
    get running() { return running; },
  };
}

/** Compiles and links a program without blocking (KHR_parallel_shader_compile when available). */
export async function program(gl: WebGL2RenderingContext, vert: string, frag: string): Promise<WebGLProgram | null> {
  const sh = (type: number, src: string) => { const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s); return s; };
  const vs = sh(gl.VERTEX_SHADER, vert), fs = sh(gl.FRAGMENT_SHADER, frag);
  const p = gl.createProgram()!;
  gl.attachShader(p, vs); gl.attachShader(p, fs); gl.linkProgram(p);
  const ext = gl.getExtension('KHR_parallel_shader_compile');
  if (ext) while (!gl.getProgramParameter(p, ext.COMPLETION_STATUS_KHR)) await new Promise((r) => setTimeout(r, 16));
  const ok = gl.getProgramParameter(p, gl.LINK_STATUS);
  if (!ok) console.warn(gl.getShaderInfoLog(vs) || gl.getShaderInfoLog(fs) || gl.getProgramInfoLog(p));
  gl.deleteShader(vs); gl.deleteShader(fs);
  if (!ok) { gl.deleteProgram(p); return null; }
  return p;
}

/** WebGL2 context with the settings every scene uses. Software rasterizers are refused (CSS fallback instead). */
export function context(canvas: HTMLCanvasElement | OffscreenCanvas): WebGL2RenderingContext | null {
  return (canvas as HTMLCanvasElement).getContext('webgl2', {
    antialias: false, alpha: true, premultipliedAlpha: true, depth: false, stencil: false,
    powerPreference: 'high-performance', failIfMajorPerformanceCaveat: true,
  });
}
