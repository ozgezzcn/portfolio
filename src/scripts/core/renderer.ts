/**
 * "The Stack" — the site's signature scene (WebGL2; runs in a worker when possible).
 *
 *   e = 0        compact stack in the hero: eight slabs, one per system component, routes piercing them
 *   e = 1        exploded: the slabs separate (each labelled in HTML), the camera lowers and turns
 *   m = 1        blueprint: the camera settles almost top-down and every slab lands under its HTML
 *                card in the architecture diagram, on one of two lane planes; routes carry packets.
 *
 * Framing: the page reports slot rectangles (hero h, explode x, landing s, map a; CSS px in canvas
 * space, live, so a blend of two framings is a position on the page, not on the screen).
 *   path = 1 (two-column layouts): ONE object travels. Its camera is a continuous blend
 *            hero → explode (by e) → landing (by m, until ma) → map (by the rest of m). The page keeps
 *            the right column free of text between the slots, and the landing slot sits below the
 *            architecture copy and left of the detail panel, so the path never crosses copy.
 *   path = 0 (one column): the stack is locked to the hero slot, then to the explode slot. The two
 *            never draw together: one fades out before the other fades in (both are off-text slots).
 * The blueprint is the inverse: the HTML cards are the source of truth and the tiles are found by
 * un-projecting the card rectangles through the final camera.
 *
 * Look: slabs with thickness, a dark lit body and translucent glass top, CPU-lit per vertex by a key
 * light and a cool rim light; edge highlights follow the key light; soft glow is additive geometry
 * (wide faint lines, billboard halos), no post-processing. Everything is rebuilt on the CPU per frame
 * (~2k line instances, a few hundred triangles): four tiny programs, no textures, three draw calls
 * per pass.
 *
 * State keys: e, m, sel, hov, pulse, lay (0 lanes as rows, 1 as columns), path, ma, slots h*, x*, s*, a*
 * (x, y, w, h), card rects c{i}{x,y,w,h} relative to the map slot. Emits 'labels': per layer [x, y] in
 * CSS px, then the opacity of the explode framing (so the tags dissolve with it).
 */
import { context, createLoop, program } from '../gl/runtime';
import type { CreateRenderer, SceneState } from '../gl/types';
import { EDGES, LANE, N, VIA, crossOf, linked } from './model';

type V3 = [number, number, number];
type C4 = [number, number, number, number];

const ss = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const mix3 = (a: V3, b: V3, t: number): V3 => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a: V3): V3 => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/* Palette (sRGB 0…1), from the design tokens. */
const CY: V3 = [0.18, 0.9, 0.84]; // --cyan #2EE6D6: request path
const BL: V3 = [0.29, 0.52, 1]; // --blue, lifted for light on dark: event path
const XR: V3 = [0.62, 0.8, 1]; // cross-lane routes
const WH: V3 = [0.93, 0.95, 0.97]; // --text
const GR: V3 = [0.54, 0.6, 0.69]; // --subtle
const BODY: V3 = [0.03, 0.06, 0.12]; // slab body, between --bg and --surface
const col = (c: V3, a: number): C4 => [c[0], c[1], c[2], a];
const laneCol = (lane: number) => (lane === 0 ? CY : BL);

/* Lights: key from the upper front-left (lights the faces the camera sees, unevenly), rim from behind-right. */
const KEY = norm([-0.35, 0.78, 0.62]);
const RIM = norm([0.7, 0.25, -0.65]);

/* Geometry */
const TH = 0.055; // slab thickness
const HERO = { gap: 0.125, split: 0.07, half: 1 };
const EXPL = { gap: 0.36, split: 0.22, half: 0.9 };
const LANE_Y = [0.14, 0]; // blueprint lane heights: request lane slightly raised
const FOV = 0.5;
const PITCH_B = 1.36;

/* ---------- shaders ---------- */
const LINE_VS = `#version 300 es
layout(location=0) in vec2 q;
layout(location=1) in vec3 a;
layout(location=2) in vec3 b;
layout(location=3) in vec4 ca;
layout(location=4) in vec4 cb;
layout(location=5) in float w;
uniform mat4 vp; uniform vec2 res; uniform float px;
out vec4 vc; out float vd; out float vw;
void main(){
  vec4 A = vp*vec4(a,1.0); vec4 B = vp*vec4(b,1.0);
  vec2 sa = A.xy/A.w*res*0.5; vec2 sb = B.xy/B.w*res*0.5;
  vec2 d = sb-sa; float L = length(d); d = L > 1e-4 ? d/L : vec2(1.0,0.0);
  vec2 n = vec2(-d.y, d.x);
  float ww = max(w*px, 1.0);
  float hw = ww*0.5 + 1.0;
  vec4 P = mix(A, B, q.x);
  vec2 s = mix(sa, sb, q.x) + n*q.y*hw;
  gl_Position = vec4(s/(res*0.5)*P.w, P.z, P.w);
  vc = mix(ca, cb, q.x); vc.a *= min(1.0, w*px); vd = q.y*hw; vw = ww*0.5;
}`;
const LINE_FS = `#version 300 es
precision mediump float;
in vec4 vc; in float vd; in float vw; out vec4 o;
void main(){ float a = vc.a*clamp(vw + 0.5 - abs(vd), 0.0, 1.0); o = vec4(vc.rgb*a, a); }`;
/* Lit faces: colour and alpha are lit on the CPU per vertex; alpha 0 rgb>0 = pure additive light. */
const TRI_VS = `#version 300 es
layout(location=0) in vec3 p; layout(location=1) in vec4 c;
uniform mat4 vp; out vec4 vc;
void main(){ gl_Position = vp*vec4(p,1.0); vc = c; }`;
const TRI_FS = `#version 300 es
precision mediump float; in vec4 vc; out vec4 o; void main(){ o = vec4(vc.rgb*vc.a, vc.a); }`;
/* Soft glow billboards and floor pools: radial falloff in uv, additive (or darkening when c.a < 0). */
const GLOW_VS = `#version 300 es
layout(location=0) in vec3 p; layout(location=1) in vec2 uv; layout(location=2) in vec4 c;
uniform mat4 vp; out vec2 vu; out vec4 vc;
void main(){ gl_Position = vp*vec4(p,1.0); vu = uv; vc = c; }`;
const GLOW_FS = `#version 300 es
precision mediump float; in vec2 vu; in vec4 vc; out vec4 o;
void main(){
  float d2 = dot(vu, vu);
  float k = exp(-d2*3.2) * (1.0 - smoothstep(0.7, 1.0, d2));
  o = vc.a >= 0.0 ? vec4(vc.rgb*vc.a*k, 0.0) : vec4(0.0, 0.0, 0.0, -vc.a*k);
}`;
const PT_VS = `#version 300 es
layout(location=0) in vec3 p; layout(location=1) in vec4 c; layout(location=2) in float s;
uniform mat4 vp; uniform float px; out vec4 vc;
void main(){ gl_Position = vp*vec4(p,1.0); gl_PointSize = s*px; vc = c; }`;
const PT_FS = `#version 300 es
precision mediump float; in vec4 vc; out vec4 o;
void main(){ float d = length(gl_PointCoord-0.5)*2.0; float k = smoothstep(0.42,0.1,d) + exp(-d*d*5.0)*0.5; o = vec4(vc.rgb, 0.0)*vc.a*k; }`;

/** Growable float batch. */
class Batch {
  data: Float32Array; n = 0;
  constructor(public stride: number, cap: number) { this.data = new Float32Array(stride * cap); }
  reset() { this.n = 0; }
  room() { if ((this.n + 1) * this.stride > this.data.length) { const d = new Float32Array(this.data.length * 2); d.set(this.data); this.data = d; } }
}

/* ---------- mat4 (column-major) ---------- */
function perspective(fovy: number, aspect: number, near: number, far: number) {
  const f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far);
  return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0]);
}
function lookAt(e: V3, t: V3): Float32Array {
  const z = norm(sub(e, t));
  const x = norm(cross([0, 1, 0], z));
  const y = cross(z, x);
  return new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, e), -dot(y, e), -dot(z, e), 1]);
}
function mul(a: Float32Array, b: Float32Array) {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    o[c * 4 + r] = a[r]! * b[c * 4]! + a[4 + r]! * b[c * 4 + 1]! + a[8 + r]! * b[c * 4 + 2]! + a[12 + r]! * b[c * 4 + 3]!;
  }
  return o;
}
function invert(m: Float32Array): Float32Array | null {
  const a = Array.from(m), o = new Float32Array(16);
  const [a00, a01, a02, a03, a10, a11, a12, a13, a20, a21, a22, a23, a30, a31, a32, a33] = a as [number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number];
  const b00 = a00 * a11 - a01 * a10, b01 = a00 * a12 - a02 * a10, b02 = a00 * a13 - a03 * a10, b03 = a01 * a12 - a02 * a11;
  const b04 = a01 * a13 - a03 * a11, b05 = a02 * a13 - a03 * a12, b06 = a20 * a31 - a21 * a30, b07 = a20 * a32 - a22 * a30;
  const b08 = a20 * a33 - a23 * a30, b09 = a21 * a32 - a22 * a31, b10 = a21 * a33 - a23 * a31, b11 = a22 * a33 - a23 * a32;
  let det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
  if (!det) return null;
  det = 1 / det;
  o[0] = (a11 * b11 - a12 * b10 + a13 * b09) * det; o[1] = (a02 * b10 - a01 * b11 - a03 * b09) * det;
  o[2] = (a31 * b05 - a32 * b04 + a33 * b03) * det; o[3] = (a22 * b04 - a21 * b05 - a23 * b03) * det;
  o[4] = (a12 * b08 - a10 * b11 - a13 * b07) * det; o[5] = (a00 * b11 - a02 * b08 + a03 * b07) * det;
  o[6] = (a32 * b02 - a30 * b05 - a33 * b01) * det; o[7] = (a20 * b05 - a22 * b02 + a23 * b01) * det;
  o[8] = (a10 * b10 - a11 * b08 + a13 * b06) * det; o[9] = (a01 * b08 - a00 * b10 - a03 * b06) * det;
  o[10] = (a30 * b04 - a31 * b02 + a33 * b00) * det; o[11] = (a21 * b02 - a20 * b04 - a23 * b00) * det;
  o[12] = (a11 * b07 - a10 * b09 - a12 * b06) * det; o[13] = (a00 * b09 - a01 * b07 + a02 * b06) * det;
  o[14] = (a31 * b01 - a30 * b03 - a32 * b00) * det; o[15] = (a20 * b03 - a21 * b01 + a22 * b00) * det;
  return o;
}

interface Cam { cx: number; cy: number; k: number; yaw: number; pitch: number }
interface Layer { c: V3; hx: number; hz: number; m: number; lane: number }
interface Tile { c: V3; hx: number; hz: number }

/** Deterministic "floorplan" modules engraved on each slab, so every layer reads as a distinct component board. */
function modulesFor(i: number): [number, number, number, number][] {
  let s = (i + 1) * 9301 + 49297;
  const r = () => { s = (s * 9301 + 49297) % 233280; return s / 233280; };
  const out: [number, number, number, number][] = [];
  const cols = 3 + (i % 2), rows = 2 + ((i >> 1) % 2);
  for (let c = 0; c < cols; c++) for (let q = 0; q < rows; q++) {
    if (r() < 0.32) continue;
    const u0 = -0.84 + (1.68 / cols) * c, v0 = -0.84 + (1.68 / rows) * q;
    const w = (1.68 / cols) * (0.55 + r() * 0.3), h = (1.68 / rows) * (0.5 + r() * 0.35);
    out.push([u0 + 0.06, v0 + 0.06, Math.min(u0 + w, 0.84), Math.min(v0 + h, 0.84)]);
  }
  return out;
}
const MODULES = Array.from({ length: N }, (_, i) => modulesFor(i));

/** Programs, buffers and vertex arrays. Built once, and again after a lost context is restored. */
async function setupGL(gl: WebGL2RenderingContext) {
  const [pLine, pTri, pGlow, pPt] = await Promise.all([
    program(gl, LINE_VS, LINE_FS), program(gl, TRI_VS, TRI_FS), program(gl, GLOW_VS, GLOW_FS), program(gl, PT_VS, PT_FS),
  ]);
  if (!pLine || !pTri || !pGlow || !pPt) {
    [pLine, pTri, pGlow, pPt].forEach((p) => p && gl.deleteProgram(p));
    return null;
  }
  const U = (p: WebGLProgram, n: string) => gl.getUniformLocation(p, n);
  const quad = gl.createBuffer()!;
  gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, -1, 1, -1, 0, 1, 1, 1]), gl.STATIC_DRAW);
  const mkLineVao = () => {
    const vao = gl.createVertexArray()!, buf = gl.createBuffer()!;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    const S = 15 * 4;
    const attr = (loc: number, size: number, off: number) => {
      gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, size, gl.FLOAT, false, S, off * 4); gl.vertexAttribDivisor(loc, 1);
    };
    attr(1, 3, 0); attr(2, 3, 3); attr(3, 4, 6); attr(4, 4, 10); attr(5, 1, 14);
    gl.bindVertexArray(null);
    return { vao, buf };
  };
  const mkVao = (layout: [number, number][], stride: number) => {
    const vao = gl.createVertexArray()!, buf = gl.createBuffer()!;
    gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    let off = 0;
    layout.forEach(([loc, size]) => { gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride * 4, off * 4); off += size; });
    gl.bindVertexArray(null);
    return { vao, buf };
  };
  const vaos = {
    lineBase: mkLineVao(), lineGlow: mkLineVao(),
    tri: mkVao([[0, 3], [1, 4]], 7), glow: mkVao([[0, 3], [1, 2], [2, 4]], 9), pts: mkVao([[0, 3], [1, 4], [2, 1]], 8),
  };
  return {
    pLine, pTri, pGlow, pPt, ...vaos,
    uLine: { vp: U(pLine, 'vp'), res: U(pLine, 'res'), px: U(pLine, 'px') },
    uTri: { vp: U(pTri, 'vp') }, uGlow: { vp: U(pGlow, 'vp') }, uPt: { vp: U(pPt, 'vp'), px: U(pPt, 'px') },
    dispose() {
      Object.values(vaos).forEach((o) => { gl.deleteVertexArray(o.vao); gl.deleteBuffer(o.buf); });
      gl.deleteBuffer(quad);
      [pLine, pTri, pGlow, pPt].forEach((p) => gl.deleteProgram(p));
    },
  };
}

export const createRenderer: CreateRenderer = async (canvas, init, emit) => {
  const ctx = context(canvas);
  if (!ctx) return null;
  const gl: WebGL2RenderingContext = ctx;
  let G = await setupGL(gl);
  if (!G) return null;
  /*
   * Lost context (GPU reset, driver update, too many contexts): stop drawing, ask for a restore and
   * tell the page (it shows the static drawing meanwhile); once restored, rebuild every GL object.
   */
  let lost = false;
  const onLost = (e: Event) => { e.preventDefault(); if (lost) return; lost = true; loop.stop(); emit('context', new Float32Array([0])); };
  const onRestored = () => {
    if (!lost) return;
    setupGL(gl).then((g) => {
      if (!g || gl.isContextLost()) return;
      G = g; lost = false; tilesDirty = true;
      emit('context', new Float32Array([1]));
      loop.start(); loop.once();
    }).catch(() => {});
  };
  const ctxEvents: [string, (e: Event) => void][] = [['webglcontextlost', onLost], ['contextlost', onLost], ['webglcontextrestored', onRestored], ['contextrestored', onRestored]];
  ctxEvents.forEach(([n, h]) => canvas.addEventListener(n, h));
  const mobile = init.mobile;
  let W = Math.max(1, init.width), H = Math.max(1, init.height), dpr = 1, quality = 1;
  const state: SceneState = { e: 0, m: 0, sel: -1, hov: -1, pulse: 0, lay: mobile ? 1 : 0 };
  let eS = 0, mS = 0, mB = 0, t = 0, px = 0, py = 0, pxS = 0, pyS = 0, pulseA = 0, lastPulse = 0;
  const hl = new Float32Array(N); // per-node highlight (smoothed)
  const nb = new Float32Array(N); // per-node "linked to the selection" (smoothed)
  let tilesDirty = true;
  let tiles: Tile[] = [];
  let laneRect: [number, number, number, number][] = []; // per lane: x0, z0, x1, z1 (world)
  let pitchW = 1; // world distance between adjacent slots
  let shadowN = 0; // vertices of the darkening pass (contact shadow) at the start of the glow batch

  const LB = new Batch(15, 2048), LG = new Batch(15, 512), TB = new Batch(7, 1024), GB = new Batch(9, 64), PB = new Batch(8, 256);

  let ga = 1; // alpha of the instance being built (dissolve between framings)
  const line = (B: Batch, a: V3, b: V3, ca: C4, cb: C4, w: number) => {
    if (ca[3] * ga <= 0.002 && cb[3] * ga <= 0.002) return;
    B.room();
    const d = B.data, o = B.n * 15;
    d[o] = a[0]; d[o + 1] = a[1]; d[o + 2] = a[2]; d[o + 3] = b[0]; d[o + 4] = b[1]; d[o + 5] = b[2];
    d[o + 6] = ca[0]; d[o + 7] = ca[1]; d[o + 8] = ca[2]; d[o + 9] = ca[3] * ga;
    d[o + 10] = cb[0]; d[o + 11] = cb[1]; d[o + 12] = cb[2]; d[o + 13] = cb[3] * ga; d[o + 14] = w;
    B.n++;
  };
  const vert = (p: V3, c: C4) => { TB.room(); const d = TB.data, o = TB.n * 7; d[o] = p[0]; d[o + 1] = p[1]; d[o + 2] = p[2]; d[o + 3] = c[0]; d[o + 4] = c[1]; d[o + 5] = c[2]; d[o + 6] = c[3] * ga; TB.n++; };
  const quadT = (a: V3, b: V3, c: V3, d: V3, ca: C4, cb: C4, cc: C4, cd: C4) => { vert(a, ca); vert(b, cb); vert(c, cc); vert(a, ca); vert(c, cc); vert(d, cd); };
  const gvert = (p: V3, u: number, v: number, c: C4) => { GB.room(); const d = GB.data, o = GB.n * 9; d[o] = p[0]; d[o + 1] = p[1]; d[o + 2] = p[2]; d[o + 3] = u; d[o + 4] = v; d[o + 5] = c[0]; d[o + 6] = c[1]; d[o + 7] = c[2]; d[o + 8] = c[3] * ga; GB.n++; };
  /** Glow quad spanned by two axis vectors around a centre (billboard or floor pool). */
  const glowQuad = (c: V3, ax: V3, ay: V3, color: C4) => {
    if (Math.abs(color[3]) < 0.002) return;
    const p = (u: number, v: number): V3 => [c[0] + ax[0] * u + ay[0] * v, c[1] + ax[1] * u + ay[1] * v, c[2] + ax[2] * u + ay[2] * v];
    gvert(p(-1, -1), -1, -1, color); gvert(p(1, -1), 1, -1, color); gvert(p(1, 1), 1, 1, color);
    gvert(p(-1, -1), -1, -1, color); gvert(p(1, 1), 1, 1, color); gvert(p(-1, 1), -1, 1, color);
  };
  const point = (p: V3, c: C4, s: number) => { if (c[3] * ga <= 0.002) return; PB.room(); const d = PB.data, o = PB.n * 8; d[o] = p[0]; d[o + 1] = p[1]; d[o + 2] = p[2]; d[o + 3] = c[0]; d[o + 4] = c[1]; d[o + 5] = c[2]; d[o + 6] = c[3] * ga; d[o + 7] = s; PB.n++; };

  /* ---------- camera ---------- */
  let VP: Float32Array = new Float32Array(16);
  let EYE: V3 = [0, 0, 1];
  let camR: V3 = [1, 0, 0], camU: V3 = [0, 1, 0];
  function viewProj(c: Cam): Float32Array {
    const dist = H / 2 / (c.k * Math.tan(FOV / 2));
    EYE = [dist * Math.cos(c.pitch) * Math.sin(c.yaw), dist * Math.sin(c.pitch), dist * Math.cos(c.pitch) * Math.cos(c.yaw)];
    const P = perspective(FOV, W / H, dist * 0.15, dist * 4);
    const ox = (c.cx / W) * 2 - 1, oy = 1 - (c.cy / H) * 2;
    for (let i = 0; i < 4; i++) { const w = P[i * 4 + 3]!; P[i * 4] = P[i * 4]! + ox * w; P[i * 4 + 1] = P[i * 4 + 1]! + oy * w; }
    const V = lookAt(EYE, [0, 0, 0]);
    camR = [V[0]!, V[4]!, V[8]!]; camU = [V[1]!, V[5]!, V[9]!];
    return mul(P, V);
  }
  const slot = (p: string): [number, number, number, number] => [state[`${p}x`] ?? 0, state[`${p}y`] ?? 0, state[`${p}w`] ?? W, state[`${p}h`] ?? H];
  const lay = () => (state['lay'] ?? 0) > 0.5 ? 1 : 0;
  /**
   * Camera that fits the stack, at explode amount E, into a slot. With `tags`, part of the slot's width
   * is left free for the layer tags on the right.
   */
  function stackCam(p: string, E: number, tags: boolean): Cam {
    const [x, y, w, h] = slot(p);
    const share = tags ? mix(1, mobile ? 0.6 : 0.66, E) : 1;
    const ew = mix(3.4, 2.75, E), eh = mix(2.7, 3.75, E);
    const drift = Math.sin(t * 0.13) * mix(0.07, 0.03, E);
    return {
      cx: x + w * share * 0.5, cy: y + h * mix(0.53, 0.5, E), k: Math.min((w * share) / ew, h / eh),
      yaw: mix(-0.64, -0.46, E) + drift + pxS * mix(0.1, 0.05, E),
      pitch: mix(0.5 - pyS * 0.05 + Math.sin(t * 0.09) * 0.015, 0.3, E),
    };
  }
  /** Share of a slot that is on screen (0…1). */
  const onScreen = (p: string) => { const [, y, , h] = slot(p); return h > 0 ? Math.max(0, Math.min(y + h, H) - Math.max(y, 0)) / Math.min(h, H) : 0; };
  function blueprintK() {
    let s = 0;
    for (let i = 0; i < N; i++) s += Math.min(state[`c${i}w`] ?? 160, state[`c${i}h`] ?? 100);
    return Math.max(40, s / N / 0.85);
  }
  function mapCam(): Cam {
    const [x, y, w, h] = slot('a');
    return { cx: x + w / 2, cy: y + h / 2, k: blueprintK(), yaw: 0, pitch: PITCH_B };
  }
  const blendCam = (a: Cam, b: Cam, f: number): Cam => ({
    cx: mix(a.cx, b.cx, f), cy: mix(a.cy, b.cy, f), k: Math.exp(mix(Math.log(a.k), Math.log(b.k), f)),
    yaw: mix(a.yaw, b.yaw, f), pitch: mix(a.pitch, b.pitch, f),
  });
  const project = (p: V3): [number, number] => {
    const m = VP;
    const x = m[0]! * p[0] + m[4]! * p[1] + m[8]! * p[2] + m[12]!;
    const y = m[1]! * p[0] + m[5]! * p[1] + m[9]! * p[2] + m[13]!;
    const w = m[3]! * p[0] + m[7]! * p[1] + m[11]! * p[2] + m[15]!;
    return [((x / w) * 0.5 + 0.5) * W, (0.5 - (y / w) * 0.5) * H];
  };

  /** Blueprint tiles: un-project each HTML card through the final camera onto its lane plane. */
  function computeTiles() {
    tilesDirty = false;
    const [, , mw, mh] = slot('a');
    const cam: Cam = { cx: W / 2, cy: H / 2, k: blueprintK(), yaw: 0, pitch: PITCH_B };
    const inv = invert(viewProj(cam));
    if (!inv) return;
    const unproject = (sx: number, sy: number, planeY: number): V3 => {
      const nx = (sx / W) * 2 - 1, ny = 1 - (sy / H) * 2;
      const at = (z: number): V3 => {
        const x = inv[0]! * nx + inv[4]! * ny + inv[8]! * z + inv[12]!;
        const y = inv[1]! * nx + inv[5]! * ny + inv[9]! * z + inv[13]!;
        const zz = inv[2]! * nx + inv[6]! * ny + inv[10]! * z + inv[14]!;
        const w = inv[3]! * nx + inv[7]! * ny + inv[11]! * z + inv[15]!;
        return [x / w, y / w, zz / w];
      };
      const a = at(-1), b = at(1), d = sub(b, a);
      const s = Math.abs(d[1]) > 1e-9 ? (planeY - a[1]) / d[1] : 0;
      return [a[0] + d[0] * s, planeY, a[2] + d[2] * s];
    };
    tiles = Array.from({ length: N }, (_, i) => {
      const x = (state[`c${i}x`] ?? 0) - mw / 2 + W / 2, y = (state[`c${i}y`] ?? 0) - mh / 2 + H / 2;
      const w = state[`c${i}w`] ?? 100, h = state[`c${i}h`] ?? 60;
      const top = LANE_Y[LANE[i]!]! + TH / 2;
      const p0 = unproject(x, y, top), p1 = unproject(x + w, y + h, top);
      return { c: [(p0[0] + p1[0]) / 2, LANE_Y[LANE[i]!]!, (p0[2] + p1[2]) / 2] as V3, hx: Math.abs(p1[0] - p0[0]) / 2, hz: Math.abs(p1[2] - p0[2]) / 2 };
    });
    laneRect = [0, 1].map((lane) => {
      const ts = tiles.filter((_, i) => LANE[i] === lane);
      const pad = lay() ? 0.09 : 0.12; // the lane labels sit just outside: keep the plane clear of them
      return [
        Math.min(...ts.map((q) => q.c[0] - q.hx)) - pad, Math.min(...ts.map((q) => q.c[2] - q.hz)) - pad,
        Math.max(...ts.map((q) => q.c[0] + q.hx)) + pad, Math.max(...ts.map((q) => q.c[2] + q.hz)) + pad,
      ];
    }) as [number, number, number, number][];
    const a0 = tiles[0]!, a1 = tiles[1]!;
    pitchW = Math.hypot(a1.c[0] - a0.c[0], a1.c[2] - a0.c[2]) || 1;
  }

  /** Blueprint route for edge k: 4 points (orthogonal, in the lane planes and the corridor between them). */
  function blueRoute(k: number): V3[] {
    const [a, b] = EDGES[k]!;
    const A = tiles[a]!, B = tiles[b]!;
    const rows = lay() === 0; // lanes as rows: along = x, across = z
    const top = (q: Tile): V3 => [q.c[0], q.c[1] + TH / 2 + 0.002, q.c[2]];
    const c = crossOf(k);
    if (!c) {
      const pa = top(A), pb = top(B);
      const dir = rows ? Math.sign(pb[0] - pa[0]) : Math.sign(pb[2] - pa[2]);
      const p0: V3 = rows ? [pa[0] + dir * A.hx, pa[1], pa[2]] : [pa[0], pa[1], pa[2] + dir * A.hz];
      const p3: V3 = rows ? [pb[0] - dir * B.hx, pb[1], pb[2]] : [pb[0], pb[1], pb[2] - dir * B.hz];
      return [p0, mix3(p0, p3, 1 / 3), mix3(p0, p3, 2 / 3), p3];
    }
    const pa = top(A), pb = top(B);
    const yMid = mix(pa[1], pb[1], c.t);
    if (rows) {
      const zA = pa[2], zB = pb[2], dz = Math.sign(zB - zA);
      const xa = pa[0] + c.a * pitchW, xb = pb[0] + c.b * pitchW, zc = mix(zA, zB, c.t);
      return [[xa, pa[1], zA + dz * A.hz], [xa, yMid, zc], [xb, yMid, zc], [xb, pb[1], zB - dz * B.hz]];
    }
    const xA = pa[0], xB = pb[0], dx = Math.sign(xB - xA);
    const za = pa[2] + c.a * pitchW, zb = pb[2] + c.b * pitchW, xc = mix(xA, xB, c.t);
    return [[xA + dx * A.hx, pa[1], za], [xc, yMid, za], [xc, yMid, zb], [xB - dx * B.hx, pb[1], zb]];
  }

  function along(P: V3[], s: number): V3 {
    const len = [0, 0, 0];
    let tot = 0;
    for (let i = 0; i < 3; i++) { len[i] = Math.hypot(P[i + 1]![0] - P[i]![0], P[i + 1]![1] - P[i]![1], P[i + 1]![2] - P[i]![2]); tot += len[i]!; }
    let d = Math.min(1, Math.max(0, s)) * tot;
    for (let i = 0; i < 3; i++) {
      if (d <= len[i]! || i === 2) return mix3(P[i]!, P[i + 1]!, len[i]! > 0 ? Math.min(1, d / len[i]!) : 0);
      d -= len[i]!;
    }
    return P[3]!;
  }

  /* ---------- lighting (CPU, per vertex) ---------- */
  /** Body faces: dark slab lit by the key light, tinted by the lane colour, cool rim at grazing angles. */
  function litSide(n: V3, p: V3, c: V3, a: number, boost: number): C4 {
    const v = norm(sub(EYE, p));
    const diff = Math.max(0, dot(n, KEY));
    const rim = Math.pow(1 - Math.abs(dot(n, v)), 2) * Math.max(0, dot(n, RIM) + 0.4);
    const k = 0.1 + 0.62 * diff + boost;
    return [BODY[0] + c[0] * k + 0.25 * rim * XR[0], BODY[1] + c[1] * k + 0.25 * rim * XR[1], BODY[2] + c[2] * k + 0.25 * rim * XR[2], a];
  }
  /** Glass top: translucent tint, brighter toward the key light, with a faint specular sheen. */
  function litTop(p: V3, center: V3, c: V3, a: number, boost: number): C4 {
    const d: V3 = [p[0] - center[0], 0, p[2] - center[2]];
    const g = 0.55 + 0.45 * Math.max(-1, Math.min(1, dot(norm(d), norm([KEY[0], 0, KEY[2]]))));
    const v = norm(sub(EYE, p));
    const h = norm([KEY[0] + v[0], KEY[1] + v[1], KEY[2] + v[2]]);
    const spec = Math.pow(Math.max(0, h[1]), 24) * 0.35;
    const k = (0.32 + 0.4 * g) + boost;
    return [c[0] * k + spec, c[1] * k + spec, c[2] * k + spec, a];
  }

  /* ---------- frame ---------- */
  const labels = new Float32Array(N * 2 + 1); // [x, y] per layer, then the explode instance's alpha
  let labelKey = '';
  const packets: { k: number; o: number }[] = [];
  for (let k = 0; k < EDGES.length; k++) for (let j = 0; j < 3; j++) packets.push({ k, o: j / 3 + k * 0.137 });

  let focus = -1;
  /** Builds one instance of the scene for camera `cam` at alpha `alpha`; `tagsOut` records the layer tag anchors. */
  function build(cam: Cam, alpha: number, tagsOut: boolean) {
    const E = eS, M = mB;
    const selW = focus >= 0 ? ss(0.6, 1, M) : 0;
    VP = viewProj(cam);
    ga = alpha;
    LB.reset(); LG.reset(); TB.reset(); GB.reset(); PB.reset(); shadowN = 0;

    /* layers */
    const gap = mix(HERO.gap, EXPL.gap, E), split = mix(HERO.split, EXPL.split, E), half = mix(HERO.half, EXPL.half, E);
    const topY = (gap * 7 + split) / 2;
    const layers: Layer[] = [];
    for (let i = 0; i < N; i++) {
      const m = ss(i * 0.035, 0.72 + i * 0.035, M);
      const stack: V3 = [0, topY - i * gap - (i >= 4 ? split : 0), 0];
      const T = tiles[i];
      layers.push(T
        ? { c: mix3(stack, T.c, m), hx: mix(half, T.hx, m), hz: mix(half, T.hz, m), m, lane: LANE[i]! }
        : { c: stack, hx: half, hz: half, m: 0, lane: LANE[i]! });
    }
    const local = (L: Layer, u: number, v: number, y = TH / 2): V3 => [L.c[0] + u * L.hx, L.c[1] + y, L.c[2] + v * L.hz];
    const stackA = 1 - M; // weight of the stack look (pads, modules, halos)

    /* floor: contact shadow, drafting grid, light pool */
    const fy = mix(mix(-topY - 0.42, -topY - 0.5, E), -0.32, M);
    const shadowR = mix(1.5, 1.25, E);
    glowQuad([0, fy, 0], [shadowR * 1.25, 0, 0], [0, 0, shadowR * 1.25], [0, 0, 0, -0.55 * stackA]);
    shadowN = GB.n;
    glowQuad([0, fy + 0.001, 0], [2.6, 0, 0], [0, 0, 2.6], col(mix3(CY, BL, 0.55), 0.22 * stackA));
    const FX = mobile ? 2.4 : 3.6, FZ = mobile ? 2.4 : 2.6, st = 0.25;
    const fa = mix(0.12, 0.05, M);
    const fade = (x: number, z: number) => fa * Math.max(0, 1 - Math.hypot(x / FX, z / FZ)) ** 1.4;
    for (let x = -FX; x <= FX + 1e-6; x += st) {
      const major = Math.abs(Math.round(x / st)) % 4 === 0 ? 1.7 : 1;
      for (let z = -FZ; z < FZ - 1e-6; z += 0.5) line(LB, [x, fy, z], [x, fy, z + 0.5], col(GR, fade(x, z) * major), col(GR, fade(x, z + 0.5) * major), 1);
    }
    for (let z = -FZ; z <= FZ + 1e-6; z += st) {
      const major = Math.abs(Math.round(z / st)) % 4 === 0 ? 1.7 : 1;
      for (let x = -FX; x < FX - 1e-6; x += 0.5) line(LB, [x, fy, z], [x + 0.5, fy, z], col(GR, fade(x, z) * major), col(GR, fade(x + 0.5, z) * major), 1);
    }

    /* lane planes (blueprint) */
    if (M > 0.01 && laneRect.length) {
      const la = ss(0.4, 1, M);
      laneRect.forEach(([x0, z0, x1, z1], lane) => {
        const y = LANE_Y[lane]! - TH / 2 - 0.01, c = laneCol(lane);
        const A: V3 = [x0, y, z0], B: V3 = [x1, y, z0], C: V3 = [x1, y, z1], D: V3 = [x0, y, z1];
        const fc = col(c, 0.05 * la);
        quadT(A, B, C, D, fc, fc, fc, fc);
        const ec = col(c, 0.32 * la);
        line(LB, A, B, ec, ec, 1); line(LB, B, C, ec, ec, 1); line(LB, C, D, ec, ec, 1); line(LB, D, A, ec, ec, 1);
        // ticks along the outer edge (pointing in, away from the lane labels), registration crosses at the corners
        const rows = lay() === 0;
        const outer = rows ? (lane === 0 ? z0 : z1) : (lane === 0 ? x0 : x1), dir = lane === 0 ? 1 : -1;
        const [s0, s1] = rows ? [x0, x1] : [z0, z1];
        const n = Math.max(8, Math.round((s1 - s0) / 0.18));
        for (let j = 0; j <= n; j++) {
          const s = mix(s0, s1, j / n), len = j % 4 === 0 ? 0.06 : 0.03, tc = col(c, 0.42 * la);
          line(LB, rows ? [s, y, outer] : [outer, y, s], rows ? [s, y, outer + dir * len] : [outer + dir * len, y, s], tc, tc, 1);
        }
        for (const [cx, cz] of [[x0, z0], [x1, z0], [x1, z1], [x0, z1]] as [number, number][]) {
          const cc = col(WH, 0.5 * la);
          line(LB, [cx - 0.05, y, cz], [cx + 0.05, y, cz], cc, cc, 1);
          line(LB, [cx, y, cz - 0.05], [cx, y, cz + 0.05], cc, cc, 1);
        }
      });
    }

    /* routes (before the slabs so pads can react to packets) */
    const R = ss(0.3, 0.92, M);
    const routes = EDGES.map(([a, b], k) => {
      const A = layers[a]!, B = layers[b]!, [u, v] = VIA[k]!;
      const h0 = local(A, u, v, 0), h3 = local(B, u, v, 0);
      const hero: V3[] = [h0, mix3(h0, h3, 1 / 3), mix3(h0, h3, 2 / 3), h3];
      if (!tiles.length || R <= 0) return hero;
      const bp = blueRoute(k);
      return hero.map((q, i) => mix3(q, bp[i]!, R));
    });
    const hot = (k: number) => { const [a, b] = EDGES[k]!; return Math.max(hl[a]!, hl[b]!) * selW; };
    const routeCol = (k: number) => { const [a, b] = EDGES[k]!; return LANE[a] !== LANE[b] ? XR : laneCol(LANE[a]!); };
    const pulse = pulseA;
    routes.forEach((P, k) => {
      const h = hot(k), c = routeCol(k);
      const dim = 1 - selW * 0.6 * (1 - h);
      const a = (mix(0.4, 0.55, M) * dim + h * 0.45) * (1 + pulse * 0.6), w = 1.1 + h * 1.2;
      for (let i = 0; i < 3; i++) {
        line(LB, P[i]!, P[i + 1]!, col(c, a), col(c, a), w);
        const g = (mix(0.08, 0.05, M) * dim + h * 0.09) * (1 + pulse);
        line(LG, P[i]!, P[i + 1]!, col(c, g), col(c, g), 7);
      }
      if (M > 0.3) { // direction chevron mid-route
        const m0 = along(P, 0.5), m1 = along(P, 0.54);
        let dx = m1[0] - m0[0], dz = m1[2] - m0[2];
        const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
        const ca = col(c, (0.8 * dim + h * 0.2) * ss(0.3, 0.7, M)), sz = 0.06 * Math.min(1, pitchW / 1.3 + 0.3);
        line(LB, [m1[0] - dx * sz - dz * sz, m1[1], m1[2] - dz * sz + dx * sz], m1, ca, ca, 1.2 + h);
        line(LB, [m1[0] - dx * sz + dz * sz, m1[1], m1[2] - dz * sz - dx * sz], m1, ca, ca, 1.2 + h);
      }
    });

    /* packets with short trails */
    const live: V3[] = [];
    for (const pk of packets) {
      const h = hot(pk.k), c = routeCol(pk.k), P = routes[pk.k]!;
      const speed = 0.15 + (pk.k % 3) * 0.035;
      const s = (pk.o + t * speed * (1 + h * 0.8 + pulse)) % 1;
      const edgeFade = ss(0, 0.06, s) * ss(1, 0.94, s);
      const dim = (1 - selW * 0.65 * (1 - h)) * edgeFade;
      const pos = along(P, s);
      live.push(pos);
      point(pos, col(mix3(c, WH, 0.5), dim), (mobile ? 7 : 9) + h * 3);
      let prev = pos;
      for (let j = 1; j <= 4; j++) {
        const q = along(P, s - j * 0.045);
        line(LG, prev, q, col(c, 0.5 * (1 - (j - 1) / 4) * dim), col(c, 0.5 * (1 - j / 4) * dim), 1.8 + h);
        prev = q;
      }
    }

    /* slabs, back to front */
    const scanY = topY - ((t * 0.2) % 1.7) * (topY * 2 + 0.5) * 0.72;
    const order = layers.map((L, i) => ({ i, d: Math.hypot(L.c[0] - EYE[0], L.c[1] - EYE[1], L.c[2] - EYE[2]) })).sort((a, b) => b.d - a.d);
    const halo = (1 - E * 0.35) * stackA;
    for (const { i } of order) {
      const L = layers[i]!, c = laneCol(L.lane), m = L.m;
      const h = hl[i]! * selW, link = nb[i]! * selW;
      const dimL = 1 - selW * 0.4 * (1 - Math.max(hl[i]!, nb[i]! * 0.6));
      const scan = (1 - E) * (1 - M) * Math.exp(-(((L.c[1] - scanY) / 0.1) ** 2));
      const boost = h * 0.45 + link * 0.15 + scan * 0.25;

      // sides (the four, each lit; the ones facing away are drawn first)
      const sides: { n: V3; q: [V3, V3, V3, V3] }[] = [
        { n: [0, 0, 1], q: [local(L, -1, 1), local(L, 1, 1), local(L, 1, 1, -TH / 2), local(L, -1, 1, -TH / 2)] },
        { n: [1, 0, 0], q: [local(L, 1, 1), local(L, 1, -1), local(L, 1, -1, -TH / 2), local(L, 1, 1, -TH / 2)] },
        { n: [0, 0, -1], q: [local(L, 1, -1), local(L, -1, -1), local(L, -1, -1, -TH / 2), local(L, 1, -1, -TH / 2)] },
        { n: [-1, 0, 0], q: [local(L, -1, -1), local(L, -1, 1), local(L, -1, 1, -TH / 2), local(L, -1, -1, -TH / 2)] },
      ];
      const facing = (s: { n: V3; q: V3[] }) => dot(s.n, sub(EYE, s.q[0]!)) > 0;
      const sideA = (mix(0.78, 0.9, m)) * dimL;
      const drawSide = (s: { n: V3; q: [V3, V3, V3, V3] }) => {
        const [a, b, cc, d] = s.q;
        quadT(a, b, cc, d, litSide(s.n, a, c, sideA, boost), litSide(s.n, b, c, sideA, boost), litSide(s.n, cc, c, sideA * 0.9, boost * 0.5), litSide(s.n, d, c, sideA * 0.9, boost * 0.5));
      };
      sides.filter((s) => !facing(s)).forEach(drawSide);

      // glass top. As a blueprint tile it sits under HTML text, so focus no longer brightens the fill
      // (that would wash out the card's title); edges, brackets and the halo carry the highlight instead.
      const topA = (mix(0.2, 0.34, m) + h * 0.18 * (1 - m) + scan * 0.08) * dimL;
      const topB = boost * (1 - m);
      const k00 = local(L, -1, -1), k10 = local(L, 1, -1), k11 = local(L, 1, 1), k01 = local(L, -1, 1);
      const ctr = local(L, 0, 0);
      quadT(k00, k10, k11, k01, litTop(k00, ctr, c, topA, topB), litTop(k10, ctr, c, topA, topB), litTop(k11, ctr, c, topA, topB), litTop(k01, ctr, c, topA, topB));
      // engraved floorplan modules (fade out as the tile becomes an HTML card)
      const modA = (1 - m) * dimL;
      if (modA > 0.02) {
        for (const [u0, v0, u1, v1] of MODULES[i]!) {
          const p0 = local(L, u0, v0, TH / 2 + 0.001), p1 = local(L, u1, v0, TH / 2 + 0.001), p2 = local(L, u1, v1, TH / 2 + 0.001), p3 = local(L, u0, v1, TH / 2 + 0.001);
          const fc = col(c, 0.07 * modA);
          quadT(p0, p1, p2, p3, fc, fc, fc, fc);
          const oc = col(c, 0.2 * modA);
          line(LB, p0, p1, oc, oc, 1); line(LB, p1, p2, oc, oc, 1); line(LB, p2, p3, oc, oc, 1); line(LB, p3, p0, oc, oc, 1);
        }
      }
      sides.filter(facing).forEach(drawSide);

      // edges: the top perimeter catches the key light; back edges get the rim colour
      const edgeList: [V3, V3, V3][] = [[k01, k11, [0, 0, 1]], [k11, k10, [1, 0, 0]], [k10, k00, [0, 0, -1]], [k00, k01, [-1, 0, 0]]];
      for (const [a, b, n] of edgeList) {
        const lit = Math.max(0, n[0] * KEY[0] + n[2] * KEY[2]) / Math.hypot(KEY[0], KEY[2]);
        const front = dot(n, sub(EYE, a)) > 0;
        const ec = front ? mix3(c, WH, 0.3 + 0.5 * lit + h * 0.3) : mix3(BL, XR, 0.5);
        const ea = (front ? 0.55 + 0.4 * lit : 0.4 + 0.25 * Math.max(0, dot(n, RIM))) * dimL + h * 0.3 + scan * 0.3;
        line(LB, a, b, col(ec, ea), col(ec, ea), (front ? 1.15 : 1) + h * 0.9);
        if (front && lit > 0.2) line(LG, a, b, col(c, (0.06 + 0.05 * lit) * dimL * (1 - m * 0.5) + h * 0.06), col(c, (0.06 + 0.05 * lit) * dimL * (1 - m * 0.5) + h * 0.06), 6);
      }
      // vertical corner edges and the lower front edges give the slab its thickness
      for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as [number, number][]) {
        const a = local(L, u, v), b = local(L, u, v, -TH / 2);
        const cc = col(mix3(c, WH, 0.4), 0.5 * dimL);
        line(LB, a, b, cc, cc, 1);
      }
      const b01 = local(L, -1, 1, -TH / 2), b11 = local(L, 1, 1, -TH / 2), b10 = local(L, 1, -1, -TH / 2);
      const bc = col(c, 0.28 * dimL);
      line(LB, b01, b11, bc, bc, 1); line(LB, b11, b10, bc, bc, 1);

      // inner grid on the glass (fine, hero/explode only)
      const ga = (0.07 * (1 - m) + scan * 0.05) * dimL;
      if (ga > 0.01) for (let g = 1; g < 4; g++) {
        const u = -1 + g / 2;
        line(LB, local(L, u, -1), local(L, u, 1), col(c, ga), col(c, ga), 1);
        line(LB, local(L, -1, u), local(L, 1, u), col(c, ga), col(c, ga), 1);
      }
      // via pads light up when a packet passes through this layer
      const padA = (1 - m) * dimL;
      if (padA > 0.02) {
        VIA.forEach(([u, v]) => {
          const pc = local(L, u, v, TH / 2 + 0.002);
          let g = 0;
          for (const q of live) { const d2 = (q[0] - pc[0]) ** 2 + (q[1] - pc[1]) ** 2 + (q[2] - pc[2]) ** 2; g += Math.exp(-d2 / 0.006); }
          g = Math.min(1, g);
          const r = 0.042, a = (0.3 + g * 0.7) * padA, pcol = col(mix3(c, WH, g * 0.6), a);
          const q0 = local(L, u - r / L.hx, v - r / L.hz, TH / 2 + 0.002), q1 = local(L, u + r / L.hx, v - r / L.hz, TH / 2 + 0.002);
          const q2 = local(L, u + r / L.hx, v + r / L.hz, TH / 2 + 0.002), q3 = local(L, u - r / L.hx, v + r / L.hz, TH / 2 + 0.002);
          line(LB, q0, q1, pcol, pcol, 1); line(LB, q1, q2, pcol, pcol, 1); line(LB, q2, q3, pcol, pcol, 1); line(LB, q3, q0, pcol, pcol, 1);
          if (g > 0.05) point(pc, col(c, g * 0.55 * padA), 16);
        });
      }
      // blueprint: corner brackets mark the focused tile and its neighbours
      if (m > 0.5) {
        const ba = (0.3 + h * 0.7 + link * 0.25) * ss(0.5, 1, m) * dimL, bc2 = col(h > 0.1 ? WH : c, ba);
        const ox = 1 + 0.12 / L.hx, oz = 1 + 0.12 / L.hz, arm = 0.18;
        for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as [number, number][]) {
          const c0 = local(L, u * ox, v * oz);
          line(LB, c0, local(L, u * ox - u * arm / L.hx, v * oz), bc2, bc2, 1 + h);
          line(LB, c0, local(L, u * ox, v * oz - v * arm / L.hz), bc2, bc2, 1 + h);
        }
      }
    }

    /* soft light: a halo behind the stack and one per focused tile */
    const haloC: V3 = [0, mix(0, -0.1, E), 0];
    const hr = mix(2.1, 2.5, E);
    glowQuad(haloC, [camR[0] * hr, camR[1] * hr, camR[2] * hr], [camU[0] * hr, camU[1] * hr, camU[2] * hr], col(mix3(CY, BL, 0.6), 0.16 * halo));
    layers.forEach((L, i) => {
      // as a landed tile the pool sits under the card's text: kept faint there, the brackets carry the focus
      const a = (hl[i]! * 0.22 + nb[i]! * 0.06) * selW * (1 - 0.7 * L.m);
      if (a > 0.01) glowQuad([L.c[0], L.c[1] - 0.02, L.c[2]], [L.hx * 1.5, 0, 0], [0, 0, L.hz * 1.7], col(laneCol(L.lane), a));
    });

    /* label anchors (explode phase): right-most top corner of each layer, CSS px */
    if (tagsOut) layers.forEach((L, i) => {
      let best: [number, number] = [-1e9, 0];
      for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as [number, number][]) { const s = project(local(L, u, v)); if (s[0] > best[0]) best = s; }
      labels[i * 2] = best[0]; labels[i * 2 + 1] = best[1];
    });
  }

  /** One frame: one instance of the scene, framed as described at the top of the file. */
  function frame() {
    if (tilesDirty) computeTiles();
    const sel = state['sel'] ?? -1, hov = state['hov'] ?? -1;
    focus = hov >= 0 ? hov : sel;
    const near = focus >= 0 ? linked(focus) : [];
    for (let i = 0; i < N; i++) {
      hl[i] = mix(hl[i]!, i === focus ? 1 : 0, 0.18);
      nb[i] = mix(nb[i]!, near.includes(i) ? 1 : 0, 0.18);
    }
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    if ((state['path'] ?? 0) > 0.5) {
      // One object: hero → explode → landing → map, each step a blend of live slot framings.
      const ma = Math.min(0.8, Math.max(0, state['ma'] ?? 0));
      mB = Math.min(1, Math.max(0, (mS - ma) / (1 - ma)));
      const camE = blendCam(stackCam('h', eS, false), stackCam('x', eS, true), eS);
      const camS = blendCam(camE, stackCam('s', eS, false), ss(0, Math.max(ma, 0.15), mS));
      labels[N * 2] = 1;
      build(blendCam(camS, mapCam(), ss(0, 1, mB)), 1, true); draw();
      return;
    }
    // One column: locked to the hero slot, then to the explode slot; never both at once.
    mB = mS;
    const d = onScreen('h') * (1 - mS) - Math.max(onScreen('x'), mS);
    const aH = ss(0, 0.2, d), aX = ss(0, 0.2, -d);
    labels[N * 2] = aX;
    if (aH > 0.01) { build(stackCam('h', eS, false), aH, false); draw(); }
    else if (aX > 0.01) { build(blendCam(stackCam('x', eS, true), mapCam(), ss(0, 1, mS)), aX, true); draw(); }
  }

  const blendState = { normal: () => gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA), add: () => gl.blendFunc(gl.ONE, gl.ONE) };
  function drawLines(B: Batch, vao: { vao: WebGLVertexArrayObject; buf: WebGLBuffer }) {
    if (!B.n) return;
    gl.bindVertexArray(vao.vao); gl.bindBuffer(gl.ARRAY_BUFFER, vao.buf);
    gl.bufferData(gl.ARRAY_BUFFER, B.data.subarray(0, B.n * 15), gl.DYNAMIC_DRAW);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, B.n);
  }
  function draw() {
    const { pLine, pTri, pGlow, pPt, uLine, uTri, uGlow, uPt, lineBase, lineGlow, tri, glow, pts } = G!;
    const cw = canvas.width, ch = canvas.height;
    const pxr = cw / Math.max(1, W);
    // the glow batch starts with the contact shadow (negative alpha darkens): drawn first, with normal blending
    gl.useProgram(pGlow);
    gl.uniformMatrix4fv(uGlow.vp, false, VP);
    gl.bindVertexArray(glow.vao); gl.bindBuffer(gl.ARRAY_BUFFER, glow.buf);
    gl.bufferData(gl.ARRAY_BUFFER, GB.data.subarray(0, GB.n * 9), gl.DYNAMIC_DRAW);
    blendState.normal();
    if (shadowN) gl.drawArrays(gl.TRIANGLES, 0, shadowN);
    // slabs
    gl.useProgram(pTri);
    gl.uniformMatrix4fv(uTri.vp, false, VP);
    gl.bindVertexArray(tri.vao); gl.bindBuffer(gl.ARRAY_BUFFER, tri.buf);
    gl.bufferData(gl.ARRAY_BUFFER, TB.data.subarray(0, TB.n * 7), gl.DYNAMIC_DRAW);
    gl.drawArrays(gl.TRIANGLES, 0, TB.n);
    // crisp lines
    gl.useProgram(pLine);
    gl.uniformMatrix4fv(uLine.vp, false, VP);
    gl.uniform2f(uLine.res, cw, ch);
    gl.uniform1f(uLine.px, pxr);
    drawLines(LB, lineBase);
    // light: glow lines, pools and halos, packets (additive)
    blendState.add();
    drawLines(LG, lineGlow);
    gl.useProgram(pGlow);
    gl.bindVertexArray(glow.vao);
    if (GB.n > shadowN) gl.drawArrays(gl.TRIANGLES, shadowN, GB.n - shadowN);
    gl.useProgram(pPt);
    gl.uniformMatrix4fv(uPt.vp, false, VP);
    gl.uniform1f(uPt.px, pxr);
    gl.bindVertexArray(pts.vao); gl.bindBuffer(gl.ARRAY_BUFFER, pts.buf);
    gl.bufferData(gl.ARRAY_BUFFER, PB.data.subarray(0, PB.n * 8), gl.DYNAMIC_DRAW);
    gl.drawArrays(gl.POINTS, 0, PB.n);
    gl.bindVertexArray(null);
  }

  const loop = createLoop((dt) => {
    if (lost || !G) return;
    t += dt;
    const k = dt === 0 ? 1 : Math.min(1, dt * 10);
    eS = mix(eS, state['e'] ?? 0, k); mS = mix(mS, state['m'] ?? 0, k);
    if (Math.abs(eS - (state['e'] ?? 0)) < 1e-4) eS = state['e'] ?? 0;
    if (Math.abs(mS - (state['m'] ?? 0)) < 1e-4) mS = state['m'] ?? 0;
    pxS = mix(pxS, px, Math.min(1, dt * 3)); pyS = mix(pyS, py, Math.min(1, dt * 3));
    pulseA = Math.max(0, pulseA - dt * 0.8);
    frame();
    const lo = ss(0.35, 0.8, eS) * (1 - ss(0, 0.12, mS));
    if (lo > 0.001) {
      const key = Array.from(labels, (v) => v.toFixed(0)).join();
      if (key !== labelKey) { labelKey = key; emit('labels', labels.slice()); }
    }
  }, {
    reducedMotion: init.reducedMotion,
    onSlow: (level) => { quality = level === 1 ? 0.75 : 0.6; resize(W, H, dpr); },
  });

  function resize(w: number, h: number, d: number) {
    W = Math.max(1, w); H = Math.max(1, h); dpr = Math.min(d, mobile ? 1.5 : 1.75);
    canvas.width = Math.max(1, Math.round(W * dpr * quality)); canvas.height = Math.max(1, Math.round(H * dpr * quality));
    tilesDirty = true;
    loop.once();
  }

  loop.start();
  loop.once();
  return {
    resize,
    set(s: SceneState) {
      for (const key in s) {
        const v = s[key]!;
        if (key[0] === 'c' || key === 'lay' || key === 'aw' || key === 'ah') { if (state[key] !== v) tilesDirty = true; }
        if (key === 'pulse' && v !== lastPulse) { lastPulse = v; pulseA = 1; }
        state[key] = v;
      }
      if (!loop.running) loop.once();
    },
    pointer(x: number, y: number) { px = x; py = y; },
    setVisible: (v) => { loop.setVisible(v); if (v) loop.once(); },
    destroy() {
      loop.cancel();
      ctxEvents.forEach(([n, h]) => canvas.removeEventListener(n, h));
      if (!gl.isContextLost()) G?.dispose();
      G = null;
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
};
