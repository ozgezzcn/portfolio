/** Contract between the page and a WebGL scene, whether it runs in a worker or on the main thread. */
export interface SceneInit { width: number; height: number; dpr: number; reducedMotion: boolean; mobile: boolean }

/** Numeric scene state, e.g. { e: 0.4, sel: 2 }. Each scene defines its own keys. */
export type SceneState = Record<string, number>;

export interface Renderer {
  resize(width: number, height: number, dpr: number): void;
  set(state: SceneState): void;
  pointer(x: number, y: number): void;
  setVisible(visible: boolean): void;
  destroy(): void;
}

/** A renderer may report data back after a frame (e.g. projected label positions in CSS px). */
export type Emit = (name: string, data: Float32Array) => void;
export type CreateRenderer = (canvas: HTMLCanvasElement | OffscreenCanvas, init: SceneInit, emit: Emit) => Promise<Renderer | null>;

export type ToWorker =
  | ({ type: 'init'; canvas: OffscreenCanvas } & SceneInit)
  | { type: 'resize'; width: number; height: number; dpr: number }
  | { type: 'set'; state: SceneState }
  | { type: 'pointer'; x: number; y: number }
  | { type: 'visible'; visible: boolean }
  | { type: 'destroy' };

export type FromWorker = { type: 'ready' } | { type: 'fail' } | { type: 'emit'; name: string; data: Float32Array };
