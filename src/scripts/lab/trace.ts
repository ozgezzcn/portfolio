/**
 * Follows one event that has to be retried (a malformed event, or one whose worker stopped before
 * acknowledging it) until it is indexed or dead-lettered, so the retry is traceable on screen.
 */
import type { Engine, Phase } from './engine';

export interface Trace {
  id: number;
  poison: boolean;
  attempts: number;
  phase: Phase;
  result: '' | 'indexed' | 'dlq';
  /** Clock time at which a resolved trace is dropped. */
  until: number;
  /** Recent canvas positions (CSS px), cleared on resize. */
  trail: [number, number][];
}

export function createTracer() {
  let t: Trace | null = null;
  return {
    get current() { return t; },
    clearTrail() { t?.trail.splice(0); },
    update(engine: Engine, clock: number) {
      if (t && !t.result) {
        const e = engine.events.find((x) => x.id === t!.id);
        if (!e || e.phase === 'out') { t.result = 'indexed'; t.until = clock + 3; }
        else if (e.phase === 'toDlq' || e.phase === 'dlq') { t.result = 'dlq'; t.attempts = e.attempts; t.until = clock + 4; }
        else { t.attempts = e.attempts; t.phase = e.phase; }
      }
      if (t && t.result && clock > t.until) t = null;
      // A malformed event is the more instructive retry: switch to it from a plain redelivery.
      if (t && !t.poison) {
        const p = engine.events.find((x) => x.poison && x.phase !== 'dlq' && x.phase !== 'toDlq');
        if (p) t = null;
      }
      if (!t) {
        const e = engine.events.find((x) => x.poison && x.phase !== 'dlq' && x.phase !== 'toDlq')
          ?? engine.events.find((x) => x.phase === 'stalled' || x.phase === 'retry');
        if (e) t = { id: e.id, poison: e.poison, attempts: e.attempts, phase: e.phase, result: '', until: 0, trail: [] };
      }
      return t;
    },
  };
}

export type Tracer = ReturnType<typeof createTracer>;
