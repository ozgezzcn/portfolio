import { describe, expect, it } from 'vitest';
import { createEngine, MAX_DELIVER } from '../../src/scripts/lab/engine';

const run = (e: ReturnType<typeof createEngine>, seconds: number) => {
  for (let i = 0; i < seconds * 60; i++) e.step(1 / 60);
};

describe('lab engine', () => {
  it('accounts for every event in steady state', () => {
    const e = createEngine();
    run(e, 30);
    const c = e.counters;
    expect(c.ingested).toBeGreaterThan(50);
    expect(e.lost()).toBe(0);
    expect(c.dup).toBe(0);
    expect(c.delivered + c.dlq + e.inFlight()).toBe(c.ingested);
  });

  it('redelivers and fails over when a worker stops, without loss or duplication', () => {
    const notices: string[] = [];
    const e = createEngine({ notice: (n) => notices.push(n) });
    run(e, 5);
    // Stop worker 2 while it holds an unacknowledged event.
    while (!e.events.some((ev) => ev.worker === 1 && (ev.phase === 'toWorker' || ev.phase === 'processing'))) e.step(1 / 60);
    e.stopWorker();
    e.burst();
    run(e, 20);
    expect(notices).toContain('stopped');
    expect(notices).toContain('failover');
    expect(e.owner[1]).not.toBe(1); // partition 2 moved off the stopped worker
    expect(e.counters.redelivered).toBeGreaterThan(0);
    e.restartWorker();
    run(e, 30);
    expect(e.owner[1]).toBe(1);
    expect(e.lost()).toBe(0);
    expect(e.counters.dup).toBe(0);
  });

  it(`dead-letters a malformed event after ${MAX_DELIVER} attempts`, () => {
    const e = createEngine();
    run(e, 3);
    e.poison();
    run(e, 25);
    expect(e.counters.dlq).toBe(1);
    expect(e.counters.redelivered).toBeGreaterThanOrEqual(MAX_DELIVER - 1);
    expect(e.lost()).toBe(0);
  });

  it('raises explainable alerts from correlation rules', () => {
    const alerts: string[] = [];
    const e = createEngine({ alert: (a) => alerts.push(a.rule) });
    run(e, 60);
    expect(alerts.length).toBe(e.counters.alerts);
    expect(alerts.length).toBeGreaterThan(0);
    expect(new Set(alerts).size).toBeGreaterThan(1);
  });

  it('is deterministic for a given seed', () => {
    const a = createEngine({}, 7), b = createEngine({}, 7);
    run(a, 10); run(b, 10);
    expect(a.counters).toEqual(b.counters);
  });
});

describe('lab engine over a long session', () => {
  /** Accounting identity: every ingested event is indexed, dead-lettered or still in flight. */
  const accounted = (e: ReturnType<typeof createEngine>) => {
    const c = e.counters;
    return e.lost() === 0 && c.dup === 0 && c.ingested === c.delivered + c.dlq + e.inFlight();
  };

  it('keeps memory bounded and the invariants intact over 30 simulated minutes of bursts, malformed events and worker restarts', () => {
    const e = createEngine({}, 3);
    let maxEvents = 0, maxDepth = 0, maxTracked = 0, poisons = 0, broken = 0;
    for (let s = 0; s < 30 * 60; s++) {
      if (s % 30 === 0) e.burst();
      if (s % 45 === 7) { e.poison(); poisons++; }
      if (s % 120 === 30) e.stopWorker();
      if (s % 120 === 75) e.restartWorker();
      for (let i = 0; i < 60; i++) {
        e.step(1 / 60);
        if (!accounted(e)) broken++;
      }
      maxEvents = Math.max(maxEvents, e.events.length);
      maxDepth = Math.max(maxDepth, e.queueDepth());
      maxTracked = Math.max(maxTracked, e.trackedIds());
    }
    expect(broken).toBe(0); // checked after every one of the 108,000 steps
    expect(e.counters.ingested).toBeGreaterThan(5000);
    // The live event array is bounded by pipeline capacity, not by session length.
    expect(maxEvents).toBeLessThan(120);
    expect(maxDepth).toBeLessThan(80);
    // Duplicate detection does not grow with session length (it would otherwise hold every id ever delivered).
    expect(maxTracked).toBeLessThan(200);
    // Telemetry keeps a fixed 60-sample window.
    expect(e.telemetry.rate.length).toBe(60);
    expect(e.telemetry.depth.length).toBe(60);
    // The dead-letter display keeps at most 12 markers; every dead-lettered event stays counted.
    expect(e.events.filter((ev) => ev.phase === 'dlq').length).toBeLessThanOrEqual(12);

    // After a calm minute the pipeline drains back to steady state and every malformed event is accounted for.
    for (let i = 0; i < 60 * 60; i++) e.step(1 / 60);
    expect(accounted(e)).toBe(true);
    expect(e.counters.dlq).toBe(poisons);
    expect(e.queueDepth()).toBeLessThan(10);
    expect(e.events.filter((ev) => ev.phase !== 'dlq').length).toBeLessThan(40);
  });

  it('recovers partition ownership on every restart cycle', () => {
    const e = createEngine({}, 11);
    for (let cycle = 0; cycle < 10; cycle++) {
      run(e, 5);
      e.stopWorker();
      run(e, 4);
      expect(e.owner[1]).toBe(2); // partition 2 failed over to worker 3
      e.restartWorker();
      run(e, 1);
      expect(e.owner).toEqual([0, 1, 2]);
      expect(accounted(e)).toBe(true);
    }
  });
});
