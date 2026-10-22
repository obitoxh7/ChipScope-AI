import type {
  CongestionHotspot,
  InstancePlacement,
  SpatialEvidenceContext,
  SpatialEvidenceProvenance,
  SpatialEvidenceState,
  TimingPath,
  TimingSpatialCorrelationFinding,
} from '../types';
import { contextForAssertion, contextsComparable, type EvidenceContext } from './contextPolicy';
import { createPhysicalIdentityResolver } from './physicalIdentity';

const NUMBER = '[-+]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)';
const MAX_UNITS_PER_MICRON = 1_000_000_000;

export interface DefPlacementEvidence {
  state: SpatialEvidenceState;
  context: EvidenceContext;
  unitsPerMicron: number | null;
  placements: InstancePlacement[];
  unplacedInstanceNames?: string[];
  issues: string[];
}

export interface CongestionHotspotEvidence {
  state: SpatialEvidenceState;
  context: EvidenceContext;
  hotspots: CongestionHotspot[];
  issues: string[];
}

export interface TimingSpatialEvidence {
  path: TimingPath;
  context: SpatialEvidenceContext;
}

const source = (fileName: string, line: number, excerpt: string, method: SpatialEvidenceProvenance['method']): SpatialEvidenceProvenance => ({
  fileName,
  line,
  excerpt: excerpt.trim().slice(0, 1000),
  method,
});

const isFiniteNumber = (value: number): boolean => Number.isFinite(value);

/**
 * Reads placement origins from the supported single-line DEF COMPONENTS subset.
 *
 * A single positive, safe-integer UNITS DISTANCE MICRONS declaration supplies
 * DBU per micrometer. Each supported PLACED/FIXED/COVER record retains integer
 * DBU, divided micron coordinates and its one-based source line/excerpt.
 * UNPLACED names are retained separately without invented coordinates.
 * Missing units withhold placements; malformed/duplicate rows add issues and
 * can leave partial evidence. This is not a general DEF completeness checker.
 *
 * The supplied context is normalized here; cross-report compatibility is
 * checked by the correlation layer. Origins are not pins, LEF cell extents or
 * routed geometry and are never inferred from endpoints or drawing data.
 *
 * @param content - Original DEF text in the supported placement grammar.
 * @param fileName - Logical label attached to placement provenance.
 * @param context - Claimed capture context retained for later comparison.
 * @returns Explicit evidence state, source origins, unplaced names and issues.
 */
export function parseDefPlacementEvidence(content: string, fileName: string, context: SpatialEvidenceContext): DefPlacementEvidence {
  const evidenceContext = contextForAssertion(context);
  const empty: DefPlacementEvidence = { state: 'unsupported', context: evidenceContext, unitsPerMicron: null, placements: [], issues: [] };
  if (!content.trim()) return { ...empty, state: 'rejected', issues: ['DEF input is empty.'] };
  const lines = content.split(/\r?\n/);
  const unitLines: Array<{ line: number; value: string }> = [];
  for (const [index, line] of lines.entries()) {
    const match = line.match(/^\s*UNITS\s+DISTANCE\s+MICRONS\s+([^\s;]+)\s*;\s*$/i);
    if (match) unitLines.push({ line: index + 1, value: match[1] });
  }
  if (unitLines.length !== 1) {
    return { ...empty, state: unitLines.length ? 'rejected' : 'unsupported', issues: [unitLines.length ? 'DEF contains multiple UNITS DISTANCE MICRONS declarations.' : 'DEF is missing UNITS DISTANCE MICRONS.'] };
  }
  const unitsPerMicron = Number(unitLines[0].value);
  if (!Number.isSafeInteger(unitsPerMicron) || unitsPerMicron <= 0 || unitsPerMicron > MAX_UNITS_PER_MICRON) {
    return { ...empty, state: 'rejected', issues: [`Invalid DEF UNITS DISTANCE MICRONS value at line ${unitLines[0].line}.`] };
  }

  const placements: InstancePlacement[] = [];
  const unplacedInstanceNames: string[] = [];
  const issues: string[] = [];
  const seen = new Set<string>();
  let inComponents = false;
  let componentSections = 0;
  const placed = new RegExp(`^\\s*-\\s+(\\S+)\\s+\\S+.*?\\+\\s+(?:PLACED|FIXED|COVER)\\s+\\(\\s*(${NUMBER})\\s+(${NUMBER})\\s*\\)\\s+\\S+.*;\\s*$`, 'i');
  for (const [index, line] of lines.entries()) {
    if (/^\s*COMPONENTS\s+\d+\s*;\s*$/.test(line)) { inComponents = true; componentSections++; continue; }
    if (/^\s*END COMPONENTS\s*$/.test(line)) { inComponents = false; continue; }
    if (!inComponents || !/^\s*-\s+\S+/.test(line)) continue;
    if (/\+\s+UNPLACED\b/.test(line)) {
      const record = line.match(/^\s*-\s+(\S+)\s+\S+\s+.*\+\s+UNPLACED\s*;\s*$/);
      if (!record || seen.has(record[1])) issues.push(`Malformed or duplicate unplaced instance at line ${index + 1}.`);
      else { unplacedInstanceNames.push(record[1]); seen.add(record[1]); }
      continue;
    }
    const match = line.match(placed);
    if (!match) { issues.push(`Malformed placed COMPONENTS record at line ${index + 1}.`); continue; }
    const instanceName = match[1];
    const x = Number(match[2]);
    const y = Number(match[3]);
    if (!Number.isSafeInteger(x) || !Number.isSafeInteger(y) || seen.has(instanceName)) {
      issues.push(`Invalid or duplicate placed instance at line ${index + 1}.`); continue;
    }
    seen.add(instanceName);
    placements.push({
      instanceName,
      locationDbu: [x, y],
      locationMicrons: [x / unitsPerMicron, y / unitsPerMicron],
      unitsPerMicron,
      provenance: source(fileName, index + 1, line, 'def-components-v1'),
    });
  }
  if (inComponents || componentSections > 1) issues.push('Incomplete or duplicate DEF COMPONENTS section.');
  return { state: issues.length ? (placements.length ? 'partial' : 'rejected') : (placements.length ? 'observed' : 'unsupported'), context: evidenceContext, unitsPerMicron, placements, unplacedInstanceNames, issues };
}

/**
 * Accept only a labelled congestion hotspot with an explicit micron bbox.
 * Generic report/UI coordinates and aggregate overflow percentages are not
 * geometric evidence and intentionally do not enter this parser.
 */
export function parseCongestionHotspotEvidence(content: string, fileName: string, context: SpatialEvidenceContext, format?: 'openroad-congestion-tr-v1'): CongestionHotspotEvidence {
  const evidenceContext = contextForAssertion(context);
  const empty: CongestionHotspotEvidence = { state: 'unsupported', context: evidenceContext, hotspots: [], issues: [] };
  if (!content.trim()) return { ...empty, state: 'rejected', issues: ['Congestion input is empty.'] };
  if (format === 'openroad-congestion-tr-v1') return parseNativeCongestion(content, fileName, evidenceContext);
  const lines = content.split(/\r?\n/);
  const hotspots: CongestionHotspot[] = [];
  const issues: string[] = [];
  const seen = new Set<string>();
  const labelled = /^\s*CONGESTION\s+HOTSPOT\s+([A-Za-z0-9_.:/-]+)\s*:\s*BBOX\s*\(\s*([-+]?(?:\d+(?:\.\d*)?|\.\d+))\s*,\s*([-+]?(?:\d+(?:\.\d*)?|\.\d+))\s*\)\s*-\s*\(\s*([-+]?(?:\d+(?:\.\d*)?|\.\d+))\s*,\s*([-+]?(?:\d+(?:\.\d*)?|\.\d+))\s*\)\s*(?:um|microns)\s*$/i;
  for (const [index, line] of lines.entries()) {
    if (!/^\s*CONGESTION\s+HOTSPOT\b/i.test(line)) continue;
    const match = line.match(labelled);
    if (!match) { issues.push(`Malformed or unitless congestion hotspot at line ${index + 1}.`); continue; }
    const id = match[1];
    const bbox = match.slice(2).map(Number) as [number, number, number, number];
    if (bbox.some(value => !isFiniteNumber(value)) || bbox[0] > bbox[2] || bbox[1] > bbox[3] || seen.has(id)) {
      issues.push(`Invalid or duplicate congestion hotspot at line ${index + 1}.`); continue;
    }
    seen.add(id);
    hotspots.push({ id, bboxMicrons: bbox, provenance: source(fileName, index + 1, line, 'congestion-bbox-v1') });
  }
  return { state: issues.length ? (hotspots.length ? 'partial' : 'rejected') : (hotspots.length ? 'observed' : 'unsupported'), context: evidenceContext, hotspots, issues };
}

/** dbMarker::writeTR divides its bbox by getDbUnitsPerMicron. Units here are
 * part of this explicitly selected dialect, never inferred from coordinates.
 * Every nonblank line must belong to a complete FastRoute congestion marker.
 */
function parseNativeCongestion(content: string, fileName: string, context: EvidenceContext): CongestionHotspotEvidence {
  const lines = content.split(/\r?\n/).map((text, i) => ({ text: text.trim(), line: i + 1 })).filter(row => row.text);
  const hotspots: CongestionHotspot[] = [];
  const issues: string[] = [];
  const seen = new Set<string>();
  const bboxPattern = new RegExp(`^bbox = \\((${NUMBER}),\\s*(${NUMBER})\\) - \\((${NUMBER}),\\s*(${NUMBER})\\) on Layer ([A-Za-z0-9_.-]+)$`);
  for (let i = 0; i < lines.length; i += 4) {
    const block = lines.slice(i, i + 4);
    const kind = block[0].text.match(/^violation type: (Horizontal|Vertical) congestion$/);
    const srcs = block[1]?.text.match(/^srcs:(?:\s+net:\S+)*$/);
    const values = block[2]?.text.match(/^comment: capacity:(\d+) usage:(\d+) congestion:(\d+)$/);
    const box = block[3]?.text.match(bboxPattern);
    if (!kind || !srcs || !values || !box) { issues.push(`Malformed native congestion marker at line ${block[0].line}.`); continue; }
    const [capacity, usage, overflow] = values.slice(1).map(Number);
    const bbox = box.slice(1, 5).map(Number) as [number, number, number, number];
    const key = `${kind[1]}:${box[5]}:${bbox.join(',')}`;
    if (![capacity, usage, overflow].every(Number.isSafeInteger) || overflow <= 0 || usage - capacity !== overflow
      || bbox.some(n => !Number.isFinite(n)) || bbox[0] >= bbox[2] || bbox[1] >= bbox[3] || seen.has(key)) {
      issues.push(`Invalid or duplicate native congestion marker at line ${block[0].line}.`); continue;
    }
    seen.add(key);
    hotspots.push({ id: `openroad-tr-line-${block[0].line}`, bboxMicrons: bbox,
      provenance: source(fileName, block[0].line, block.map(row => row.text).join('\n'), 'openroad-congestion-tr-v1') });
  }
  return { state: issues.length ? (hotspots.length ? 'partial' : 'rejected') : (hotspots.length ? 'observed' : 'unsupported'), context, hotspots, issues };
}

/** Extract names only from observed timing path elements, never endpoints. */
export function timingPathInstanceNames(path: TimingPath): string[] {
  const names = new Set<string>();
  for (const element of path.pathElements || []) {
    const pin = element.pin.trim();
    const separator = pin.lastIndexOf('/');
    if (separator <= 0 || separator === pin.length - 1) continue;
    const instanceName = pin.slice(0, separator).trim();
    if (instanceName && !/\s/.test(instanceName)) names.add(instanceName);
  }
  return [...names].sort((a, b) => a.localeCompare(b));
}

const pointInBox = (point: readonly [number, number], bbox: readonly [number, number, number, number]): boolean =>
  point[0] >= bbox[0] && point[0] <= bbox[2] && point[1] >= bbox[1] && point[1] <= bbox[3];

function placementIndex(placement: DefPlacementEvidence) {
  return {
    byInstance: new Map(placement.placements.map(item => [item.instanceName, item])),
    resolve: createPhysicalIdentityResolver([...placement.placements.map(item => item.instanceName), ...(placement.unplacedInstanceNames ?? [])]),
  };
}

/** One synchronous projection, with a private index scoped to these inputs.
 * Every path still passes the complete context and evidence checks below.
 * No index or result survives the call or can be supplied by a caller. */
export function correlateTimingPlacementCongestionBatch(
  timings: readonly TimingSpatialEvidence[], placement: DefPlacementEvidence, congestion: CongestionHotspotEvidence,
): TimingSpatialCorrelationFinding[] {
  let index: ReturnType<typeof placementIndex> | undefined;
  const getIndex = () => index ??= placementIndex(placement);
  return timings.map(timing => correlateWithPlacementIndex(timing, placement, congestion, getIndex));
}

/**
 * Correlates reported timing instances with observed placement origins and
 * congestion boxes, all expressed in micrometers after source-unit conversion.
 *
 * Complete comparable contexts and observed nonempty geometry are required.
 * In-path pin names must all resolve unambiguously to supported placed objects;
 * missing identities or geometry yield insufficient evidence, while different
 * complete contexts yield BLOCKED_CONTEXT. Boundary points count as inside.
 *
 * This existing relationship uses origins, not optional LEF footprint overlap.
 * A supported finding is geometric co-location only, not a timing mechanism,
 * routing-utilization measurement or proof that an ECO will repair anything.
 *
 * @returns Deduplicated matching instances/hotspots and provenance-bearing
 * identity resolutions, or an explicit refusal with reasons.
 */
export function correlateTimingPlacementCongestion(
  timing: TimingSpatialEvidence,
  placement: DefPlacementEvidence,
  congestion: CongestionHotspotEvidence,
): TimingSpatialCorrelationFinding {
  return correlateWithPlacementIndex(timing, placement, congestion, () => placementIndex(placement));
}

function correlateWithPlacementIndex(
  timing: TimingSpatialEvidence, placement: DefPlacementEvidence, congestion: CongestionHotspotEvidence,
  getIndex: () => ReturnType<typeof placementIndex>,
): TimingSpatialCorrelationFinding {
  const timingContext = contextForAssertion(timing.context);
  const timingPathId = timing.path.id || null;
  const reasons: string[] = [];
  if (!timingContext.complete || !placement.context.complete || !congestion.context.complete) {
    return { state: 'INSUFFICIENT_EVIDENCE', relationship: null, timingPathId, matchingInstances: [], hotspotIds: [], reasons: ['Owner/project/workspace/design/run/stage/corner/mode/scenario context is incomplete; spatial comparison is refused.'] };
  }
  if (!contextsComparable(timingContext, placement.context) || !contextsComparable(timingContext, congestion.context)) {
    return { state: 'BLOCKED_CONTEXT', relationship: null, timingPathId, matchingInstances: [], hotspotIds: [], reasons: ['Timing, placement, and congestion evidence do not share one complete context identity.'] };
  }
  if (placement.state !== 'observed' || placement.placements.length === 0) reasons.push('Observed DEF placement evidence is unavailable.');
  if (congestion.state !== 'observed' || congestion.hotspots.length === 0) reasons.push('Observed congestion hotspot geometry is unavailable.');
  const instances = timingPathInstanceNames(timing.path);
  if (!instances.length) reasons.push('Timing path contains no supported in-path instance names.');
  if (reasons.length) return { state: 'INSUFFICIENT_EVIDENCE', relationship: null, timingPathId, matchingInstances: [], hotspotIds: [], reasons };

  const { byInstance: placementByInstance, resolve } = getIndex();
  const identityResolutions = instances.map(staName => {
    const resolution = resolve(staName);
    return { ...resolution,
      timingPins: (timing.path.pathElements ?? []).filter(element => element.pin.slice(0, element.pin.lastIndexOf('/')) === staName).map(element => element.pin),
      placementSource: resolution.physicalName ? placementByInstance.get(resolution.physicalName)?.provenance ?? null : null };
  });
  if (identityResolutions.some(item => item.state === 'AMBIGUOUS' || item.state === 'UNRESOLVED' || !item.placementSource)) {
    return { state: 'INSUFFICIENT_EVIDENCE', relationship: null, timingPathId, matchingInstances: [], hotspotIds: [], identityResolutions,
      reasons: ['Timing-path instance identity is unresolved or ambiguous; spatial support is refused.'] };
  }
  const matches: Array<{ instance: string; hotspot: string }> = [];
  for (const resolution of identityResolutions) {
    const instance = resolution.staName;
    const location = placementByInstance.get(resolution.physicalName!);
    if (!location) continue;
    for (const hotspot of congestion.hotspots) if (pointInBox(location.locationMicrons, hotspot.bboxMicrons)) matches.push({ instance, hotspot: hotspot.id });
  }
  const matchingInstances = [...new Set(matches.map(item => item.instance))].sort((a, b) => a.localeCompare(b));
  const hotspotIds = [...new Set(matches.map(item => item.hotspot))].sort((a, b) => a.localeCompare(b));
  if (!matches.length) return { state: 'INSUFFICIENT_EVIDENCE', relationship: null, timingPathId, matchingInstances, hotspotIds, identityResolutions, reasons: ['Observed timing-path placements do not fall inside an observed congestion hotspot bbox.'] };
  return { state: 'SUPPORTED', relationship: 'Timing path spatially overlaps a congestion hotspot.', timingPathId, matchingInstances, hotspotIds, identityResolutions, reasons: ['Association is deterministic geometric co-location only; no mechanism is established.'] };
}
