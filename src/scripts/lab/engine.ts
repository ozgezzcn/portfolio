/**
 * Engineering Lab — synthetic event-pipeline simulation (no DOM, deterministic, unit-tested).
 *
 * Model: events are partitioned across three workers. A worker that stops leaves its in-flight
 * event unacknowledged; after the ack wait it is redelivered, and the stopped worker's partition
 * fails over to a healthy one. Malformed events are rejected and, after MAX_DELIVER attempts,
 * moved to the dead-letter queue. Correlation rules turn a share of processed events into alerts.
 * Every counter is computed from simulation state; nothing here is a production metric.
 */
import { rand } from './rand';

export type Phase = 'travel' | 'queued' | 'toWorker' | 'processing' | 'stalled' | 'retry' | 'toDlq' | 'dlq' | 'out';
export type RuleId = 'brute' | 'escalation' | 'exfil';
export type Severity = 'medium' | 'high' | 'critical';

export interface Ev {
  id: number;
  part: number;
  poison: boolean;
  alert: boolean;
  phase: Phase;
  ax: number; ay: number; bx: number; by: number; // segment in (u, v) layout space
  t: number; dur: number;
  next: number; // stage reached when the travel segment ends
  attempts: number;
  worker: number;
  timer: number;
  fade: number;
}

export interface Alert { id: number; rule: RuleId; severity: Severity; at: number; source: string }

export type Notice = 'stopped' | 'restarted' | 'failover' | 'burst' | 'poison' | 'dlq' | 'backpressure';

export const STAGE_COUNT = 6;
export const WORKERS = 3;
export const LANES = [-0.62, 0, 0.62];
export const MAX_DELIVER = 3;
const ACK_WAIT = 1.6;
const FAILOVER = 2.2;
const PROCESS = 0.3;
const BASE_RATE = 2.4;
const BURST_RATE = 16;
const ALERT_SHARE = 0.08;
/**
 * Backpressure. With worker 2 down, worker 3 serves two partitions (1.6 events/s against about
 * 1.33/s of capacity), so a page left open in that state would queue without limit. Intake is held
 * once the queue reaches HOLD_AT and resumes below RESUME_AT. Events that are never ingested are
 * not counted, so the accounting identity is unaffected; normal use never gets near the limit.
 */
const HOLD_AT = 100;
const RESUME_AT = 75;

export const U = (i: number) => (i + 0.5) / STAGE_COUNT;

const RULES: { rule: RuleId; severity: Severity }[] = [
  { rule: 'brute', severity: 'high' },
  { rule: 'exfil', severity: 'medium' },
  { rule: 'escalation', severity: 'critical' },
];

export interface EngineHooks {
  notice?: (n: Notice) => void;
  alert?: (a: Alert) => void;
}

/** Phases after which an event can never reach the index (stage 5) again. */
const TERMINAL: ReadonlySet<Phase> = new Set<Phase>(['out', 'toDlq', 'dlq']);

/**
 * The lowest id that can still be delivered: the oldest non-terminal event, or `nextId` when none is
 * in flight. Ids are assigned once, in increasing order, and an event object is the only carrier of
 * its id, so every future delivery is of an event that is non-terminal now or spawned later; both
 * have an id at or above this floor. Ids below it can be dropped from duplicate detection without
 * changing any future `has()` answer.
 */
export function deliverableFloor(events: readonly Ev[], nextId: number) {
  let oldest = nextId;
  for (const e of events) if (!TERMINAL.has(e.phase) && e.id < oldest) oldest = e.id;
  return oldest;
}

export interface EngineOptions {
  /**
   * Test seam: the floor below which delivered ids are forgotten. Defaults to `deliverableFloor`.
   * Tests pass `() => 0` for an unpruned reference engine, or a deliberately wrong floor to prove
   * the equivalence check catches a dedup bug. The production view never sets it.
   */
  pruneFloor?: (events: readonly Ev[], nextId: number) => number;
}

export function createEngine(hooks: EngineHooks = {}, seed = 42, options: EngineOptions = {}) {
  const pruneFloor = options.pruneFloor ?? deliverableFloor;
  const r = rand(seed);
  let events: Ev[] = [];
  let nextId = 1;
  let spawnAcc = 0;
  let burstLeft = 0;
  let poisonPending = 0;
  let clock = 0;
  let alertSeq = 0;
  const alive = [true, true, true];
  const busy: (number | null)[] = [null, null, null];
  const owner = [0, 1, 2]; // partition → worker
  let failoverTimer = -1;
  let holding = false, holdAnnounced = false;
  const delivered = new Set<number>();
  const c = { ingested: 0, delivered: 0, alerts: 0, redelivered: 0, dlq: 0, dup: 0 };
  // Telemetry: per-second samples of ingest rate and queue depth (last 60 s).
  const rate: number[] = [];
  const depth: number[] = [];
  let secAcc = 0, secIngest = 0;

  const mk = (e: Partial<Ev>): Ev => ({
    id: 0, part: 0, poison: false, alert: false, phase: 'travel',
    ax: 0, ay: 0, bx: 0, by: 0, t: 0, dur: 1, next: 0, attempts: 0, worker: -1, timer: 0, fade: 1, ...e,
  });

  function posOf(e: Ev): [number, number] {
    const k = Math.min(1, e.t / e.dur);
    const s = k * k * (3 - 2 * k);
    return [e.ax + (e.bx - e.ax) * s, e.ay + (e.by - e.ay) * s];
  }
  const move = (e: Ev, bx: number, by: number, dur: number, phase: Phase, next = e.next) => {
    const [x, y] = posOf(e);
    Object.assign(e, { ax: x, ay: y, bx, by, t: 0, dur, phase, next });
  };
  const queueSlot = (n: number): [number, number] => {
    const col = Math.floor(n / 7), row = n % 7;
    return [U(1) - 0.028 + (col % 4) * 0.019, -0.48 + row * 0.16];
  };

  function spawn(poison = false) {
    const id = nextId++;
    events.push(mk({ id, part: id % WORKERS, poison, ax: U(0) - 0.07, ay: (r() - 0.5) * 0.5, bx: U(1), by: 0, dur: 0.95, next: 1 }));
    c.ingested++;
    secIngest++;
  }

  const queued = () => events.filter((e) => e.phase === 'queued');

  function toDlq(e: Ev) {
    c.dlq++;
    const n = c.dlq - 1;
    move(e, (U(1) + U(2)) / 2 - 0.035 + (n % 6) * 0.014, 1.02 + Math.floor((n % 12) / 6) * 0.1, 0.8, 'toDlq');
    hooks.notice?.('dlq');
  }
  function retry(e: Ev) {
    c.redelivered++;
    move(e, U(1) + 0.03, 0.62, 0.7, 'retry', 1);
  }

  function arrive(e: Ev) {
    const s = e.next;
    if (s === 1) { e.phase = 'queued'; return; }
    if (s === 3 && r() < ALERT_SHARE) {
      e.alert = true;
      c.alerts++;
      const def = RULES[alertSeq % RULES.length]!;
      alertSeq++;
      hooks.alert?.({ id: alertSeq, rule: def.rule, severity: def.severity, at: clock, source: `host-${String(10 + (e.id % 37)).padStart(2, '0')}` });
    }
    if (s >= 5) {
      if (delivered.has(e.id)) c.dup++;
      delivered.add(e.id);
      c.delivered++;
      move(e, U(5) + 0.06, e.by, 0.5, 'out');
      return;
    }
    move(e, U(s + 1), (r() - 0.5) * 0.3, 0.75, 'travel', s + 1);
  }

  function step(dt: number) {
    clock += dt;
    const rateNow = BASE_RATE + (burstLeft > 0 ? BURST_RATE : 0);
    if (burstLeft > 0) burstLeft -= dt;
    const depthNow = queued().length;
    if (!holding && depthNow >= HOLD_AT) {
      holding = true;
      if (!holdAnnounced) { holdAnnounced = true; hooks.notice?.('backpressure'); }
    } else if (holding && depthNow < RESUME_AT) holding = false;
    if (depthNow < 10) holdAnnounced = false; // announce again only after the queue has drained
    spawnAcc = holding ? 0 : spawnAcc + dt * rateNow;
    while (spawnAcc >= 1) {
      spawnAcc -= 1;
      const poison = poisonPending > 0;
      if (poison) poisonPending--;
      spawn(poison);
    }

    if (failoverTimer > 0) {
      failoverTimer -= dt;
      if (failoverTimer <= 0) {
        for (let p = 0; p < WORKERS; p++) {
          let w = owner[p]!;
          while (!alive[w]) w = (w + 1) % WORKERS;
          owner[p] = w;
        }
        hooks.notice?.('failover');
      }
    }

    // Dispatch from the queue, FIFO per partition.
    const q = queued();
    for (let w = 0; w < WORKERS; w++) {
      if (!alive[w] || busy[w] !== null) continue;
      const e = q.find((ev) => owner[ev.part] === w && ev.phase === 'queued');
      if (!e) continue;
      busy[w] = e.id;
      e.worker = w;
      move(e, U(2), LANES[w]!, 0.45, 'toWorker');
    }

    for (const e of events) {
      e.t += dt;
      switch (e.phase) {
        case 'travel':
          if (e.t >= e.dur) arrive(e);
          break;
        case 'queued': {
          const [x, y] = queueSlot(Math.max(0, q.indexOf(e)));
          e.ax += (x - e.ax) * Math.min(1, dt * 8);
          e.ay += (y - e.ay) * Math.min(1, dt * 8);
          e.bx = e.ax; e.by = e.ay; e.t = e.dur;
          break;
        }
        case 'toWorker':
          if (!alive[e.worker]) { e.phase = 'stalled'; e.timer = ACK_WAIT; break; }
          if (e.t >= e.dur) { e.phase = 'processing'; e.timer = PROCESS; }
          break;
        case 'processing':
          if (!alive[e.worker]) { e.phase = 'stalled'; e.timer = ACK_WAIT; break; }
          e.timer -= dt;
          if (e.timer <= 0) {
            busy[e.worker] = null;
            if (e.poison) {
              e.attempts++;
              if (e.attempts >= MAX_DELIVER) toDlq(e); else retry(e);
            } else move(e, U(3), (r() - 0.5) * 0.3, 0.75, 'travel', 3);
          }
          break;
        case 'stalled':
          e.timer -= dt;
          if (e.timer <= 0) {
            if (busy[e.worker] === e.id) busy[e.worker] = null;
            e.attempts++;
            if (e.poison && e.attempts >= MAX_DELIVER) toDlq(e);
            else retry(e);
          }
          break;
        case 'retry':
          if (e.t >= e.dur) e.phase = 'queued';
          break;
        case 'toDlq':
          if (e.t >= e.dur) e.phase = 'dlq';
          break;
        case 'out':
          e.fade -= dt * 2.5;
          break;
        default:
          break;
      }
    }
    // Keep the DLQ display bounded; every dead-lettered event stays counted in c.dlq.
    const dl = events.filter((e) => e.phase === 'dlq');
    if (dl.length > 12) events = events.filter((e) => e !== dl[0]);
    events = events.filter((e) => !(e.phase === 'out' && e.fade <= 0));

    secAcc += dt;
    if (secAcc >= 1) {
      secAcc -= 1;
      rate.push(secIngest);
      depth.push(queued().length);
      secIngest = 0;
      if (rate.length > 60) { rate.shift(); depth.shift(); }
      pruneDelivered();
    }
  }

  /**
   * Keeps duplicate detection bounded on a page left open for hours: an id below the oldest event
   * that can still be delivered can never be delivered again, so it no longer needs tracking
   * (see `deliverableFloor`; equivalence with an unpruned engine is checked in engine.test.ts).
   */
  function pruneDelivered() {
    const floor = pruneFloor(events, nextId);
    for (const id of delivered) if (id < floor) delivered.delete(id);
  }

  return {
    step,
    posOf,
    get events() { return events; },
    counters: c,
    alive,
    owner,
    telemetry: { rate, depth },
    queueDepth: () => queued().length,
    /** True while intake is held because the queue is full. */
    get holding() { return holding; },
    /** Size of the duplicate-detection set (bounded by pruning; exposed for tests). */
    trackedIds: () => delivered.size,
    inFlight: () => events.filter((e) => e.phase !== 'out' && e.phase !== 'dlq' && e.phase !== 'toDlq').length,
    /** Events neither delivered, dead-lettered nor still in flight. Must always be 0. */
    lost: () => Math.max(0, c.ingested - c.delivered - c.dlq - events.filter((e) => e.phase !== 'out' && e.phase !== 'dlq' && e.phase !== 'toDlq').length),
    stopWorker() { alive[1] = false; failoverTimer = FAILOVER; hooks.notice?.('stopped'); },
    restartWorker() { alive[1] = true; failoverTimer = -1; owner[1] = 1; hooks.notice?.('restarted'); },
    burst() { burstLeft = 1.2; hooks.notice?.('burst'); },
    poison() { poisonPending++; hooks.notice?.('poison'); },
  };
}

export type Engine = ReturnType<typeof createEngine>;
