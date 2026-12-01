import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { BrokerActionContext } from './edaBroker';
import { phase2CaptureFiles, validateLocalPhase2Capture, type LocalPhase2CaptureManifest } from './phase2Capture';
import { parseReportLocally } from '../src/lib/parser';
import { correlateTimingPlacementCongestion, parseCongestionHotspotEvidence, parseDefPlacementEvidence } from '../src/lib/spatialEvidence';
import type { TimingPath, TimingSpatialCorrelationFinding } from '../src/types';
import { assertUniqueOriginal, PathIdentityError, reportPathDiscriminators } from './phase4PathIdentity';
import { deriveReconstructionContract, LOCAL_RECONSTRUCTION_SOURCE, RECONSTRUCTION_SOURCE_FILE, verifyReconstructionInputs } from './phase4Reconstruction';
import { assertTarget, canonical, CONTEXT_KEYS, exactKeys, immutable, nativeHeader, nativeKind, sameContext, selectionFor, sha256, targetDigest, validContext, type Phase4Target, type TargetSelection } from './phase4Target';

export interface CaptureRegistration {
  directory: string;
  manifestSha256: string;
  context: BrokerActionContext;
}
/** Trusted deployment configuration, never request data. This local capture is
 * explicitly granted only to the loopback authenticated local developer. The
 * pinned manifest preserves the original OS owner/workspace as provenance. */
export const LOCAL_PHASE4_REGISTRATION: CaptureRegistration = immutable({
  directory: resolve(process.cwd(), 'tests/fixtures/real-eda'),
  manifestSha256: 'efe2575c6a9b12f62688a4083aaaf70ae82809e9ee94358d2abebc752fcd5e0d',
  context: { ownerId: 'local-developer', projectId: 'chipscopeai', workspaceId: 'chipscopeai-local', design: 'ibex_core', runId: 'phase2-ibex-grt1-20261002-run3', stage: 'global-route-one-iteration', corner: 'tt_025C_1v80', mode: 'single-cts-sdc', scenario: 'cts-sdc-8c7f7be8cc3dcae7' },
});
export const SAVED_INVESTIGATION_REGISTRATION: CaptureRegistration = immutable({
  directory: resolve(process.cwd(), 'captures/phase2-ibex-grt1-20261002-run3'),
  manifestSha256: '90cdbe41b1124500d4661103f78e96f79b85ac396ae4c241eb9ade1b90cdf4a2',
  context: { ownerId: 'local-developer', projectId: 'chipscopeai', workspaceId: 'chipscopeai-local', design: 'ibex_core', runId: 'phase2-ibex-grt1-20261002-run3', stage: 'global-route-one-iteration', corner: 'tt_025C_1v80', mode: 'single-cts-sdc', scenario: 'cts-sdc-8c7f7be8cc3dcae7' },
});
export interface VerifiedCapture {
  manifest: LocalPhase2CaptureManifest;
  manifestSha256: string;
  bytes: Record<string, Buffer>;
  context: BrokerActionContext;
}
// The existing deployment grant is authority; a structurally identical capture
// or caller-selected owner/workspace is not. Preserve its exact original and
// execution contexts and bind the grant to the verified artifact bytes.
const verifiedCaptures = new WeakMap<VerifiedCapture, string>();
const captureMaterial = (capture: VerifiedCapture) => canonical({manifest:capture.manifest,
  manifestSha256:capture.manifestSha256,context:capture.context});
export function verifiedCaptureExecutionContext(capture: VerifiedCapture, ownerId: string): BrokerActionContext {
  if (verifiedCaptures.get(capture) !== captureMaterial(capture) || !validContext(capture.context)
    || capture.context.ownerId !== ownerId) throw new Error('Unissued, changed or cross-owner capture grant.');
  for (const ref of Object.values(capture.manifest.artifacts)) {
    if (!capture.bytes[ref.file] || sha256(capture.bytes[ref.file]) !== ref.sha256) throw new Error('Granted capture artifact changed.');
  }
  return immutable(structuredClone(capture.context));
}

/** Reads each file once into a private snapshot. Validation, parsing and later
 * staging consume these same bytes, avoiding a validate/reopen race. */
export function readVerifiedCapture(registration: CaptureRegistration): VerifiedCapture {
  if (!validContext(registration.context)) throw new Error('Invalid registered execution context.');
  const manifestBytes = readFileSync(join(registration.directory, 'openroad-phase2.provenance.json'));
  if (sha256(manifestBytes) !== registration.manifestSha256) throw new Error('Registered capture manifest changed.');
  const manifest = JSON.parse(manifestBytes.toString('utf8')) as LocalPhase2CaptureManifest;
  const bytes: Record<string, Buffer> = Object.create(null);
  const errors = validateLocalPhase2Capture(manifest, manifest.context, file => {
    const data = readFileSync(join(registration.directory, file));
    bytes[file] = data;
    return data;
  });
  if (errors.length) throw new Error(`Capture rejected: ${errors.join('; ')}`);
  // Only owner/workspace are deliberately mapped. Engineering labels must
  // remain identical, rather than being silently normalized into authorization.
  for (const key of CONTEXT_KEYS.filter(k => k !== 'ownerId' && k !== 'workspaceId')) {
    if (manifest.context[key] !== registration.context[key]) throw new Error(`Registered capture ${key} mismatch.`);
  }
  const capture = { manifest, bytes, manifestSha256: registration.manifestSha256, context: structuredClone(registration.context) };
  verifiedCaptures.set(capture, captureMaterial(capture));
  return capture;
}

export function derivePhase4Target(capture: VerifiedCapture, path: TimingPath, finding: TimingSpatialCorrelationFinding, reportText: string): Phase4Target {
  const p = path.provenance;
  if (!p || path.pathType !== 'Setup' || p.timingScope !== 'setup' || !p.slackSourceLine || !path.id
    || finding.state !== 'SUPPORTED' || finding.timingPathId !== path.id || !finding.relationship
    || !finding.matchingInstances.length || !finding.hotspotIds.length) throw new Error('Path does not belong to a supported setup finding.');
  const source = reportText.split(/\r?\n/).slice(p.sourceLineStart - 1, p.sourceLineEnd).join('\n');
  const start = nativeHeader(source, 'Startpoint');
  const end = nativeHeader(source, 'Endpoint');
  const groups = [...source.matchAll(/^Path Group:[ \t]*(.+)$/gm)];
  const types = [...source.matchAll(/^Path Type:[ \t]*(.+)$/gm)];
  if (start.name !== path.startpoint || end.name !== path.endpoint || groups.length !== 1 || groups[0][1].trim() !== path.group
    || types.length !== 1 || types[0][1].trim() !== 'max' || !/\bslack\b/i.test(source.split('\n')[p.slackSourceLine - p.sourceLineStart] || '')) throw new Error('Parsed target contradicts native source provenance.');
  const engineeringContext = Object.fromEntries(CONTEXT_KEYS.map(key => [key, capture.manifest.context[key]])) as unknown as BrokerActionContext;
  const evidenceRefs = ['timing','placement','congestion'].map(key => `sha256:${capture.manifest.artifacts[key as 'timing'].sha256}`).sort();
  const findingMaterial = { timingPathId: path.id, relationship: finding.relationship, matchingInstances: [...finding.matchingInstances].sort(), hotspotIds: [...finding.hotspotIds].sort(), evidenceRefs, engineeringContext, packageManifestSha256: capture.manifestSha256 };
  const target: Phase4Target = {
    schemaVersion: 1, captureId: capture.manifest.capture.captureId, packageManifestSha256: capture.manifestSha256,
    imageId: capture.manifest.tool.imageId, executableSha256: capture.manifest.tool.executableSha256,
    artifacts: structuredClone(capture.manifest.artifacts), timingPathId: path.id,
    startpoint: start.name, startpointKind: nativeKind(start.description), endpoint: end.name, endpointKind: nativeKind(end.description),
    group: path.group, timingScope: 'setup', pathDelay: 'max',
    provenance: { parserVersion: p.parserVersion, sourceLineStart: p.sourceLineStart, sourceLineEnd: p.sourceLineEnd, slackSourceLine: p.slackSourceLine },
    finding: { id: `phase4-finding-${sha256(canonical(findingMaterial))}`, state: 'DERIVED_FACT', relationship: finding.relationship, matchingInstances: findingMaterial.matchingInstances, hotspotIds: findingMaterial.hotspotIds },
    evidenceRefs, engineeringContext, context: structuredClone(capture.context),
  };
  assertTarget(target);
  return immutable(target);
}

export class LocalPhase4EvidenceResolver {
  readonly #registration: CaptureRegistration;
  readonly #reconstructionSource: string;
  #cachedTarget?: Phase4Target;
  #cachedPaths?: readonly TimingPath[];
  constructor(registration: CaptureRegistration = LOCAL_PHASE4_REGISTRATION, reconstructionSource = LOCAL_RECONSTRUCTION_SOURCE) {
    this.#registration = immutable(structuredClone(registration)); this.#reconstructionSource = resolve(reconstructionSource);
  }

  witness(ownerId: string): Phase4Target {
    if (ownerId !== this.#registration.context.ownerId) throw new Error('Capture is not registered for this authenticated owner.');
    const capture = readVerifiedCapture(this.#registration);
    // The manifest and every artifact are reverified even when parsing is cached.
    if (this.#cachedTarget) return this.#cachedTarget;
    const { manifest, bytes } = capture;
    const text = (kind: keyof typeof manifest.artifacts) => bytes[manifest.artifacts[kind].file].toString('utf8');
    const oracle = JSON.parse(text('oracle'));
    const timing = parseReportLocally(text('timing'), manifest.artifacts.timing.file);
    const path = selectPhase4Path(timing.metrics.timing_paths || [], oracle.expected?.pathIndex);
    this.#cachedPaths = timing.metrics.timing_paths;
    const finding = correlateTimingPlacementCongestion({ path, context: manifest.context },
      parseDefPlacementEvidence(text('placement'), manifest.artifacts.placement.file, manifest.context),
      parseCongestionHotspotEvidence(text('congestion'), manifest.artifacts.congestion.file, manifest.context, manifest.congestionFormat));
    if (canonical([...finding.matchingInstances].sort()) !== canonical([...oracle.expected.matchingInstances].sort())
      || canonical([...finding.hotspotIds].sort()) !== canonical([...oracle.expected.hotspotIds].sort())) throw new Error('Reconstructed finding differs from the bound independent witness.');
    return this.#cachedTarget = derivePhase4Target(capture, path, finding, text('timing'));
  }

  resolve(ownerId: string, selection: unknown, context: unknown): Phase4Target {
    if (!exactKeys(selection, ['captureId','timingArtifactSha256','timingPathId','findingId']) || !validContext(context)
      || !sameContext(context, this.#registration.context) || context.ownerId !== ownerId) throw new Error('Invalid or cross-context evidence selection.');
    const target = this.witness(ownerId);
    if (canonical(selection) !== canonical(selectionFor(target))) throw new Error('Selection is not the registered evidence-backed finding/path.');
    return target;
  }

  executionSnapshot(target: Phase4Target): VerifiedCapture {
    const expected = this.witness(target.context.ownerId);
    const authoritative = target.reconstruction ? this.resolveReconstruction(target.context.ownerId, selectionFor(expected), target.context)
      : target.identity ? this.resolveOriginal(target.context.ownerId, selectionFor(expected), target.context) : expected;
    if (targetDigest(authoritative) !== targetDigest(target)) throw new Error('Execution target differs from registered evidence.');
    // A fresh complete snapshot is used for staging. It is checked against the
    // same pinned manifest; no pathname from the request is ever opened.
    const capture = readVerifiedCapture(this.#registration);
    if (target.reconstruction) {
      const source = readFileSync(this.#reconstructionSource);
      verifyReconstructionInputs(target, capture, source);
      capture.bytes[RECONSTRUCTION_SOURCE_FILE] = source;
    }
    return capture;
  }

  resolveReconstruction(ownerId: string, selection: unknown, context: unknown): Phase4Target {
    const base = this.resolve(ownerId, selection, context), capture = readVerifiedCapture(this.#registration);
    const target = { ...base, reconstruction: deriveReconstructionContract(base, capture) };
    verifyReconstructionInputs(target, capture, readFileSync(this.#reconstructionSource));
    assertTarget(target);
    return immutable(target);
  }

  resolveOriginal(ownerId: string, selection: unknown, context: unknown): Phase4Target {
    const target = this.resolve(ownerId, selection, context);
    const capture = readVerifiedCapture(this.#registration);
    const report = capture.bytes[capture.manifest.artifacts.timing.file].toString('utf8');
    const paths = this.#cachedPaths;
    const selected = paths?.find(p => p.id === target.timingPathId);
    if (!paths || !selected?.provenance || !selected.pathElements?.length) throw new PathIdentityError('UNRESOLVED', 'Original parsed path/topology is unavailable.');
    const source = (p: TimingPath) => {
      if (!p.provenance) throw new PathIdentityError('UNRESOLVED', 'Candidate source provenance is missing.');
      return report.split(/\r?\n/).slice(p.provenance.sourceLineStart - 1, p.provenance.sourceLineEnd).join('\n');
    };
    const discriminators = reportPathDiscriminators(source(selected), target);
    if (selected.launchClock !== discriminators.launchClock || selected.captureClock !== discriminators.captureClock) throw new PathIdentityError('TARGET_MISMATCH', 'Parsed clocks contradict bound native source.');
    // Validate data trace against canonical parsed elements; terminal ports are
    // intentionally not cell rows in the frozen parser. Clock-tree rows precede it.
    const parsedPins = selected.pathElements.map(p => p.pin);
    const dataPins = discriminators.points.filter(p => !(target.startpointKind === 'port' && p.pin === target.startpoint)
      && !(target.endpointKind === 'port' && p.pin === target.endpoint)).map(p => p.pin);
    const first = parsedPins.indexOf(dataPins[0]);
    if (first < 0 || canonical(parsedPins.slice(first)) !== canonical(dataPins)) throw new PathIdentityError('UNSUPPORTED', 'Source data trace is not fully corroborated by parsed path elements.');
    const identity = { version: 1 as const, requiredLevel: 'ORIGINAL_PATH_VERIFIED' as const, discriminators };
    const candidates = paths.filter(p => p.startpoint === target.startpoint && p.endpoint === target.endpoint && p.group === target.group && p.pathType === 'Setup');
    assertUniqueOriginal(identity, candidates.map(p => reportPathDiscriminators(source(p), target)));
    const original = { ...target, identity };
    assertTarget(original);
    return immutable(original);
  }
}

/** Select the parsed witness, whose order can differ from native source order.
 * Neither a duplicated ID nor a duplicated source range can identify one path. */
export function selectPhase4Path(paths: readonly TimingPath[], index: unknown): TimingPath {
  if (typeof index !== 'number' || !Number.isSafeInteger(index) || index < 0) throw new Error('Invalid registered oracle selection.');
  const path = paths[index];
  if (!path?.id || !path.provenance) throw new Error('Registered path is absent or lacks provenance.');
  if (paths.filter(item => item.id === path.id).length !== 1 || paths.filter(item => item.provenance?.sourceLineStart === path.provenance!.sourceLineStart
    && item.provenance?.sourceLineEnd === path.provenance!.sourceLineEnd).length !== 1) throw new Error('Registered timing-path identity is ambiguous.');
  return path;
}
