/**
 * Proves that pruning the engine's duplicate-detection set (`delivered`) changes nothing observable.
 *
 * Method: run the production engine and an unpruned reference engine (`pruneFloor: () => 0`) in
 * lock-step on identical seeded scenarios and compare a fingerprint of the full state after every
 * step: all counters, lost(), notices, alerts and every event's id / phase / attempts / worker /
 * position. Then show the comparison is sharp enough to catch a dedup bug: with duplicates injected
 * on purpose, deliberately wrong prune floors diverge from the reference and the correct one does not.
 */
import { describe, expect, it } from 'vitest';
import { createEngine, deliverableFloor, type Ev, type EngineOptions, type Phase } from '../../src/scripts/lab/engine';
import { rand } from '../../src/scripts/lab/rand';

type Engine = ReturnType<typeof createEngine>;
const DT = 1 / 60;
const PHASES: Phase[] = ['travel', 'queued', 'toWorker', 'processing', 'stalled', 'retry', 'toDlq', 'dlq', 'out'];
const TERMINAL = new Set<Phase>(['out', 'toDlq', 'dlq']);

/** Engine plus a record of everything it reported through its hooks. */
function rig(seed: number, options?: EngineOptions) {
  const log = { notices: [] as string[], alerts: [] as string[] };
  const engine = createEngine({
    notice: (n) => log.notices.push(n),
    alert: (a) => log.alerts.push(`${a.id}:${a.rule}:${a.severity}:${a.at.toFixed(6)}:${a.source}`),
  }, seed, options);
  return { engine, log };
}

/** FNV-1a over the full observable state. */
function fingerprint(e: Engine) {
  let h = 0x811c9dc5;
  const mix = (n: number) => { h = Math.imul(h ^ (n | 0), 0x01000193) >>> 0; };
  const c = e.counters;
  [c.ingested, c.delivered, c.alerts, c.redelivered, c.dlq, c.dup, e.lost(), e.inFlight(), e.queueDepth()].forEach(mix);
  e.owner.forEach(mix);
  e.alive.forEach((a) => mix(a ? 1 : 0));
  for (const ev of e.events) {
    mix(ev.id); mix(PHASES.indexOf(ev.phase)); mix(ev.attempts); mix(ev.worker); mix(ev.poison ? 1 : 0); mix(ev.alert ? 1 : 0);
    mix(Math.round(ev.ax * 1e6)); mix(Math.round(ev.ay * 1e6)); mix(Math.round(ev.t * 1e6));
  }
  return h;
}

/** A seeded, varied operator: bursts, malformed events, worker stops/restarts, sometimes in bursts of clicks. */
function operator(seed: number) {
  const r = rand(seed);
  return (engine: Engine, stepIndex: number) => {
    if (stepIndex % 30 !== 0) return; // decide twice per simulated second
    const x = r();
    // Average load stays below capacity with one worker down, as it does for a visitor clicking around.
    if (x < 0.012) engine.burst();
    else if (x < 0.024) engine.poison();
    else if (x < 0.036) { if (engine.alive[1]) engine.stopWorker(); else engine.restartWorker(); }
    else if (x < 0.038) { for (let i = 0; i < 6; i++) engine.burst(); }
    else if (x < 0.040) { for (let i = 0; i < 5; i++) engine.poison(); }
  };
}

/**
 * Fault injection for the sensitivity check: clone a non-terminal event so the same id travels twice.
 * The engine never does this itself (an id is carried by exactly one object); it stands in for a dedup
 * bug's trigger. Both copies will be indexed, so dup must rise by exactly one per injection.
 *  - 'requeue': the copy re-enters the queue (a double enqueue).
 *  - 'acked': the copy is already processed and about to be indexed while the original still waits:
 *    the classic at-least-once case of a worker that finished but whose acknowledgement was lost.
 */
type Inject = { every: number; pick: (ev: Ev) => boolean; mode?: 'requeue' | 'acked' };
function injectDuplicate(e: Engine, { pick, mode = 'requeue' }: Inject) {
  const src = e.events.find((ev) => !ev.poison && !TERMINAL.has(ev.phase) && pick(ev));
  if (!src) return false;
  e.events.push(mode === 'acked'
    ? { ...src, phase: 'travel', next: 5, t: 0, dur: 0.1, worker: -1, timer: 0 }
    : { ...src, phase: 'queued', worker: -1, t: src.dur, timer: 0 });
  return true;
}

/** Calm operator: only stops and restarts worker 2 (every 12 s), so queues stay short and stalls are frequent. */
const calm = () => (engine: Engine, stepIndex: number) => {
  if (stepIndex % (12 * 60) === 0) { if (engine.alive[1]) engine.stopWorker(); else engine.restartWorker(); }
};

interface Lockstep {
  candidate: EngineOptions;
  inject?: Inject;
  op?: (seed: number) => (engine: Engine, stepIndex: number) => void;
}
interface LockstepResult { maxDepth: number; firstDivergence: number; dupA: number; dupB: number; injected: number; maxTrackedA: number; maxTrackedB: number }

/**
 * Runs a candidate and the unpruned reference side by side, compares the full state after every step,
 * then lets both drain for 2 simulated minutes (worker restarted, no input) so every copy is settled.
 */
function lockstep(seed: number, seconds: number, { candidate, inject, op = operator }: Lockstep): LockstepResult {
  const A = rig(seed, candidate);
  const B = rig(seed, { pruneFloor: () => 0 }); // reference: never forgets a delivered id
  const opA = op(seed * 7 + 1), opB = op(seed * 7 + 1);
  let maxDepth = 0, firstDivergence = -1, injected = 0, maxTrackedA = 0, maxTrackedB = 0;
  const steps = seconds * 60, drain = 120 * 60;
  for (let i = 0; i < steps + drain; i++) {
    if (i < steps) {
      opA(A.engine, i); opB(B.engine, i);
      if (inject && i % inject.every === inject.every - 1) {
        const a = injectDuplicate(A.engine, inject), b = injectDuplicate(B.engine, inject);
        if (a !== b) { firstDivergence = i; break; }
        if (a) injected++;
      }
    } else if (i === steps) {
      if (!A.engine.alive[1]) A.engine.restartWorker();
      if (!B.engine.alive[1]) B.engine.restartWorker();
    }
    A.engine.step(DT); B.engine.step(DT);
    maxTrackedA = Math.max(maxTrackedA, A.engine.trackedIds());
    maxTrackedB = Math.max(maxTrackedB, B.engine.trackedIds());
    if (i % 60 === 0) maxDepth = Math.max(maxDepth, A.engine.queueDepth());
    if (fingerprint(A.engine) !== fingerprint(B.engine)
      || A.log.notices.length !== B.log.notices.length || A.log.alerts.length !== B.log.alerts.length) { firstDivergence = i; break; }
  }
  if (firstDivergence < 0) {
    expect(A.log.notices).toEqual(B.log.notices);
    expect(A.log.alerts).toEqual(B.log.alerts);
    expect(A.engine.counters).toEqual(B.engine.counters);
  }
  return { maxDepth, firstDivergence, dupA: A.engine.counters.dup, dupB: B.engine.counters.dup, injected, maxTrackedA, maxTrackedB };
}

describe('dedup pruning is observationally equivalent to no pruning', () => {
  it.each([1, 42, 1337])('matches the unpruned reference step for step over 1 simulated hour (seed %i)', (seed) => {
    const r = lockstep(seed, 3600, { candidate: {} });
    expect(r.firstDivergence).toBe(-1);
    expect(r.maxDepth).toBeLessThan(130); // backpressure holds intake at 100 queued
    // Pruning is what keeps memory flat; the reference grows with every delivered id.
    expect(r.maxTrackedA).toBeLessThan(250);
    expect(r.maxTrackedB).toBeGreaterThan(5000);
  }, 60_000);

  it('still matches, and detects every duplicate, when the same event is acknowledged-and-redelivered', () => {
    const r = lockstep(6, 900, { candidate: {}, inject: { every: 53, mode: 'acked', pick: () => true } });
    expect(r.firstDivergence).toBe(-1);
    expect(r.injected).toBeGreaterThan(800);
    expect(r.dupA).toBe(r.injected);
  }, 60_000);

  it('still matches, and detects every duplicate, when an event is enqueued twice', () => {
    // Clones of events in every deliverable phase, including retry waits and stalled (unacknowledged) ones.
    const r = lockstep(5, 900, { candidate: {}, inject: { every: 97, pick: () => true } });
    expect(r.firstDivergence).toBe(-1);
    expect(r.injected).toBeGreaterThan(400);
    expect(r.dupA).toBe(r.injected);
    expect(r.dupB).toBe(r.injected);
  }, 60_000);

  it('also matches with duplicates of stalled and retrying events while queues are short', () => {
    const r = lockstep(9, 900, { candidate: {}, op: calm, inject: { every: 23, mode: 'acked', pick: (ev) => ev.phase === 'retry' || ev.phase === 'stalled' } });
    expect(r.firstDivergence).toBe(-1);
    expect(r.injected).toBeGreaterThan(50);
    expect(r.dupA).toBe(r.injected);
  }, 60_000);
});

describe('the equivalence check catches a broken dedup', () => {
  const inject = { every: 97, pick: () => true };

  it('catches forgetting every delivered id each second', () => {
    expect(lockstep(5, 600, { candidate: { pruneFloor: (_ev, nextId) => nextId }, inject }).firstDivergence).toBeGreaterThan(-1);
  });

  it('catches a floor that ignores events waiting to be retried', () => {
    const ignored = new Set<Phase>(['out', 'toDlq', 'dlq', 'retry', 'stalled']);
    const broken = (events: readonly Ev[], nextId: number) => {
      let oldest = nextId;
      for (const e of events) if (!ignored.has(e.phase) && e.id < oldest) oldest = e.id;
      return oldest;
    };
    const r = lockstep(9, 900, { candidate: { pruneFloor: broken }, op: calm, inject: { every: 23, mode: 'acked', pick: (ev) => ev.phase === 'retry' || ev.phase === 'stalled' } });
    expect(r.firstDivergence).toBeGreaterThan(-1);
  }, 60_000);

  it('catches an off-by-one floor (forgets the oldest deliverable id)', () => {
    expect(lockstep(5, 900, { candidate: { pruneFloor: (ev, n) => deliverableFloor(ev, n) + 1 }, inject }).firstDivergence).toBeGreaterThan(-1);
  }, 60_000);
});

describe('the premises of the pruning argument hold in the engine', () => {
  it('ids are assigned once, increasing; one object per id; a terminal event never becomes deliverable again; nothing is indexed below the floor', () => {
    const { engine } = rig(21);
    const op = operator(77);
    const everSeen = new Set<number>();
    const terminal = new Set<number>();
    const indexed = new Set<number>();
    let maxId = 0, violations = 0, belowFloor = 0, floor = 1;
    for (let i = 0; i < 3600 * 60; i++) {
      op(engine, i);
      engine.step(DT);
      const live = new Set<number>();
      const prevMax = maxId;
      for (const ev of engine.events) {
        if (live.has(ev.id)) violations++; // two live objects carrying one id
        live.add(ev.id);
        if (!everSeen.has(ev.id)) {
          if (ev.id <= prevMax) violations++; // a new id must be above every id seen before
          everSeen.add(ev.id);
          maxId = Math.max(maxId, ev.id);
        }
        if (TERMINAL.has(ev.phase)) terminal.add(ev.id);
        else if (terminal.has(ev.id)) violations++; // came back from a terminal phase
        if (ev.phase === 'out' && !indexed.has(ev.id)) {
          indexed.add(ev.id);
          if (ev.id < floor) belowFloor++; // indexed although below the floor of the previous step
        }
      }
      floor = deliverableFloor(engine.events, maxId + 1);
    }
    expect(everSeen.size).toBeGreaterThan(8000);
    expect(violations).toBe(0);
    expect(belowFloor).toBe(0);
    expect(engine.counters.dup).toBe(0);
  }, 60_000);

  it('does not rely on in-order delivery: events are indexed out of id order', () => {
    const { engine } = rig(3);
    const order: number[] = [];
    const seen = new Set<number>();
    engine.stopWorker(); // forces redeliveries and a failover
    for (let i = 0; i < 120 * 60; i++) {
      if (i === 20 * 60) engine.restartWorker();
      if (i % 600 === 0) engine.poison();
      engine.step(DT);
      for (const ev of engine.events) if (ev.phase === 'out' && !seen.has(ev.id)) { seen.add(ev.id); order.push(ev.id); }
    }
    const inversions = order.filter((id, i) => i > 0 && id < order[i - 1]!).length;
    expect(inversions).toBeGreaterThan(0);
  });
});
