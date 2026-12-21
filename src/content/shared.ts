/**
 * Language-neutral facts. Sources: CV-Final-V2 (EN/TR), public GitHub repos and
 * live demos (verified 2026-12-21), public Karmasis product pages for product names.
 * The phone number on the CV is intentionally not published.
 */
import type { ArchNodeId, ProjectId, RoleId } from './types';

export const person = {
  name: 'Özgenur Özcan',
  location: 'Ankara, Türkiye',
  email: 'ozgezzcn@gmail.com',
  links: {
    github: 'https://github.com/ozgezzcn',
    linkedin: 'https://www.linkedin.com/in/ozgezzcn/',
  },
  resume: { en: '/resume/Ozgenur-Ozcan-Resume-EN.pdf', tr: '/resume/Ozgenur-Ozcan-CV-TR.pdf' },
} as const;

export interface RoleMeta {
  id: RoleId;
  company: string;
  start: string; // ISO month
  end: string;
  period: { en: string; tr: string };
  place: string;
}

export const roles: RoleMeta[] = [
  { id: 'karmasis', company: 'Karmasis Bilişim Çözümleri', start: '2023-12', end: '2026-12', period: { en: 'Dec 2023 – Dec 2026', tr: 'Ara 2023 – Ara 2026' }, place: 'Ankara' },
  { id: 'aras', company: 'Aras Elektrik Dağıtım A.Ş.', start: '2022-06', end: '2023-12', period: { en: 'Jun 2022 – Dec 2023', tr: 'Haz 2022 – Ara 2023' }, place: 'Erzurum' },
  { id: 'aras-intern', company: 'Aras Elektrik Dağıtım A.Ş.', start: '2022-02', end: '2022-06', period: { en: 'Feb 2022 – Jun 2022', tr: 'Şub 2022 – Haz 2022' }, place: 'Erzurum' },
];

export const education = { school: 'Atatürk University', schoolTr: 'Atatürk Üniversitesi', period: '2018 – 2022' };
export const certification = { issuer: 'Advanced Installer, Application Packaging Academy', date: { en: 'Oct 2024', tr: 'Eki 2024' } };

/**
 * Architecture graph used by the WebGL scene and the accessible list.
 * Positions are in scene units; the request path runs on the upper plane, the event path below.
 */
export interface ArchNode { id: ArchNodeId; short: string; tech: string; pos: [number, number, number]; lane: 'request' | 'event' }
export const archNodes: ArchNode[] = [
  { id: 'sdk', short: 'SDK', tech: 'SDK · NuGet · Refit', pos: [-1.55, 0.55, 0.25], lane: 'request' },
  { id: 'api', short: 'API', tech: 'ASP.NET Core · REST · versioning', pos: [-0.5, 0.62, -0.15], lane: 'request' },
  { id: 'modular', short: '.NET 10', tech: '.NET 10 modular monolith · Blazor', pos: [0.55, 0.55, 0.2], lane: 'request' },
  { id: 'sql', short: 'SQL', tech: 'SQL Server · EF Core · Dapper', pos: [1.55, 0.6, -0.2], lane: 'request' },
  { id: 'pipeline', short: 'Workers', tech: '.NET 8 workers · Protobuf', pos: [-1.5, -0.6, -0.2], lane: 'event' },
  { id: 'broker', short: 'Kafka·NATS', tech: 'Kafka · NATS JetStream', pos: [-0.5, -0.55, 0.25], lane: 'event' },
  { id: 'search', short: 'Elastic', tech: 'Elasticsearch · NEST', pos: [0.55, -0.62, -0.15], lane: 'event' },
  { id: 'realtime', short: 'SignalR', tech: 'SignalR', pos: [1.55, -0.55, 0.2], lane: 'event' },
];
/** Directed relationships between nodes (indices into archNodes by id). */
export const archEdges: [ArchNodeId, ArchNodeId][] = [
  ['sdk', 'api'], ['api', 'modular'], ['modular', 'sql'],
  ['pipeline', 'broker'], ['broker', 'search'], ['search', 'realtime'],
  ['search', 'api'], ['realtime', 'modular'], ['modular', 'broker'],
];

export type ProjectKind = 'product' | 'poc' | 'personal';
export interface ProjectMeta {
  id: ProjectId;
  slug: string;
  name: string;
  kind: ProjectKind;
  stack: string[];
  demo?: string;
  repo?: string;
  /** 'screens' = real screenshots of the live app; 'diagram' = original schematic (no public build). */
  visual: 'screens' | 'diagram';
  featured: boolean;
}

export const projects: ProjectMeta[] = [
  { id: 'kesfiyat', slug: 'kesfiyat', name: 'Keşfiyat', kind: 'product', stack: ['React Native', 'Expo', 'TypeScript', 'SQLite'], demo: 'https://kesfiyat.kesfiyat.workers.dev', repo: 'https://github.com/ozgezzcn/kesfiyat', visual: 'screens', featured: true },
  { id: 'nats', slug: 'event-driven-alert-processing', name: 'Event-Driven Alert Processing', kind: 'poc', stack: ['.NET 10', 'NATS JetStream', 'Docker Compose', 'xUnit'], visual: 'diagram', featured: true },
  { id: 'walio', slug: 'walio', name: 'Walio', kind: 'product', stack: ['React Native', 'Expo', 'TypeScript', 'SQLite'], demo: 'https://walio.kesfiyat.workers.dev', repo: 'https://github.com/ozgezzcn/walio', visual: 'screens', featured: true },
  { id: 'kelmino', slug: 'kelmino', name: 'Kelmino', kind: 'product', stack: ['React Native', 'Expo', 'TypeScript'], demo: 'https://kelmino.kesfiyat.workers.dev', repo: 'https://github.com/ozgezzcn/kelmino', visual: 'screens', featured: true },
  { id: 'hybrid', slug: 'hybrid-cloud-ui-architecture', name: 'Hybrid Cloud UI Architecture', kind: 'poc', stack: ['Blazor WebAssembly', 'ASP.NET Core', 'Azure'], visual: 'diagram', featured: false },
  { id: 'kibana', slug: 'mini-kibana', name: 'Mini Kibana', kind: 'personal', stack: ['Blazor', 'Elasticsearch'], visual: 'diagram', featured: false },
  { id: 'siem', slug: 'siem-frontend', name: 'SIEM Frontend', kind: 'personal', stack: ['React', 'JavaScript', 'HTML/CSS'], visual: 'diagram', featured: false },
];

export const projectBySlug = (slug: string) => projects.find((p) => p.slug === slug);
