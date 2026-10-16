import { createHash } from 'node:crypto';
import type { BrokerActionContext } from './edaBroker';
import type { LocalPhase2CaptureManifest } from './phase2Capture';
import { assertOriginalIdentity, type OriginalPathIdentity } from './phase4PathIdentity';
import { assertReconstruction, type ReconstructionContract } from './phase4Reconstruction';

export const PHASE4_OPERATION = 'INSPECT_SETUP_PATH_ENDPOINT' as const;
export const PHASE4_BROKER_OPERATION = 'inspect_setup_path_endpoint';
export const PHASE4_TEMPLATE = { id: 'openroad-report-checks-evidenced-setup-endpoint', version: 2 } as const;
export const PHASE4B_TEMPLATE = { id: 'openroad-report-checks-evidenced-setup-endpoint', version: 3 } as const;
export const PHASE4C_TEMPLATE = { id: 'openroad-report-checks-evidenced-setup-endpoint', version: 4 } as const;
export const phase4TemplateFor = (target: Phase4Target) => target.reconstruction ? PHASE4C_TEMPLATE : target.identity ? PHASE4B_TEMPLATE : PHASE4_TEMPLATE;
export const CONTEXT_KEYS = ['ownerId', 'projectId', 'workspaceId', 'design', 'runId', 'stage', 'corner', 'mode', 'scenario'] as const;
export type NativeKind = 'port' | 'pin' | 'instance';
export interface TargetSelection {
  captureId: string;
  timingArtifactSha256: string;
  timingPathId: string;
  findingId: string;
}
export interface Phase4Target {
  schemaVersion: 1;
  captureId: string;
  packageManifestSha256: string;
  imageId: string;
  executableSha256: string;
  artifacts: LocalPhase2CaptureManifest['artifacts'];
  timingPathId: string;
  startpoint: string;
  startpointKind: NativeKind;
  endpoint: string;
  endpointKind: NativeKind;
  group: string;
  timingScope: 'setup';
  pathDelay: 'max';
  provenance: { parserVersion: string; sourceLineStart: number; sourceLineEnd: number; slackSourceLine: number };
  finding: { id: string; state: 'DERIVED_FACT'; relationship: string; matchingInstances: string[]; hotspotIds: string[] };
  evidenceRefs: string[];
  engineeringContext: BrokerActionContext;
  context: BrokerActionContext;
  /** Absent on frozen 4A targets. A v1 original-path request cannot downgrade. */
  identity?: OriginalPathIdentity;
  reconstruction?: ReconstructionContract;
}
export const sha256 = (bytes: string | Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
export const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
export const exactKeys = (value: unknown, keys: readonly string[]): value is Record<string, unknown> => object(value) && Object.keys(value).sort().join('\0') === [...keys].sort().join('\0');
export const safeId = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
export const validContext = (value: unknown): value is BrokerActionContext => exactKeys(value, CONTEXT_KEYS) && CONTEXT_KEYS.every(key => safeId(value[key]));
export const sameContext = (left: BrokerActionContext, right: BrokerActionContext): boolean => CONTEXT_KEYS.every(key => left[key] === right[key]);
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (object(value)) return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
  return JSON.stringify(value);
}
export function immutable<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const item of Object.values(value)) immutable(item);
    Object.freeze(value);
  }
  return value;
}
export const targetDigest = (target: Phase4Target): string => sha256(canonical(target));
export const selectionFor = (target: Phase4Target): TargetSelection => ({ captureId: target.captureId, timingArtifactSha256: target.artifacts.timing.sha256, timingPathId: target.timingPathId, findingId: target.finding.id });
export function validName(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 512 && value === value.trim()
    && !/[\x00-\x1f\x7f]/.test(value) && !/^(?:unavailable|unknown|n\/a|unknown_endpoint|unknown_startpoint|\[inferred_.*\])$/i.test(value)
    && Buffer.from(value, 'utf8').toString('utf8') === value;
}

/** A header parser for identity verification, not a timing/parasitic parser.
 * Require actual native header lines. Never infer an endpoint from a pin table. */
export function nativeHeader(text: string, label: 'Startpoint' | 'Endpoint'): { name: string; description: string } {
  const matches = [...text.matchAll(new RegExp(`^${label}:[ \\t]*(.+)$`, 'gm'))];
  if (matches.length !== 1) throw new Error(`Expected one native ${label}.`);
  const line = matches[0][1].replace(/\r$/, '');
  const split = line.indexOf(' (');
  const name = (split < 0 ? line : line.slice(0, split)).trim();
  const following = text.slice(matches[0].index! + matches[0][0].length).match(/^\r?\n[ \t]+\(([^\r\n]*)/);
  const description = split < 0 ? following?.[1] || '' : line.slice(split + 2);
  if (!validName(name)) throw new Error(`Unsupported native ${label} identity.`);
  return { name, description };
}
export function nativeKind(description: string): NativeKind {
  const kinds: NativeKind[] = [];
  if (/\b(?:input|output) port\b/i.test(description)) kinds.push('port');
  if (/\b(?:flip-flop|latch)\b/i.test(description)) kinds.push('instance');
  if (/\b(?:data|clock|instance) pin\b/i.test(description)) kinds.push('pin');
  if (kinds.length !== 1) throw new Error('Native object kind is absent or ambiguous.');
  return kinds[0];
}

/** Structural validation is defense in depth; only the resolver can confer authority. */
export function assertTarget(target: Phase4Target): void {
  const keys = ['schemaVersion','captureId','packageManifestSha256','imageId','executableSha256','artifacts','timingPathId','startpoint','startpointKind','endpoint','endpointKind','group','timingScope','pathDelay','provenance','finding','evidenceRefs','engineeringContext','context'];
  if (Object.prototype.hasOwnProperty.call(target, 'identity')) { keys.push('identity'); assertOriginalIdentity(target.identity); }
  if (Object.prototype.hasOwnProperty.call(target, 'reconstruction')) { keys.push('reconstruction'); assertReconstruction(target); }
  if (!exactKeys(target, keys) || target.schemaVersion !== 1 || !validContext(target.context)
    || !exactKeys(target.engineeringContext, CONTEXT_KEYS) || !CONTEXT_KEYS.every(key => validName(target.engineeringContext[key]))
    || !validName(target.timingPathId) || !validName(target.captureId)
    || !validName(target.startpoint) || !validName(target.endpoint) || !validName(target.group)
    || !['port','pin','instance'].includes(target.startpointKind) || !['port','pin','instance'].includes(target.endpointKind)
    || target.timingScope !== 'setup' || target.pathDelay !== 'max') throw new Error('Incomplete or unsupported Phase-4 target.');
  // OpenSTA path groups are supplied by name. This MVT supports literal group
  // names with spaces, but refuses pattern/list metacharacters rather than broadening.
  if (!/^[A-Za-z0-9_./ -]{1,128}$/.test(target.group) || target.group.startsWith('-')) throw new Error('Unsupported literal path group.');
  const digest = (v: unknown) => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
  if (!digest(target.packageManifestSha256) || !digest(target.executableSha256) || !/^sha256:[a-f0-9]{64}$/.test(target.imageId)) throw new Error('Missing immutable package/tool binding.');
  const artifactKeys = ['timing','placement','congestion','snapshot','sdc','liberty','rc','script','log','identities','review','oracle'];
  if (!exactKeys(target.artifacts, artifactKeys) || artifactKeys.some(key => {
    const ref = target.artifacts[key as keyof Phase4Target['artifacts']];
    return !exactKeys(ref, ['file','sha256']) || !/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(ref.file) || !digest(ref.sha256);
  })) throw new Error('Invalid artifact bindings.');
  const p = target.provenance;
  if (!exactKeys(p, ['parserVersion','sourceLineStart','sourceLineEnd','slackSourceLine']) || !validName(p.parserVersion)
    || ![p.sourceLineStart,p.sourceLineEnd,p.slackSourceLine].every(Number.isSafeInteger)
    || p.sourceLineStart < 1 || p.sourceLineEnd < p.sourceLineStart || p.slackSourceLine < p.sourceLineStart || p.slackSourceLine > p.sourceLineEnd) throw new Error('Missing source provenance.');
  const f = target.finding;
  if (!exactKeys(f, ['id','state','relationship','matchingInstances','hotspotIds']) || !/^phase4-finding-[a-f0-9]{64}$/.test(f.id)
    || f.state !== 'DERIVED_FACT' || f.relationship !== 'Timing path spatially overlaps a congestion hotspot.'
    || !Array.isArray(f.matchingInstances) || !Array.isArray(f.hotspotIds) || !f.matchingInstances.length || !f.hotspotIds.length
    || [...f.matchingInstances,...f.hotspotIds].some(v => !validName(v))) throw new Error('Unsupported finding binding.');
  const expected = ['timing','placement','congestion'].map(key => `sha256:${target.artifacts[key as keyof Phase4Target['artifacts']].sha256}`).sort();
  if (canonical(target.evidenceRefs) !== canonical(expected)) throw new Error('Contradictory evidence references.');
}
