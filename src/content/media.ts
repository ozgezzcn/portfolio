/**
 * Project screenshots captured from the public live demos (see assets/projects/manifest.json).
 * Images are discovered at build time; a project without files simply has no gallery.
 */
import type { ImageMetadata } from 'astro';
import type { ProjectId } from './types';
import manifest from '../assets/projects/manifest.json';

interface ManifestEntry { project: string; file: string; source: string; caption: string; width: number; height: number }

const files = import.meta.glob<{ default: ImageMetadata }>('../assets/projects/*/*.png', { eager: true });

export interface Shot { src: ImageMetadata; caption: string; file: string }

export function shotsFor(id: ProjectId): Shot[] {
  return Object.entries(files)
    .filter(([path]) => path.includes(`/projects/${id}/`))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([path, mod]) => {
      const file = path.split('/projects/')[1]!;
      const entry = (manifest as ManifestEntry[]).find((m) => m.file === file);
      return { src: mod.default, caption: entry?.caption ?? '', file };
    });
}
