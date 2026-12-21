/**
 * Deterministic Lab scenarios with explicit expectations. Timings come from the engine's constants:
 * ack wait 1.6 s, failover 2.2 s, 3 delivery attempts, burst 1.2 s at +16 events/s, backpressure at 100 queued.
 */
import { describe, expect, it } from 'vitest';
import { createEngine, MAX_DELIVER, type Alert, type Notice } from '../../src/scripts/lab/engine';
import { rand } from '../../src/scripts/lab/rand';

type Engine = ReturnType<typeof createEngine>;
const DT = 1 / 60;
const TERMINAL = new Set(['out', 'toDlq', 'dlq']);

function rig(seed = 42) {
  const notices: { n: Notice; t: number }[] = [];
  const alerts: Alert[] = [];
  let t = 0;
  const engine = createEngine({ notice: (n) => notices.push({ n, t }), alert: (a) => alerts.push(a) }, seed);
  const step = (n = 1) => { for (let i = 0; i < n; i++) { t += DT; engine.step(DT); } };
  const run = (seconds: number) => step(Math.round(seconds * 60));
  /** Steps until `pred` holds; returns the simulated seconds it took. Fails after `max` seconds. */
  const until = (pred: () => boolean, max = 60) => {
    const t0 = t;
    while (!pred()) {
      if (t - t0 > max) throw new Error(`condition not reached within ${max} s`);
      step();
    }
    return t - t0;
  };
  return { engine, notices, alerts, step, run, until, now: () => t };
}

const accounted = (e: Engine) =>
  e.lost() === 0 && e.counters.dup === 0 && e.counters.ingested === e.counters.delivered + e.counters.dlq + e.inFlight();
const byId = (e: Engine, id: number) => e.events.find((ev) => ev.id === id);
const busyOn = (e: Engine, w: number) => e.events.find((ev) => ev.worker === w && (ev.phase === 'toWorker' || ev.phase === 'processing'));

describe('worker failure, redelivery, failover and recovery', () => {
  /** Stops worker 2 while it holds an unacknowledged event; returns that event's id. */
  function stopWithEventInHand(r: ReturnType<typeof rig>) {
    r.run(5);
    r.until(() => !!busyOn(r.engine, 1) && !busyOn(r.engine, 1)!.poison);
    const id = busyOn(r.engine, 1)!.id;
    r.engine.stopWorker();
    return id;
  }

  it('worker failure: the event in hand stalls, and nothing is dispatched to the stopped worker', () => {
    const r = rig();
    const id = stopWithEventInHand(r);
    expect(r.engine.alive).toEqual([true, false, true]);
    expect(r.notices.at(-1)!.n).toBe('stopped');
    r.step();
    expect(byId(r.engine, id)!.phase).toBe('stalled');
    let dispatchedToDead = 0;
    for (let i = 0; i < 2 * 60; i++) {
      r.step();
      dispatchedToDead += r.engine.events.filter((ev) => ev.worker === 1 && ev.phase === 'toWorker').length;
    }
    expect(dispatchedToDead).toBe(0);
    // Before failover, partition 2's events wait in the queue instead of going anywhere else.
    expect(r.engine.events.filter((ev) => ev.part === 1 && ev.phase === 'queued').length).toBeGreaterThan(0);
    expect(r.engine.owner[1]).toBe(1);
    expect(accounted(r.engine)).toBe(true);
  });

  it('redelivery: the unacknowledged event is retried after the ack wait and indexed exactly once', () => {
    const r = rig();
    const id = stopWithEventInHand(r);
    const before = r.engine.counters.redelivered;
    const stall = r.until(() => byId(r.engine, id)!.phase === 'retry');
    expect(stall).toBeGreaterThan(1.6 - 2 * DT);
    expect(stall).toBeLessThan(1.6 + 3 * DT);
    expect(r.engine.counters.redelivered).toBe(before + 1);
    expect(byId(r.engine, id)!.attempts).toBe(1);
    let indexed = 0;
    let prev = byId(r.engine, id)!.phase;
    r.until(() => {
      const ev = byId(r.engine, id);
      if (ev && ev.phase === 'out' && prev !== 'out') indexed++;
      prev = ev?.phase ?? prev;
      return !ev;
    }, 60);
    expect(indexed).toBe(1);
    expect(r.engine.counters.dup).toBe(0);
    expect(accounted(r.engine)).toBe(true);
  });

  it('failover: partition 2 moves to worker 3 after 2.2 s and is consumed there', () => {
    const r = rig();
    stopWithEventInHand(r);
    const t = r.until(() => r.engine.owner[1] !== 1);
    expect(t).toBeGreaterThan(2.2 - 2 * DT);
    expect(t).toBeLessThan(2.2 + 2 * DT);
    expect(r.engine.owner).toEqual([0, 2, 2]);
    expect(r.notices.map((n) => n.n)).toEqual(['stopped', 'failover']);
    r.until(() => r.engine.events.some((ev) => ev.part === 1 && ev.worker === 2 && ev.phase === 'processing'), 10);
    expect(accounted(r.engine)).toBe(true);
  });

  it('worker recovery: restart returns partition 2 to worker 2 and the backlog drains', () => {
    const r = rig();
    stopWithEventInHand(r);
    r.run(15);
    r.engine.restartWorker();
    expect(r.engine.owner).toEqual([0, 1, 2]);
    expect(r.engine.alive).toEqual([true, true, true]);
    expect(r.notices.at(-1)!.n).toBe('restarted');
    r.until(() => r.engine.events.some((ev) => ev.worker === 1 && ev.phase === 'processing'), 5);
    r.run(30);
    expect(r.engine.queueDepth()).toBeLessThan(6);
    expect(accounted(r.engine)).toBe(true);
  });

  it('a restart before the failover wait cancels the failover', () => {
    const r = rig();
    stopWithEventInHand(r);
    r.run(1);
    r.engine.restartWorker();
    r.run(5);
    expect(r.notices.map((n) => n.n)).toEqual(['stopped', 'restarted']);
    expect(r.engine.owner).toEqual([0, 1, 2]);
  });
});

describe('malformed events and the dead-letter queue', () => {
  it(`retry exhaustion: a malformed event is tried ${MAX_DELIVER} times, then dead-lettered and never indexed`, () => {
    const r = rig();
    r.run(3);
    const before = { redelivered: r.engine.counters.redelivered, delivered: r.engine.counters.delivered };
    r.engine.poison();
    r.until(() => r.engine.events.some((e) => e.poison), 1); // spawned with the next event
    const ev = r.engine.events.find((e) => e.poison)!;
    expect(ev).toBeDefined();
    const attemptsSeen: number[] = [];
    r.until(() => {
      const cur = byId(r.engine, ev.id)!;
      if (cur.phase === 'retry' && attemptsSeen.at(-1) !== cur.attempts) attemptsSeen.push(cur.attempts);
      expect(cur.phase).not.toBe('out');
      return cur.phase === 'dlq';
    }, 30);
    expect(attemptsSeen).toEqual([1, 2]);
    expect(byId(r.engine, ev.id)!.attempts).toBe(MAX_DELIVER);
    expect(r.engine.counters.dlq).toBe(1);
    expect(r.engine.counters.redelivered - before.redelivered).toBe(MAX_DELIVER - 1);
    expect(r.notices.map((n) => n.n)).toEqual(['poison', 'dlq']);
    expect(accounted(r.engine)).toBe(true);
  });

  it('a malformed event whose worker stops mid-attempt: the stalled attempt counts and it still ends in the DLQ', () => {
    const r = rig(8);
    r.run(3);
    let sent = 0;
    const onW2 = () => r.engine.events.find((e) => e.poison && e.worker === 1 && e.phase === 'processing');
    // Send malformed events until one is being processed by worker 2 (partition = id mod 3).
    r.until(() => { if (!onW2() && r.now() % 1 < DT) { r.engine.poison(); sent++; } return !!onW2(); }, 30);
    const id = onW2()!.id;
    const attempts0 = onW2()!.attempts;
    r.engine.stopWorker();
    r.step();
    expect(byId(r.engine, id)!.phase).toBe('stalled');
    r.until(() => byId(r.engine, id)!.phase !== 'stalled', 3);
    expect(byId(r.engine, id)!.attempts).toBe(attempts0 + 1);
    r.until(() => r.engine.counters.dlq === sent, 60);
    expect(r.engine.events.some((e) => e.poison && !TERMINAL.has(e.phase))).toBe(false);
    expect(accounted(r.engine)).toBe(true);
  });
});

describe('load', () => {
  it('burst: about 22 extra events in 1.2 s, absorbed by the queue and drained', () => {
    const r = rig();
    r.run(20);
    const ingested0 = r.engine.counters.ingested;
    r.engine.burst();
    r.run(1.2);
    const added = r.engine.counters.ingested - ingested0;
    expect(added).toBeGreaterThanOrEqual(20); // (2.4 + 16) × 1.2 ≈ 22
    expect(added).toBeLessThanOrEqual(24);
    let peak = 0;
    for (let i = 0; i < 4 * 60; i++) { r.step(); peak = Math.max(peak, r.engine.queueDepth()); }
    expect(peak).toBeGreaterThan(8);
    expect(Math.max(...r.engine.telemetry.rate)).toBeGreaterThanOrEqual(15);
    r.run(30);
    expect(r.engine.queueDepth()).toBeLessThan(6);
    expect(accounted(r.engine)).toBe(true);
  });

  it('correlation alerts: rules fire in a fixed rotation with fixed severities, ~8 % of processed events', () => {
    const r = rig();
    r.run(600);
    const { alerts } = r;
    expect(alerts.length).toBe(r.engine.counters.alerts);
    expect(alerts.map((a) => a.id)).toEqual(alerts.map((_, i) => i + 1));
    const rotation = [['brute', 'high'], ['exfil', 'medium'], ['escalation', 'critical']];
    alerts.forEach((a, i) => expect([a.rule, a.severity]).toEqual(rotation[i % 3]));
    for (let i = 1; i < alerts.length; i++) expect(alerts[i]!.at).toBeGreaterThanOrEqual(alerts[i - 1]!.at);
    for (const a of alerts) expect(a.source).toMatch(/^host-\d{2}$/);
    const share = r.engine.counters.alerts / r.engine.counters.delivered;
    expect(share).toBeGreaterThan(0.04);
    expect(share).toBeLessThan(0.12);
  });
});

describe('pause/resume and rapid interaction', () => {
  it('pause/resume: no step while paused changes nothing; resuming with capped frame times keeps the invariants', () => {
    const r = rig();
    r.run(10);
    const snap = JSON.stringify({ c: r.engine.counters, ev: r.engine.events });
    // The view stops calling step() while paused, hidden or off screen. Interactions made meanwhile only queue intent.
    expect(JSON.stringify({ c: r.engine.counters, ev: r.engine.events })).toBe(snap);
    r.engine.burst();
    // On resume the view caps dt at 0.05 s, so there is no catch-up jump; mix frame times as a real tab does.
    const dts = [1 / 60, 0.05, 1 / 144, 1 / 30, 0.05, 1 / 120];
    for (let i = 0; i < 3000; i++) { r.engine.step(dts[i % dts.length]!); expect(accounted(r.engine)).toBe(true); }
    expect(r.engine.counters.ingested).toBeGreaterThan(80);
  });

  it('stop/restart spam (every frame for 10 s) never fails over, never loses or duplicates, and settles', () => {
    const r = rig();
    r.run(5);
    for (let i = 0; i < 600; i++) {
      if (r.engine.alive[1]) r.engine.stopWorker(); else r.engine.restartWorker();
      r.step();
      expect(accounted(r.engine)).toBe(true);
    }
    if (!r.engine.alive[1]) r.engine.restartWorker();
    expect(r.notices.some((n) => n.n === 'failover')).toBe(false);
    r.run(30);
    expect(r.engine.owner).toEqual([0, 1, 2]);
    expect(r.engine.queueDepth()).toBeLessThan(6);
    expect(r.engine.events.filter((e) => !TERMINAL.has(e.phase) && e.attempts > 0).length).toBe(0);
    expect(accounted(r.engine)).toBe(true);
  });

  it('poison spam: 40 malformed events at once all end in the DLQ, each after exactly 2 redeliveries', () => {
    const r = rig();
    r.run(5);
    const red0 = r.engine.counters.redelivered;
    for (let i = 0; i < 40; i++) r.engine.poison();
    r.until(() => r.engine.counters.dlq === 40, 300);
    expect(r.engine.counters.redelivered - red0).toBe(80);
    // The display keeps at most 12 DLQ markers; the counter keeps all 40.
    r.run(2);
    expect(r.engine.events.filter((e) => e.phase === 'dlq').length).toBeLessThanOrEqual(12);
    r.run(60);
    expect(r.engine.queueDepth()).toBeLessThan(6);
    expect(accounted(r.engine)).toBe(true);
  });

  it('burst spam: backpressure holds intake at the queue limit, announces once, and the queue drains afterwards', () => {
    const r = rig();
    r.run(5);
    let peak = 0;
    for (let i = 0; i < 60 * 60; i++) {
      if (i % 6 === 0) r.engine.burst(); // ten clicks per second for a minute
      r.step();
      peak = Math.max(peak, r.engine.queueDepth());
      expect(accounted(r.engine)).toBe(true);
    }
    expect(r.engine.holding).toBe(true);
    expect(peak).toBeLessThan(130);
    expect(r.notices.filter((n) => n.n === 'backpressure').length).toBe(1);
    r.run(90);
    expect(r.engine.holding).toBe(false);
    expect(r.engine.queueDepth()).toBeLessThan(6);
  });

  it('a stopped worker left alone for an hour: queue and duplicate tracking stay bounded (backpressure)', () => {
    const r = rig();
    r.run(10);
    r.engine.stopWorker();
    let peak = 0, tracked = 0;
    for (let s = 0; s < 3600; s++) {
      r.run(1);
      peak = Math.max(peak, r.engine.queueDepth());
      tracked = Math.max(tracked, r.engine.trackedIds());
    }
    expect(peak).toBeLessThan(115);
    expect(tracked).toBeLessThan(150);
    expect(r.engine.events.length).toBeLessThan(140);
    expect(accounted(r.engine)).toBe(true);
    // Only one backpressure notice while the queue never drains: the live region is not spammed.
    expect(r.notices.filter((n) => n.n === 'backpressure').length).toBe(1);
    r.engine.restartWorker();
    r.run(120);
    expect(r.engine.queueDepth()).toBeLessThan(6);
  });

  it('stopWorker() called repeatedly without a restart (API only; the UI toggles) postpones failover but stays bounded', () => {
    const r = rig();
    r.run(5);
    for (let s = 0; s < 120; s++) { if (s % 2 === 0) r.engine.stopWorker(); r.run(1); }
    expect(r.engine.owner[1]).toBe(1);
    expect(r.engine.queueDepth()).toBeLessThan(115);
    expect(accounted(r.engine)).toBe(true);
  });
});

describe('a long accelerated run', () => {
  it('6 simulated hours of random operation: invariants after every step, bounded memory', () => {
    const r = rig(2024);
    const op = rand(99);
    let maxEvents = 0, maxTracked = 0, maxDepth = 0, broken = 0;
    const hours = 6;
    for (let s = 0; s < hours * 3600; s++) {
      const x = op();
      if (x < 0.02) r.engine.burst();
      else if (x < 0.035) r.engine.poison();
      else if (x < 0.05) { if (r.engine.alive[1]) r.engine.stopWorker(); else r.engine.restartWorker(); }
      for (let i = 0; i < 60; i++) {
        r.engine.step(DT);
        if (r.engine.lost() !== 0 || r.engine.counters.dup !== 0) broken++;
      }
      if (!accounted(r.engine)) broken++;
      maxEvents = Math.max(maxEvents, r.engine.events.length);
      maxTracked = Math.max(maxTracked, r.engine.trackedIds());
      maxDepth = Math.max(maxDepth, r.engine.queueDepth());
    }
    expect(broken).toBe(0);
    expect(r.engine.counters.ingested).toBeGreaterThan(40_000);
    expect(maxEvents).toBeLessThan(160);
    expect(maxDepth).toBeLessThan(130);
    expect(maxTracked).toBeLessThan(250);
    expect(r.engine.telemetry.rate.length).toBe(60);
    expect(r.notices.length).toBeGreaterThan(100);
  }, 120_000);
});
