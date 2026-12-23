/**
 * Content model. Language-neutral facts (links, dates, stacks, ids) live in `shared.ts`;
 * every human-readable string lives in a per-locale `Dictionary`. Both locales must satisfy
 * the same interface, so a missing translation is a type error, not a runtime surprise.
 */

export const LOCALES = ['en', 'tr'] as const;
export type Locale = (typeof LOCALES)[number];

export type ChapterId = 'signal' | 'architecture' | 'experience' | 'lab' | 'work' | 'approach' | 'contact';
export type ProjectId = 'telemgrid' | 'kesfiyat' | 'walio' | 'kelmino' | 'nats' | 'hybrid' | 'kibana' | 'siem';
export type ArchNodeId = 'api' | 'sdk' | 'modular' | 'pipeline' | 'broker' | 'search' | 'sql' | 'realtime';
export type RoleId = 'karmasis' | 'aras' | 'aras-intern';

export interface Chapter {
  id: ChapterId;
  n: string;
  label: string;
  /** One line shown in the mobile menu so chapters are understandable without numbers. */
  hint: string;
}

/** Engineering Lab control labels (and their one-line descriptions). */
export interface LabActions {
  play: string;
  pause: string;
  burst: string;
  stopWorker: string;
  restartWorker: string;
  poison: string;
}

export interface ArchNodeCopy {
  title: string;
  role: string;
  /** The problem this piece addressed in my work (no invented context). */
  problem: string;
  /** What I built or changed there. */
  built: string;
}

export interface RoleCopy {
  title: string;
  summary: string;
  /** One sentence naming the products (used by the resume). */
  products?: string;
  /** The same products at public-product level, shown as a pair in the timeline. */
  productList?: { name: string; what: string }[];
  /** Responsibilities grouped by theme; `tech` lists the technologies used in that theme. */
  groups: { title: string; tech: string[]; items: string[] }[];
}

export interface ProjectCopy {
  tagline: string;
  purpose: string;
  /** Home page card: one-sentence problem and key technical approach. The detail stays on the case study. */
  brief: { problem: string; approach: string };
  problem: string;
  approach: string;
  /** Verifiable outcomes only (from the CV, the repo README or the live demo). */
  results: string[];
  status: string;
  /** Short screen names shown above each device, in screenshot order. */
  screens?: string[];
  /** Alt text / caption per gallery image, keyed by image file stem. */
  captions?: Record<string, string>;
  /** Extended case study (featured platform only): modules, flow, decisions, evidence, limits. */
  detail?: ProjectDetail;
}

/** Sections of an extended case study. Every claim maps to the project's release notes and test reports. */
export interface ProjectDetail {
  vision: string;
  modules: { name: string; what: string }[];
  flow: { step: string; detail: string }[];
  architectureAlt: string;
  engineering: { title: string; body: string }[];
  verification: { k: string; v: string }[];
  verificationNote: string;
  limits: string[];
  videoNote: string;
  privateNote: string;
}

export interface Principle {
  /** The delivery step this practice belongs to (requirements → release). */
  stage: string;
  title: string;
  practice: string;
}

export interface Dictionary {
  meta: { title: string; description: string; caseTitle: (name: string) => string };
  a11y: {
    skip: string;
    primaryNav: string;
    chapterNav: string;
    openMenu: string;
    closeMenu: string;
    language: string;
    newTab: string;
    current: string;
  };
  nav: { menu: string; resume: string; switchTo: string; chapters: Chapter[] };
  hero: {
    /** Mono kicker above the name: experience and place. */
    kicker: string;
    /** Job title, shown with the name. */
    title: string;
    /** Platform, scope and domain of the role, separated by " · ". */
    role: string;
    domainLabel: string;
    /** Product domain, short (first screen on every viewport). */
    domain: string;
    /** Engineering focus, longer (shown where there is room). */
    focus: string;
    lede: string;
    ctaWork: string;
    ctaResume: string;
    ctaContact: string;
  };
  architecture: {
    title: string;
    lede: string;
    /** One quiet line: a representative model, not a confidential product architecture. */
    note: string;
    hint: string;
    requestPath: string;
    eventPath: string;
    requestDesc: string;
    eventDesc: string;
    /** Accessible name of the component list. */
    components: string;
    detail: { problem: string; built: string; from: string; to: string; none: string };
    nodes: Record<ArchNodeId, ArchNodeCopy>;
  };
  experience: {
    title: string;
    lede: string;
    roles: Record<RoleId, RoleCopy>;
    labels: { products: string; tech: string; current: string; duration: (months: number) => string };
  };
  lab: {
    title: string;
    lede: string;
    /** Lighter lede for narrow screens. */
    ledeShort: string;
    simBadge: string;
    simNote: string;
    /** Shown only under prefers-reduced-motion: how the controls behave without animation. */
    reducedNote: string;
    measuredBadge: string;
    measuredTitle: string;
    measuredNote: string;
    /** Separates the measured results from the simulation and from production metrics. */
    measuredContext: string;
    measured: { k: string; v: string }[];
    caseLink: string;
    stagesLabel: string;
    stages: { label: string; detail: string }[];
    controlsLabel: string;
    controls: LabActions;
    /** One-line description of what each control will do. */
    hints: LabActions;
    /** Status pills. `{id}`, `{a}` and `{n}` are filled in by the view. */
    status: {
      label: string;
      normal: string;
      down: string;
      failover: string;
      recovered: string;
      retryIdle: string;
      retrying: string;
      redelivering: string;
      dlq: string;
    };
    stats: { ingested: string; delivered: string; alerts: string; redelivered: string; dlq: string; invariant: string };
    statHelp: { invariant: string; dlq: string };
    /** Accounting identity; `{ingested}`, `{delivered}`, `{dlq}`, `{inflight}` are filled in by the view. */
    accounting: string;
    telemetry: { rate: string; depth: string; perSecond: string; window: string; now: string; ago: string; burst: string };
    /** Short labels drawn inside the canvas (mono). `{a}` is the attempt number. */
    canvas: {
      queue: string;
      retry: string;
      dlq: string;
      down: string;
      idle: string;
      malformed: string;
      attempt: string;
      waitingAck: string;
      indexedAfter: string;
      deadLettered: string;
      failover: string;
      back: string;
    };
    logTitle: string;
    logEmpty: string;
    alertsTitle: string;
    alertsEmpty: string;
    rules: Record<'brute' | 'escalation' | 'exfil', { name: string; explain: string }>;
    severity: Record<'medium' | 'high' | 'critical', string>;
    help: {
      summary: string;
      legend: { event: string; alert: string; retry: string; malformed: string; dlq: string; down: string };
      terms: { k: string; v: string }[];
    };
    notices: {
      stopped: string;
      restarted: string;
      failover: string;
      burst: string;
      poison: string;
      dlq: string;
      backpressure: string;
      alert: (rule: string) => string;
    };
    noscript: string;
  };
  work: {
    title: string;
    lede: string;
    labels: { purpose: string; problem: string; approach: string; stack: string; results: string; status: string };
    demo: string;
    source: string;
    caseStudy: string;
    noPublic: string;
    illustration: string;
    projects: Record<ProjectId, ProjectCopy>;
    kinds: Record<'product' | 'poc' | 'personal', string>;
    back: string;
    next: string;
    gallery: string;
    productsTitle: string;
    productsLede: string;
    studiesTitle: string;
    studiesLede: string;
    /** States what the public demo is, so platform support is never read as a store release. */
    webDemo: string;
    featuredTitle: string;
    featuredLede: string;
    /** Link to a public showcase repository (screens and docs, no source). */
    showcase: string;
    /** Link to the demo video on the case study. */
    video: string;
  };
  caseStudy: {
    overview: string;
    screensTitle: string;
    diagramTitle: string;
    labLink: string;
    visionTitle: string;
    modulesTitle: string;
    flowTitle: string;
    architectureTitle: string;
    engineeringTitle: string;
    verificationTitle: string;
    limitsTitle: string;
    videoTitle: string;
    galleryTitle: string;
    /** Alt text of a captioned screenshot: names the screen, the caption describes it. */
    screenAlt: (product: string, screen: string) => string;
  };
  approach: {
    title: string;
    lede: string;
    principles: Principle[];
    credentialsTitle: string;
    educationTitle: string;
    degree: string;
    certificationTitle: string;
    certification: string;
  };
  contact: {
    title: string;
    lede: string;
    email: string;
    linkedin: string;
    github: string;
    resume: string;
    resumeMeta: string;
    footer: string;
    builtWith: string;
    top: string;
  };
  resume: { title: string; download: string; summaryTitle: string; experienceTitle: string; skillsTitle: string; projectsTitle: string; educationTitle: string; certificationsTitle: string; summary: string; skills: { k: string; v: string }[] };
}
