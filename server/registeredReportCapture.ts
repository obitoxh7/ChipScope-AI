import { createHash } from 'node:crypto';
import type { ParsedReport } from '../src/types';
import { parseCongestionHotspotEvidence, parseDefPlacementEvidence } from '../src/lib/spatialEvidence';
import { readVerifiedCapture, verifiedCaptureExecutionContext, type CaptureRegistration } from './phase4Evidence';
import type { IngestionContext } from './ingestion';

export interface RegisteredReportSource {
  resolve(ownerId: string, fileName: string, content: string, asserted: IngestionContext):
    { context: IngestionContext; fields: Partial<ParsedReport> } | undefined;
}

/** Deployment-injected source only. Requests cannot register paths/manifests or
 * map principals. The existing private grant remains the authorization source. */
export class RegisteredReportCapture implements RegisteredReportSource {
  constructor(private readonly registration: CaptureRegistration) {}
  resolve(ownerId: string, fileName: string, content: string, asserted: IngestionContext) {
    // Only the grant's principal can use this configured source. Other uploads
    // retain the generic ingestion contract, with no capture provenance attached.
    if (ownerId !== this.registration.context.ownerId) return undefined;
    const capture = readVerifiedCapture(this.registration);
    const kind = (['timing', 'placement', 'congestion'] as const).find(k => capture.manifest.artifacts[k].file === fileName);
    if (!kind) return undefined;
    const digest = createHash('sha256').update(content, 'utf8').digest('hex');
    if (digest !== capture.manifest.artifacts[kind].sha256) throw new Error('Registered capture artifact checksum mismatch; no source context was granted.');
    const execution = verifiedCaptureExecutionContext(capture, ownerId);
    const { ownerId: _owner, ...context } = execution;
    for (const key of Object.keys(asserted) as (keyof IngestionContext)[]) {
      if (asserted[key] !== context[key]) throw new Error(`Uploaded capture ${key} conflicts with the registered context.`);
    }
    const manifest = capture.manifest;
    const fields: Partial<ParsedReport> = {
      designName: manifest.context.design, runId: manifest.context.runId, stage: manifest.context.stage,
      corner: manifest.context.corner, mode: manifest.context.mode, scenario: manifest.context.scenario,
      tool: 'OpenROAD/OpenSTA', toolVersion: manifest.tool.version,
      captureProvenance: { manifestSha256: capture.manifestSha256, captureId: manifest.capture.captureId,
        sourceContext: structuredClone(manifest.context), tool: structuredClone(manifest.tool), units: structuredClone(manifest.units),
        artifacts: Object.fromEntries((['timing','placement','congestion'] as const).map(k => [k, structuredClone(manifest.artifacts[k])])) as NonNullable<ParsedReport['captureProvenance']>['artifacts'] },
    };
    if (kind === 'placement') {
      const evidence = parseDefPlacementEvidence(content, fileName, manifest.context);
      if (evidence.state !== 'observed') throw new Error('Registered DEF placement is unsupported or malformed.');
      fields.spatialEvidence = { kind: 'placement', evidence }; fields.status = 'parsed';
    } else if (kind === 'congestion') {
      const evidence = parseCongestionHotspotEvidence(content, fileName, manifest.context, manifest.congestionFormat);
      if (evidence.state !== 'observed') throw new Error('Registered congestion geometry is unsupported or malformed.');
      fields.spatialEvidence = { kind: 'congestion', evidence }; fields.status = 'parsed';
    }
    return { context, fields };
  }
}
