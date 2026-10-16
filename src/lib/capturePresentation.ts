import type { TimingPath } from '../types';
import type { importedSpatialEvidence } from './importedSpatialEvidence';

type View = NonNullable<ReturnType<typeof importedSpatialEvidence>>;
export interface PlacementSequence {
  segments: Array<Array<{ id: string; point: [number, number] }>>;
  missing: string[];
  state: 'AVAILABLE' | 'PARTIAL' | 'UNAVAILABLE';
}

/** Reported pin order, including reported clock pins. This is neither routed
 * connectivity nor a classified data/clock arc sequence. Never bridge a gap. */
export function placementSequence(view: View, path?: TimingPath): PlacementSequence {
  const resolutions = new Map(view.resolutions.map(r => [r.staName, r]));
  const coordinates = new Map(view.coordinates.filter(c => c.type === 'PLACEMENT').map(c => [c.id, c]));
  const segments: PlacementSequence['segments'] = [];
  const missing = new Set<string>();
  let segment: PlacementSequence['segments'][number] = [], previous = '';
  for (const element of path?.pathElements || []) {
    const slash = element.pin.lastIndexOf('/');
    if (slash <= 0 || slash === element.pin.length - 1) { segment = []; previous = ''; continue; }
    const name = element.pin.slice(0, slash).trim();
    if (name === previous) continue;
    previous = name;
    const resolution = resolutions.get(name);
    const c = resolution?.physicalName ? coordinates.get(resolution.physicalName) : undefined;
    if (!resolution || !['EXACT','NORMALIZED'].includes(resolution.state) || !c?.point || !c.point.every(Number.isFinite)) {
      missing.add(name); segment = []; continue;
    }
    if (!segment.length) { segment = []; segments.push(segment); }
    segment.push({ id: c.id, point: [...c.point] });
  }
  return { segments, missing: [...missing], state: !segments.length ? 'UNAVAILABLE' : missing.size ? 'PARTIAL' : 'AVAILABLE' };
}

export function comparisonPaths(view: View): TimingPath[] {
  if (!view.complete) return [];
  const ids = [view.findings[0]?.timingPathId, view.comparisonPathId];
  return ids.flatMap(id => {
    const matches = view.paths.filter(p => id && p.id === id && view.nativeIndices.has(id));
    return matches.length === 1 ? matches : [];
  });
}

// Existing supported rows contain generic pin increments and net labels, not
// classified active cell/net arcs or a verified data-only denominator.
export const DELAY_BREAKDOWN = {
  delay_breakdown_status: 'UNAVAILABLE',
  reason: 'Classified cell arcs, driver/load net contributions and a data-only denominator are not established by the supported source rows.',
} as const;
