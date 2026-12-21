/**
 * The serialisable subset of the `lab` dictionary that the client view needs. Lab.astro builds it
 * from the locale dictionary and embeds it as JSON; the view only reads it.
 */
import type { Dictionary } from '../../content/types';
import type { Notice } from './engine';

type Lab = Dictionary['lab'];

export interface LabStrings {
  lang: string;
  stages: Lab['stages'];
  controls: Lab['controls'];
  hints: Lab['hints'];
  status: Lab['status'];
  stats: Lab['stats'];
  accounting: string;
  telemetry: Lab['telemetry'];
  canvas: Lab['canvas'];
  notices: Record<Notice, string>;
  rules: Lab['rules'];
  severity: Lab['severity'];
}

export function labStrings(l: Lab, lang: string): LabStrings {
  const n = l.notices;
  const notices: Record<Notice, string> = { stopped: n.stopped, restarted: n.restarted, failover: n.failover, burst: n.burst, poison: n.poison, dlq: n.dlq, backpressure: n.backpressure };
  return {
    lang,
    stages: l.stages,
    controls: l.controls,
    hints: l.hints,
    status: l.status,
    stats: l.stats,
    accounting: l.accounting,
    telemetry: l.telemetry,
    canvas: l.canvas,
    notices,
    rules: l.rules,
    severity: l.severity,
  };
}

/** Fills `{key}` placeholders. */
export const fill = (tpl: string, vars: Record<string, string | number>) =>
  tpl.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
