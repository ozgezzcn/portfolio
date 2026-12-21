/**
 * Engineering Lab view: runs the engine, draws it (canvas.ts) and keeps the accessible DOM in sync:
 * status pills, counters, accounting line, telemetry, event log, alerts and a polite live region.
 *
 * Loaded lazily by story.ts. Start-up work is split into short tasks (pre-warm slices yield to the
 * main thread), the canvas is sized from ResizeObserver (no forced layout), the loop runs only while
 * the instrument is on screen and the tab is visible, and drawing is skipped while the canvas is
 * off screen. Under reduced motion nothing animates: each control jumps to its result instead.
 */
import { createEngine, type Alert, type Notice } from './engine';
import { createRenderer } from './canvas';
import { createTracer } from './trace';
import { fill, type LabStrings } from './strings';

type Act = 'play' | 'burst' | 'worker' | 'poison';
type PillKind = 'ok' | 'bad' | 'warn' | 'retry' | 'back' | 'idle' | 'dlq';

const PILL_ICON: Record<PillKind, string> = { ok: '●', bad: '✕', warn: '↻', retry: '↺', back: '✓', idle: '–', dlq: '◆' };
const SEVERITY_ICON: Record<Alert['severity'], string> = { critical: '◆', high: '▲', medium: '●' };
const PREWARM_SECONDS = 8;
const STEP = 1 / 60;

/** Yields to the main thread between start-up slices (scheduler.yield where available). */
const yieldTask = (): Promise<void> => {
  const s = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler;
  return s?.yield ? s.yield() : new Promise((r) => setTimeout(r, 0));
};

export function mountLab(root: HTMLElement, opts: { reduced: boolean; onAlert?: () => void }) {
  performance.mark('lab:mount');
  const canvas = root.querySelector<HTMLCanvasElement>('[data-lab-canvas]');
  const stringsEl = root.querySelector<HTMLScriptElement>('[data-lab-strings]');
  if (!canvas || !stringsEl || !canvas.getContext) return () => {};
  const S = JSON.parse(stringsEl.textContent ?? '{}') as LabStrings;
  const $ = <T extends Element = HTMLElement>(sel: string) => root.querySelector<T>(sel)!;
  const $$ = <T extends Element = HTMLElement>(sel: string) => Array.from(root.querySelectorAll<T>(sel));

  const live = $('[data-lab-live]');
  const stageBtns = $$<HTMLButtonElement>('[data-stage-btn]');
  const detail = { k: $('[data-detail-k]'), t: $('[data-detail-t]'), m: $('[data-detail-m]') };
  const statEl = Object.fromEntries(['ingested', 'delivered', 'alerts', 'redelivered', 'dlq', 'inv'].map((k) => [k, $(`[data-stat="${k}"]`)])) as Record<string, HTMLElement>;
  const acct = $('[data-acct]');
  const btn = Object.fromEntries((['play', 'burst', 'worker', 'poison'] as Act[]).map((a) => [a, $<HTMLButtonElement>(`[data-act="${a}"]`)])) as Record<Act, HTMLButtonElement>;
  const label = (a: Act) => btn[a].querySelector<HTMLElement>('[data-label]') ?? btn[a];
  const hint = (a: Act) => $(`[data-hint="${a}"]`);
  const pill = { workers: $('[data-pill="workers"]'), retry: $('[data-pill="retry"]') };
  const logList = $<HTMLOListElement>('[data-log]');
  const alertList = $<HTMLOListElement>('[data-alerts]');
  const alertEmpty = $('[data-alerts-empty]');
  const tele = {
    rate: { line: $('[data-spark="rate"]'), area: $('[data-area="rate"]'), now: $('[data-tele="rate"]'), max: $('[data-tele-max="rate"]') },
    depth: { line: $('[data-spark="depth"]'), area: $('[data-area="depth"]'), now: $('[data-tele="depth"]'), max: $('[data-tele-max="depth"]') },
  };
  const burstMarks = $('[data-marks]');

  const fmt = new Intl.NumberFormat(S.lang);
  const setText = (el: HTMLElement, s: string) => { if (el.textContent !== s) el.textContent = s; };

  /* ---------- simulation state ---------- */
  let clock = 0, restartedAt = -99, alertAt = -99, warming = true, selected = 0;
  let batch: string[] | null = null; // collects announcements while reduced motion jumps ahead
  const bursts: number[] = [];
  const tracer = createTracer();

  /**
   * Polite announcements, coalesced: messages arriving within one 400 ms window collapse into the last one, so a
   * burst of clicks or arrow-key presses is announced once, as its final state. The same message is
   * not repeated within 4 s (burst, malformed-event or DLQ spam). The visible log records every step.
   */
  let lastSaid = '', lastSaidAt = -Infinity, pending = '', sayTimer = 0;
  const flushSay = () => {
    sayTimer = 0;
    const now = performance.now();
    if (!pending || (pending === lastSaid && now - lastSaidAt < 4000)) { pending = ''; return; }
    live.textContent = pending;
    lastSaid = pending; lastSaidAt = now; pending = '';
  };
  const say = (msg: string) => {
    if (batch) { if (!batch.includes(msg)) batch.push(msg); return; }
    pending = msg;
    if (!sayTimer) sayTimer = window.setTimeout(flushSay, 400); // not reset: latency stays at most 400 ms
  };
  const engine = createEngine({
    notice: (n: Notice) => {
      if (warming) return;
      if (n === 'restarted') restartedAt = clock;
      if (n === 'burst') bursts.push(clock);
      say(S.notices[n]);
      addLog(S.notices[n]);
    },
    alert: (a) => {
      pushAlert(a);
      if (warming) return;
      alertAt = clock;
      opts.onAlert?.();
    },
  });
  const step = (dt: number) => { clock += dt; engine.step(dt); tracer.update(engine, clock); };
  const renderer = createRenderer(canvas, engine, S);
  const drawState = () => ({ selected, clock, restartedAt, alertAt, trace: tracer.current, reduced: opts.reduced });

  /* ---------- log and alerts ---------- */
  function addLog(msg: string) {
    logList.querySelector('[data-log-empty]')?.remove();
    const li = document.createElement('li');
    const t = document.createElement('span');
    t.className = 'log__t';
    t.textContent = `t+${clock.toFixed(1)}s`;
    li.append(t, document.createTextNode(msg));
    logList.prepend(li);
    while (logList.children.length > 4) logList.lastElementChild!.remove();
  }

  function pushAlert(a: Alert) {
    alertEmpty.hidden = true;
    const rule = S.rules[a.rule];
    const li = document.createElement('li');
    li.className = `alert alert--${a.severity}`;
    const t = new Date(Date.UTC(2026, 0, 1, 9, 0, 0) + a.at * 1000).toISOString().slice(11, 19);
    const parts: [string, string][] = [
      ['alert__sev', `${SEVERITY_ICON[a.severity]} ${S.severity[a.severity]}`],
      ['alert__name', rule.name],
      ['alert__meta', `${t} · ${a.source}`],
      ['alert__why', rule.explain],
    ];
    for (const [cls, s] of parts) { const el = document.createElement('span'); el.className = cls; el.textContent = s; li.append(el); }
    alertList.prepend(li);
    while (alertList.children.length > 3) alertList.lastElementChild!.remove();
  }

  /* ---------- text sync ---------- */
  function setPill(el: HTMLElement, kind: PillKind, msg: string) {
    if (el.dataset['kind'] === kind && el.dataset['msg'] === msg) return;
    el.dataset['kind'] = kind; el.dataset['msg'] = msg;
    el.firstElementChild!.textContent = PILL_ICON[kind];
    el.lastElementChild!.textContent = msg;
  }

  const nice = (v: number) => (v <= 5 ? 5 : v <= 10 ? 10 : Math.ceil(v / 10) * 10);
  function spark(t: typeof tele.rate, data: number[], unit: string) {
    const max = nice(Math.max(...data, 1));
    const pts = data.map((v, i) => `${(((i + 60 - data.length) / 59) * 200).toFixed(1)},${(46 - (v / max) * 42).toFixed(1)}`);
    const line = pts.join(' ') || '0,46 200,46';
    t.line.setAttribute('points', line);
    t.area.setAttribute('points', pts.length ? `${pts[0]!.split(',')[0]},46 ${line} 200,46` : '0,46 200,46');
    setText(t.max, String(max));
    setText(t.now, `${data.at(-1) ?? 0}${unit}`);
  }

  function syncMarks() {
    while (bursts.length && clock - bursts[0]! >= 59) bursts.shift(); // keep only the visible window
    const recent = bursts;
    const html = recent.map((b, i) => {
      const x = (1 - (clock - b) / 59) * 100;
      return `<span class="mark${i === recent.length - 1 ? ' mark--label' : ''}${x > 70 ? ' mark--end' : ''}" style="left:${x.toFixed(1)}%"><span>${S.telemetry.burst}</span></span>`;
    }).join('');
    if (burstMarks.dataset['html'] !== html) { burstMarks.dataset['html'] = html; burstMarks.innerHTML = html; }
  }

  function metric(i: number) {
    const c = engine.counters;
    switch (i) {
      case 0: return `${S.stats.ingested}: ${fmt.format(c.ingested)}`;
      case 1: return `${S.telemetry.depth}: ${engine.queueDepth()}`;
      case 2: return `${engine.alive.filter(Boolean).length}/3 · ${engine.owner.map((w, p) => `P${p + 1}→W${w + 1}`).join(' ')}`;
      case 3: return `${S.stats.alerts}: ${fmt.format(c.alerts)}`;
      case 4: return `${S.stats.delivered}: ${fmt.format(c.delivered)}`;
      default: return `${S.stats.delivered}: ${fmt.format(c.delivered)} · ${S.stats.alerts}: ${fmt.format(c.alerts)}`;
    }
  }

  function syncText() {
    const c = engine.counters;
    setText(statEl['ingested']!, fmt.format(c.ingested));
    setText(statEl['delivered']!, fmt.format(c.delivered));
    setText(statEl['alerts']!, fmt.format(c.alerts));
    setText(statEl['redelivered']!, fmt.format(c.redelivered));
    setText(statEl['dlq']!, fmt.format(c.dlq));
    setText(statEl['inv']!, `${engine.lost()} / ${c.dup}`);
    setText(acct, fill(S.accounting, { ingested: fmt.format(c.ingested), delivered: fmt.format(c.delivered), dlq: fmt.format(c.dlq), inflight: fmt.format(engine.inFlight()) }));
    setText(detail.m, metric(selected));
    spark(tele.rate, engine.telemetry.rate, S.telemetry.perSecond);
    spark(tele.depth, engine.telemetry.depth, '');
    syncMarks();

    const st = S.status;
    if (!engine.alive[1]) setPill(pill.workers, engine.owner[1] === 1 ? 'bad' : 'warn', engine.owner[1] === 1 ? st.down : st.failover);
    else if (clock - restartedAt < 4) setPill(pill.workers, 'back', st.recovered);
    else setPill(pill.workers, 'ok', st.normal);

    const tr = tracer.current;
    if (tr && !tr.result && tr.poison) setPill(pill.retry, 'retry', fill(st.retrying, { id: tr.id, a: Math.min(3, tr.attempts + 1) }));
    else if (tr && !tr.result) setPill(pill.retry, 'retry', fill(st.redelivering, { id: tr.id }));
    else if (c.dlq > 0) setPill(pill.retry, 'dlq', fill(st.dlq, { n: fmt.format(c.dlq) }));
    else setPill(pill.retry, 'idle', st.retryIdle);
  }

  /* ---------- drawing ---------- */
  let canvasVisible = false;
  const drawNow = () => { if (canvasVisible) renderer.draw(drawState()); };

  /* ---------- stage selection ---------- */
  function select(i: number, announce = true) {
    selected = i;
    stageBtns.forEach((b, j) => b.setAttribute('aria-pressed', String(j === i)));
    setText(detail.k, `${String(i + 1).padStart(2, '0')} · ${S.stages[i]!.label}`);
    setText(detail.t, S.stages[i]!.detail);
    setText(detail.m, metric(i));
    if (!running) drawNow();
    if (announce) say(`${S.stages[i]!.label}: ${S.stages[i]!.detail}`);
  }

  /* ---------- loop ---------- */
  let running = false, raf = 0, last = 0, onScreen = false, textAcc = 0, disposed = false, playing = !opts.reduced;
  const frame = (now: number) => {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    step(dt);
    drawNow();
    textAcc += dt;
    if (textAcc > 0.25) { textAcc = 0; syncText(); }
    raf = requestAnimationFrame(frame);
  };
  function sync() {
    const should = playing && onScreen && !document.hidden && !warming && !disposed;
    if (should && !running) { running = true; last = performance.now(); raf = requestAnimationFrame(frame); }
    else if (!should && running) { running = false; cancelAnimationFrame(raf); syncText(); drawNow(); }
  }

  /** Reduced motion: run the simulation forward without animating, then show the resulting still. */
  function jump(seconds: number, done?: () => boolean) {
    // Start from a message still waiting in the coalescing window (the click's own notice), then the jump's.
    clearTimeout(sayTimer); sayTimer = 0;
    batch = pending ? [pending] : [];
    pending = '';
    for (let t = 0; t < seconds; t += STEP) { step(STEP); if (done?.()) break; }
    const msgs = batch;
    batch = null;
    if (msgs.length) {
      live.textContent = lastSaid = msgs.join(' '); lastSaidAt = performance.now();
    }
    syncText();
    drawNow();
  }
  const still = () => opts.reduced && !playing;
  const setPlay = (p: boolean) => {
    playing = p;
    setText(label('play'), p ? S.controls.pause : S.controls.play);
    setText(hint('play'), p ? S.hints.pause : S.hints.play);
    btn.play.setAttribute('aria-pressed', String(p));
    btn.play.dataset['state'] = p ? 'playing' : 'paused';
    sync();
  };
  const resume = () => { if (!playing) setPlay(true); };

  /* ---------- wiring (after pre-warm, so no action is lost to the warm-up) ---------- */
  const ac = new AbortController();
  const on = <K extends keyof HTMLElementEventMap>(el: HTMLElement, ev: K, fn: (e: HTMLElementEventMap[K]) => void) =>
    el.addEventListener(ev, fn as EventListener, { signal: ac.signal });

  function wire() {
    stageBtns.forEach((b, i) => {
      on(b, 'click', () => select(i));
      on(b, 'keydown', (e) => {
        const n = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? i + 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? i - 1
          : e.key === 'Home' ? 0 : e.key === 'End' ? stageBtns.length - 1 : null;
        if (n === null) return;
        e.preventDefault();
        const j = (n + stageBtns.length) % stageBtns.length;
        stageBtns[j]!.focus();
        select(j);
      });
    });
    on(btn.play, 'click', () => setPlay(!playing));
    on(btn.burst, 'click', () => {
      engine.burst();
      if (still()) jump(2); else resume();
    });
    on(btn.worker, 'click', () => {
      const stopping = engine.alive[1];
      if (stopping) engine.stopWorker(); else engine.restartWorker();
      const down = !engine.alive[1];
      setText(label('worker'), down ? S.controls.restartWorker : S.controls.stopWorker);
      setText(hint('worker'), down ? S.hints.restartWorker : S.hints.stopWorker);
      btn.worker.setAttribute('aria-pressed', String(down));
      btn.worker.dataset['state'] = down ? 'down' : 'up';
      if (still()) jump(stopping ? 4 : 1.5, stopping ? () => engine.owner[1] !== 1 : undefined);
      else { resume(); syncText(); drawNow(); }
    });
    on(btn.poison, 'click', () => {
      const before = engine.counters.dlq;
      engine.poison();
      if (still()) jump(30, () => engine.counters.dlq > before); else resume();
    });
    document.addEventListener('visibilitychange', sync, { signal: ac.signal });
  }

  const ioRoot = new IntersectionObserver((en) => { onScreen = en.some((e) => e.isIntersecting); sync(); });
  const ioCanvas = new IntersectionObserver((en) => { canvasVisible = en.some((e) => e.isIntersecting); if (canvasVisible && !running) drawNow(); });
  const ro = new ResizeObserver((entries) => {
    const r = entries[0]!.contentRect;
    if (!r.width || !r.height) return;
    renderer.resize(r.width, r.height);
    tracer.clearTrail();
    drawNow();
  });

  /* ---------- start-up: pre-warm in slices so the first still is never empty ---------- */
  (async () => {
    const slice = 60; // one simulated second per task
    for (let i = 0; i < PREWARM_SECONDS; i++) {
      for (let k = 0; k < slice; k++) step(STEP);
      await yieldTask();
      if (disposed) return;
    }
    warming = false;
    if (opts.reduced) $('[data-lab-reduced]').hidden = false;
    wire();
    ioRoot.observe(root);
    ioCanvas.observe(canvas);
    ro.observe(canvas);
    select(0, false);
    syncText();
    root.classList.add('lab--live');
    performance.mark('lab:live');
    setPlay(playing);
    // Canvas text uses Geist Mono; redraw once it is available (it is not preloaded).
    document.fonts?.load(`500 11px "Geist Mono"`).then(() => { if (!disposed && !running) drawNow(); }).catch(() => {});
  })();

  return () => {
    disposed = true;
    clearTimeout(sayTimer);
    ac.abort(); ioRoot.disconnect(); ioCanvas.disconnect(); ro.disconnect();
    cancelAnimationFrame(raf); running = false;
  };
}
