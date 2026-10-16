import { canonical, exactKeys, immutable, nativeHeader, validName, type Phase4Target } from './phase4Target';

export const ORIGINAL_PATH_POLICY = 'ORIGINAL_PATH_V1' as const;
export type IdentityLevel = 'ENDPOINT_TARGET_VERIFIED' | 'ORIGINAL_PATH_VERIFIED';
export type IdentityFailureState = 'UNRESOLVED' | 'AMBIGUOUS' | 'UNSUPPORTED' | 'TARGET_MISMATCH';
export class PathIdentityError extends Error {
  endpointTargetVerified?: boolean;
  nativeDiscriminators?: PathDiscriminators;
  constructor(readonly state: IdentityFailureState, message: string) { super(`${state}: ${message}`); }
}
export interface PathDiscriminators {
  launchClock: string;
  captureClock: string;
  launchEdge: 'rise' | 'fall';
  captureEdge: 'rise' | 'fall';
  /** Native pin order and signal polarity, not numerical slew/delay. */
  points: Array<{ pin: string; edge: 'rise' | 'fall' }>;
}
export interface OriginalPathIdentity {
  version: 1;
  requiredLevel: 'ORIGINAL_PATH_VERIFIED';
  discriminators: PathDiscriminators;
}
export interface IdentityVerification {
  policyVersion: 1;
  level: IdentityLevel;
  nativeDiscriminators?: PathDiscriminators;
}
export interface PathIdentityFailure {
  state: IdentityFailureState;
  reason: string;
  verifiedLevel?: 'ENDPOINT_TARGET_VERIFIED';
  nativeDiscriminators?: PathDiscriminators;
  nativeExitCode?: number | null;
}
/** Shared representation for adapter failures and independent broker checks. */
export function pathIdentityFailure(error: PathIdentityError, nativeExitCode: number | null): PathIdentityFailure {
  return { state: error.state, reason: error.message,
    ...(error.endpointTargetVerified ? { verifiedLevel: 'ENDPOINT_TARGET_VERIFIED' as const, nativeExitCode } : {}),
    ...(error.nativeDiscriminators ? { nativeDiscriminators: error.nativeDiscriminators } : {}) };
}

export function assertDiscriminators(value: unknown): asserts value is PathDiscriminators {
  if (!exactKeys(value, ['launchClock','captureClock','launchEdge','captureEdge','points'])
    || !validName(value.launchClock) || !validName(value.captureClock)
    || !['rise','fall'].includes(String(value.launchEdge)) || !['rise','fall'].includes(String(value.captureEdge))
    || !Array.isArray(value.points) || value.points.length < 2 || value.points.length > 512
    || value.points.some(p => !exactKeys(p, ['pin','edge']) || !validName(p.pin) || !['rise','fall'].includes(String(p.edge)))) {
    throw new PathIdentityError('UNRESOLVED', 'Required clocks, clock edges and complete ordered pin/edge trace are absent.');
  }
  // Repeated pins cannot establish an unambiguous acyclic data path in v1.
  if (new Set(value.points.map(p => p.pin)).size !== value.points.length) throw new PathIdentityError('AMBIGUOUS', 'Repeated native pin in the data-path trace.');
}
export function assertOriginalIdentity(value: unknown): asserts value is OriginalPathIdentity {
  if (!exactKeys(value, ['version','requiredLevel','discriminators']) || value.version !== 1 || value.requiredLevel !== 'ORIGINAL_PATH_VERIFIED') {
    throw new PathIdentityError('UNSUPPORTED', 'Unsupported original-path identity policy.');
  }
  assertDiscriminators(value.discriminators);
}

const number = '[-+]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:[eE][-+]?\\d+)?';
const row = new RegExp(`^\\s*(?:${number}\\s+){2,6}([\\^v])\\s+(.+)\\s+\\(([^()\\s]+)\\)\\s*$`);
const clock = new RegExp(`^\\s*(?:${number}\\s+){2,6}clock (.+) \\((rise|fall) edge\\)\\s*$`);

/** Parse identity from the actual native report, never from echoed target
 * metadata. Only complete OpenSTA input-pin reports are supported. Numeric
 * timing values and clock-tree topology deliberately do not enter identity. */
export function reportPathDiscriminators(report: string, target: Phase4Target): PathDiscriminators {
  const lines = report.split(/\r?\n/);
  const arrival = lines.findIndex(l => /\bdata arrival time\s*$/.test(l));
  const required = lines.findIndex((l, i) => i > arrival && /\bdata required time\s*$/.test(l));
  if (arrival < 0 || required < 0) throw new PathIdentityError('UNSUPPORTED', 'Native data/requirement boundaries are missing.');
  const clocks = (part: string[]) => part.map(l => l.match(clock)).filter((m): m is RegExpMatchArray => m !== null);
  const launch = clocks(lines.slice(0, arrival)), capture = clocks(lines.slice(arrival + 1, required));
  if (launch.length !== 1 || capture.length !== 1) throw new PathIdentityError('AMBIGUOUS', 'Clock/edge identity is absent or non-unique.');
  const start = nativeHeader(report, 'Startpoint'), end = nativeHeader(report, 'Endpoint');
  const clockInHeader = (description: string) => description.match(/\bclocked by (.+)\)\s*$/)?.[1];
  if (clockInHeader(start.description) !== launch[0][1] || clockInHeader(end.description) !== capture[0][1]) throw new PathIdentityError('TARGET_MISMATCH', 'Native clock rows contradict path headers.');
  const before = lines.slice(0, arrival);
  if (before.some(l => /\s[\^v]\s/.test(l) && !row.test(l))) throw new PathIdentityError('UNSUPPORTED', 'An identity-bearing native row is not understood.');
  const raw = before.map(l => l.match(row)).filter((m): m is RegExpMatchArray => m !== null);
  const owns = (pin: string, name: string, kind: Phase4Target['startpointKind']) => kind === 'instance' ? pin.startsWith(`${name}/`) : pin === name;
  const first = raw.findIndex(m => owns(m[2], target.startpoint, target.startpointKind));
  const data = raw.slice(first);
  if (first < 0 || data.length < 2 || !owns(data.at(-1)![2], target.endpoint, target.endpointKind)) throw new PathIdentityError('UNRESOLVED', 'The native data trace does not cover both bound endpoints.');
  const points = data.map(m => ({ pin: m[2], edge: m[1] === '^' ? 'rise' as const : 'fall' as const }));
  // Every cell on the data trace must include its input and output pins.
  // Output-only default report_checks cannot establish original-path identity.
  const cells = new Map<string, number>();
  data.forEach(m => { if (!['in','out','net'].includes(m[3])) { const cell = m[2].slice(0, m[2].lastIndexOf('/')); cells.set(cell, (cells.get(cell) || 0) + 1); } });
  if (!cells.size || [...cells].some(([cell, n]) => {
    const terminalPin = target.startpointKind === 'pin' && cell === target.startpoint.slice(0, target.startpoint.lastIndexOf('/'))
      || target.endpointKind === 'pin' && cell === target.endpoint.slice(0, target.endpoint.lastIndexOf('/'));
    return !(n === 2 || n === 1 && (terminalPin || target.endpointKind === 'instance' && cell === target.endpoint));
  })) throw new PathIdentityError('UNSUPPORTED', 'Complete input/output pin trace is required by original-path v1.');
  const result: PathDiscriminators = { launchClock: launch[0][1], captureClock: capture[0][1], launchEdge: launch[0][2] as 'rise' | 'fall', captureEdge: capture[0][2] as 'rise' | 'fall', points };
  assertDiscriminators(result);
  return immutable(result);
}

export function compareOriginalTrace(expected: OriginalPathIdentity, native: PathDiscriminators): void {
  assertOriginalIdentity(expected); assertDiscriminators(native);
  if (canonical(expected.discriminators) !== canonical(native)) {
    const error = new PathIdentityError('TARGET_MISMATCH', 'Native clocks/edges or ordered pin/edge trace differ from the original evidence path.');
    error.nativeDiscriminators = native; throw error;
  }
}

/** Installed report_checks help explicitly documents conditional arcs sharing
 * the same pins AND polarities. The registered text capture has no arc/check
 * discriminator. A matching trace is necessary, never a uniqueness certificate.
 * A future supported native/evidence policy must have a different version. */
export function verifyOriginalPath(expected: OriginalPathIdentity, native: PathDiscriminators): never {
  compareOriginalTrace(expected, native);
  const error = new PathIdentityError('UNSUPPORTED', 'Matching clocks/pin/edge trace cannot disambiguate conditional native timing arcs; the capture lacks an authoritative arc/check discriminator.');
  error.nativeDiscriminators = native; throw error;
}

export function assertUniqueOriginal(identity: OriginalPathIdentity, candidates: readonly PathDiscriminators[]): void {
  assertOriginalIdentity(identity);
  const matches = candidates.filter(candidate => canonical(candidate) === canonical(identity.discriminators));
  if (matches.length !== 1) throw new PathIdentityError('AMBIGUOUS', 'Bound evidence does not uniquely distinguish this clock/pin/edge path.');
}
