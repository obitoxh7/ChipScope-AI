import { createHash } from 'node:crypto';
import { contextForAssertion, contextsComparable, contextValue } from '../src/lib/contextPolicy';
import type { SpatialEvidenceContext } from '../src/types';

export const phase2CaptureFiles = ['timing', 'placement', 'congestion', 'snapshot', 'sdc', 'liberty', 'rc', 'script', 'log', 'identities', 'review', 'oracle'] as const;
export type Phase2CaptureFile = typeof phase2CaptureFiles[number];
type Ref = { file: string; sha256: string };
export interface Phase2CaptureState {
  design: string;
  runId: string;
  captureId: string;
  routingState: string;
  timingState: string;
  placementState: string;
  snapshotSha256: string;
}
export interface LocalPhase2CaptureManifest {
  schemaVersion: 1;
  classification: 'locally-captured-genuine-eda-same-context-triplet';
  context: SpatialEvidenceContext;
  capture: Phase2CaptureState;
  tool: { imageId: string; executableSha256: string; version: string };
  units: { time: 'ns'; distance: 'um'; defDbuPerMicron: number };
  congestionFormat: 'openroad-congestion-tr-v1';
  artifacts: Record<Phase2CaptureFile, Ref>;
  artifactStates: Record<'timing' | 'placement' | 'congestion', Phase2CaptureState>;
  independentReview: { reviewer: string; method: 'native-openroad-and-source-review'; oracleSha256: string; evidenceSha256: string; logSha256: string; scriptSha256: string };
}

const object = (v: unknown): Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {};
const digest = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const known = (v: unknown): v is string => contextValue(v).state === 'known' && (v as string).trim().toLowerCase() !== 'pending';
export const phase2Sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

/** Validate supplied evidence, never generate a manifest or an oracle.
 * Hashes establish byte binding, not truth of origin. The independent review
 * must inspect the native transcript/script/ODB; it cannot be a parser output.
 * readFile receives only a validated basename, preventing manifest traversal.
 */
export function validateLocalPhase2Capture(value: unknown, expectedContext: SpatialEvidenceContext, readFile: (file: string) => Uint8Array): string[] {
  const errors: string[] = [];
  const fail = (condition: boolean, message: string) => { if (!condition) errors.push(message); };
  const m = object(value);
  fail(m.schemaVersion === 1 && m.classification === 'locally-captured-genuine-eda-same-context-triplet', 'Unsupported local capture provenance schema/classification.');
  const context = object(m.context) as SpatialEvidenceContext;
  fail(contextsComparable(contextForAssertion(context), contextForAssertion(expectedContext)), 'Capture/oracle context is incomplete or mismatched.');
  const capture = object(m.capture);
  const stateKeys = ['design', 'runId', 'captureId', 'routingState', 'timingState', 'placementState', 'snapshotSha256'] as const;
  for (const key of stateKeys) fail(known(capture[key]), `Capture lacks ${key}.`);
  fail(capture.design === context.design && capture.runId === context.runId, 'Capture design/run mismatch.');
  const artifacts = object(m.artifacts);
  const contents: Partial<Record<Phase2CaptureFile, Uint8Array>> = {};
  const filenames = new Set<string>();
  for (const key of phase2CaptureFiles) {
    const ref = object(artifacts[key]);
    if (typeof ref.file !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(ref.file) || !digest(ref.sha256)) {
      errors.push(`Missing/invalid ${key} artifact reference.`); continue;
    }
    fail(!filenames.has(ref.file), `Duplicate artifact file: ${ref.file}.`);
    filenames.add(ref.file);
    try {
      const bytes = readFile(ref.file);
      contents[key] = bytes;
      fail(bytes.length > 0 && phase2Sha256(bytes) === ref.sha256, `${key} artifact checksum mismatch or empty evidence.`);
    } catch { errors.push(`${key} artifact is unavailable.`); }
  }
  fail(digest(capture.snapshotSha256) && capture.snapshotSha256 === object(artifacts.snapshot).sha256, 'State is not bound to the captured ODB snapshot.');
  const states = object(m.artifactStates);
  for (const kind of ['timing', 'placement', 'congestion']) {
    const state = object(states[kind]);
    for (const key of stateKeys) fail(state[key] === capture[key] && known(state[key]), `${kind} ${key} differs from capture state.`);
  }
  const tool = object(m.tool);
  fail(typeof tool.imageId === 'string' && /^sha256:[a-f0-9]{64}$/.test(tool.imageId) && digest(tool.executableSha256), 'Immutable tool/image identity is missing.');
  // A literal tool-reported "unknown" version is acceptable only with both digests.
  fail(typeof tool.version === 'string' && tool.version.length > 0, 'Tool-reported version is missing.');
  const units = object(m.units);
  fail(units.time === 'ns' && units.distance === 'um' && Number.isSafeInteger(units.defDbuPerMicron)
    && Number(units.defDbuPerMicron) > 0 && Number(units.defDbuPerMicron) <= 1e9, 'Unsupported or missing units.');
  fail(m.congestionFormat === 'openroad-congestion-tr-v1', 'Native congestion dialect is unverified.');
  if (contents.placement) {
    const def = Buffer.from(contents.placement).toString('utf8');
    const designs = [...def.matchAll(/^\s*DESIGN\s+(\S+)\s*;\s*$/gm)];
    const dbus = [...def.matchAll(/^\s*UNITS DISTANCE MICRONS (\d+)\s*;\s*$/gm)];
    fail(designs.length === 1 && designs[0][1] === capture.design, 'DEF design differs from capture.');
    fail(dbus.length === 1 && Number(dbus[0][1]) === units.defDbuPerMicron, 'DEF units differ from capture.');
  }
  const review = object(m.independentReview);
  fail(known(review.reviewer) && review.method === 'native-openroad-and-source-review', 'Independent reviewer/method is missing.');
  for (const [field, artifact] of [['oracleSha256', 'oracle'], ['evidenceSha256', 'review'], ['logSha256', 'log'], ['scriptSha256', 'script']] as const) {
    fail(digest(review[field]) && review[field] === object(artifacts[artifact]).sha256, `Independent review is not bound to ${artifact}.`);
  }
  // Bind the independent oracle's original contract to these same raw bytes.
  if (contents.oracle) {
    try {
      const oracle = object(JSON.parse(Buffer.from(contents.oracle).toString('utf8')));
      fail(oracle.schemaVersion === 1 && oracle.classification === 'genuine-eda-same-context-triplet', 'Independent oracle schema/classification mismatch.');
      fail(contextsComparable(contextForAssertion(object(oracle.context) as SpatialEvidenceContext), contextForAssertion(context)), 'Independent oracle context mismatch.');
      for (const key of ['timing', 'placement', 'congestion']) {
        const ref = object(object(oracle.artifacts)[key]);
        fail(ref.file === object(artifacts[key]).file && ref.sha256 === object(artifacts[key]).sha256, `Independent oracle ${key} binding mismatch.`);
      }
    } catch { errors.push('Independent oracle is not valid JSON.'); }
  }
  return errors;
}
