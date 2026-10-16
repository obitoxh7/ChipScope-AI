import { createRun } from '../src/lib/engineering/evidence';
import { derivePathHypotheses, HYPOTHESIS_POLICY, type HypothesisAssessment, type HypothesisInput } from '../src/lib/engineering/hypotheses';
import { deriveInvestigationPlan, type InvestigationPlan, type SavedInvestigationSelection, type SavedInvestigationBinding, type SavedInvestigationResult } from '../src/lib/engineering/investigation';
import { entityId } from '../src/lib/engineering/model';
import { parseReportLocally } from '../src/lib/parser';
import { parseDefPlacementEvidence, parseCongestionHotspotEvidence } from '../src/lib/spatialEvidence';
import { LOCAL_PHASE4_REGISTRATION, readVerifiedCapture, verifiedCaptureExecutionContext, selectPhase4Path, type CaptureRegistration } from './phase4Evidence';
import { canonical, exactKeys, immutable, sha256 } from './phase4Target';
import { contextForAssertion, contextForReport, contextsComparable } from '../src/lib/contextPolicy';
import { canonicalIngestionContextBinding, canonicalIngestionContextIdentity } from '../src/lib/ingestionIdentity';
import type { StoredReport } from './ingestion';
import type { ParsedReport, TimingPath } from '../src/types';
import { parseOpenstaDiagnosticUnits, parseOpenstaPathDiagnostics } from '../src/lib/reportAdapters';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { assessHistoricalDiagnosticCapture, capturedDiagnosticsForHypotheses, captureGapAvailability, readCapturedRaw } from './diagnosticCapture';
import type { LiveCaptureStore } from './liveCaptureStore';
import type { DiagnosticCaptureBundle, CaptureGapAvailability } from '../src/lib/engineering/captureContract';

export const PHASE5_IBEX_REFERENCE = 'phase2-ibex-registered-spatial-witness';
export interface HypothesisResolution {
  schemaVersion: 1;
  policy: typeof HYPOTHESIS_POLICY;
  evidenceRef: string;
  state: 'RESOLVED' | 'UNAVAILABLE';
  reasons: string[];
  assessment?: HypothesisAssessment;
  sourceArtifacts?: { manifestSha256: string; timingSha256: string; placementSha256: string; congestionSha256: string };
}
export interface InvestigationResolution extends HypothesisResolution { preview?: InvestigationPlan; binding?: SavedInvestigationBinding }
export interface CaptureInvestigationResolution extends InvestigationResolution { capture?: DiagnosticCaptureBundle; captureGaps?: CaptureGapAvailability[] }
/** Trusted deployment configuration is the existing pinned capture grant.
 * Public input is references only. No new tool operation, approval capability,
 * execution, repository, model-generated fact or live freshness claim exists. */
export class Phase5HypothesisEvidence {
  readonly #registration: CaptureRegistration;
  // Only the pinned saved-source parse is reused. Every request still rereads
  // and verifies all manifest/artifact bytes before using this private cache.
  #savedTiming?: ParsedReport;
  constructor(registration: CaptureRegistration = LOCAL_PHASE4_REGISTRATION, private readonly collected?:LiveCaptureStore) {
    this.#registration = immutable(structuredClone(registration));
  }
  references(ownerId: string) {
    if (ownerId !== this.#registration.context.ownerId) throw new Error('Authenticated owner mismatch.');
    return immutable({schemaVersion:1 as const,policy:HYPOTHESIS_POLICY,evidenceRef:PHASE5_IBEX_REFERENCE});
  }
  evaluate(ownerId: string, input: unknown): HypothesisResolution {
    return this.#resolve(ownerId,input,false);
  }
  /** Reference-only diagnostic expansion over the same private verified snapshot. */
  diagnose(ownerId: string, input: unknown): HypothesisResolution {
    return this.#resolve(ownerId,input,true);
  }
  /** Deterministic decision preview; no action or tool execution capability. */
  preview(ownerId: string, input: unknown): InvestigationResolution {
    return this.#resolve(ownerId,input,true,true);
  }
  /** Additive capture assessment. Existing evaluation/diagnosis/preview shapes stay unchanged. */
  capturePreview(ownerId: string, input: unknown): CaptureInvestigationResolution {
    return this.#resolve(ownerId,input,true,true,true);
  }
  /** Internal route composition supplies owner-scoped repository records, never
   * request data. This grants no execution, permits or principal aliases. */
  previewSaved(ownerId: string, input: unknown, records: readonly StoredReport[]): SavedInvestigationResult {
    const refused = (code: string): SavedInvestigationResult => ({schemaVersion:1,status:'REJECTED',code});
    if (ownerId !== this.#registration.context.ownerId) return refused('CAPTURE_UNAVAILABLE');
    if (!exactKeys(input,['captureId','manifestSha256','reportId','timingPathId'])
      || ![input.captureId,input.reportId,input.timingPathId].every(v=>typeof v==='string' && v.length>0 && v.length<=512 && !/[\x00-\x1f\x7f]/.test(v))
      || typeof input.manifestSha256!=='string' || !/^[a-f0-9]{64}$/.test(input.manifestSha256)) return refused('INVALID_SELECTION');
    const selection = input as unknown as SavedInvestigationSelection;
    if (records.length>100 || records.some(r=>r.ownerId!==ownerId)) return refused('CAPTURE_UNAVAILABLE');
    const saved = records.filter(r=>r.report.captureProvenance?.captureId===selection.captureId);
    if (saved.length!==3 || saved.some(r=>r.report.captureProvenance?.manifestSha256!==selection.manifestSha256)
      || selection.manifestSha256!==this.#registration.manifestSha256) return refused('CAPTURE_UNAVAILABLE');
    const reports = saved.filter(r=>r.report.id===selection.reportId);
    if (reports.length!==1) return refused('PATH_UNAVAILABLE');
    const paths = reports[0].report.metrics.timing_paths?.filter(p=>p.id===selection.timingPathId) || [];
    if (paths.length!==1) return refused('PATH_UNAVAILABLE');
    if (paths[0].pathType!=='Setup' || paths[0].provenance?.timingScope!=='setup') return {schemaVersion:1,status:'UNSUPPORTED',code:'SELECTED_PATH_UNSUPPORTED'};
    const resolved = this.#resolve(ownerId,{evidenceRef:PHASE5_IBEX_REFERENCE},true,true,false,{selection,records:saved});
    if (resolved.state!=='RESOLVED' || !resolved.binding || !resolved.preview) return refused(resolved.reasons[0] || 'PREVIEW_UNAVAILABLE');
    return immutable({schemaVersion:1,status:'RESOLVED',code:resolved.preview.state,binding:resolved.binding,preview:resolved.preview});
  }
  /** Collected evidence creates its own run/path lineage. It never fills gaps
   * in the historical Ibex run or imports caller-supplied normalized facts. */
  previewCollected(ownerId:string,input:unknown):CaptureInvestigationResolution {
    const unavailable=(reason:string):CaptureInvestigationResolution=>({schemaVersion:1,policy:HYPOTHESIS_POLICY,evidenceRef:'collected-capture',state:'UNAVAILABLE',reasons:[reason]});
    try {
      if(!this.collected)throw new Error('No collected capture store configured.');
      const capture=this.collected.resolve(ownerId,input),a=capture.artifacts.find(a=>a.role==='TIMING_REPORT')!;
      const report=parseReportLocally(Buffer.from(readCapturedRaw(ownerId,capture,a.id).bytes).toString('utf8'),a.fileName);
      const selection={reportId:capture.target.reportId,timingPathId:capture.target.pathId},context=capture.state.context;
      const diagnostics=capturedDiagnosticsForHypotheses(capture,context,selection);
      if(!diagnostics)return unavailable('COLLECTED_ORIGIN_STATE_OR_UNITS_INCOMPATIBLE');
      const run=createRun([report],context,entityId(HYPOTHESIS_POLICY,capture.id),'Collected read-only diagnostic',capture.collection!.finishedAt);
      const hypothesisInput:HypothesisInput={run,selection,freshness:'CAPTURED_SNAPSHOT',diagnostics};
      const assessment=derivePathHypotheses(hypothesisInput),preview=deriveInvestigationPlan(hypothesisInput);
      if(!assessment.diagnostics)return unavailable('COLLECTED_DIAGNOSTICS_UNUSABLE');
      return immutable({schemaVersion:1,policy:HYPOTHESIS_POLICY,evidenceRef:selection.reportId,state:'RESOLVED',reasons:[],assessment,preview,capture,
        captureGaps:preview.subject?captureGapAvailability(capture,preview):[]});
    }catch{return unavailable('COLLECTED_CAPTURE_UNAVAILABLE_OR_INVALID');}
  }
  #resolve(ownerId: string, input: unknown, includeDiagnostics: boolean, includePreview = false, includeCapture = false,
    saved?: {selection:SavedInvestigationSelection;records:readonly StoredReport[]}): CaptureInvestigationResolution {
    const refused = (reason: string): HypothesisResolution => ({schemaVersion:1,policy:HYPOTHESIS_POLICY,evidenceRef:PHASE5_IBEX_REFERENCE,state:'UNAVAILABLE',reasons:[reason]});
    if (ownerId !== this.#registration.context.ownerId) return refused('AUTHENTICATED_OWNER_MISMATCH');
    if (!exactKeys(input,['evidenceRef'])) return refused('CALLER_METADATA_REFUSED');
    if (input.evidenceRef !== PHASE5_IBEX_REFERENCE) return refused('UNREGISTERED_EVIDENCE_REFERENCE');
    try {
      // One private snapshot supplies validation, parsing and assessment.
      const capture = readVerifiedCapture(this.#registration), {manifest,bytes} = capture, a = manifest.artifacts;
      if (saved) {
        const grant = verifiedCaptureExecutionContext(capture,ownerId);
        const {ownerId:_owner,...grantedContext}=grant;
        if (saved.selection.captureId!==manifest.capture.captureId) return refused('CAPTURE_UNAVAILABLE');
        const provenance = {manifestSha256:capture.manifestSha256,captureId:manifest.capture.captureId,sourceContext:manifest.context,
          tool:manifest.tool,units:manifest.units,artifacts:Object.fromEntries((['timing','placement','congestion'] as const).map(k=>[k,a[k]]))};
        for (const role of ['timing','placement','congestion'] as const) {
          const matches=saved.records.filter(r=>r.report.fileName===a[role].file);
          if(matches.length!==1)return refused('CAPTURE_BINDING_MISMATCH');
          const r=matches[0], i=r.report.ingestionIdentity;
          if(r.artifactChecksum!==a[role].sha256 || r.checksum!==a[role].sha256 || r.byteLength!==bytes[a[role].file].length
            || canonical(r.report.captureProvenance)!==canonical(provenance) || !contextsComparable(contextForReport(r.report),contextForAssertion(grant))
            || canonical(r.context)!==canonical(grantedContext) || canonical(r.context)!==canonical(i?.context) || i?.ownerId!==ownerId || i.artifactChecksum!==r.artifactChecksum
            || i.engineeringIdentity!==r.identityChecksum || r.id!==i.eventId || r.report.id!==`report-${r.identityChecksum.slice(0,24)}`
            || i.contextIdentity!==canonicalIngestionContextIdentity(ownerId,r.context)
            || i.contextBinding!==canonicalIngestionContextBinding(i.contextIdentity,i.engineeringIdentity)
            || r.identityChecksum!==sha256(JSON.stringify({ownerId,artifactChecksum:r.artifactChecksum,context:r.context,
              parserVersion:r.report.parserVersion || 'unknown',evidenceSchemaVersion:r.report.evidenceSchemaVersion || 0,
              metricPolicyVersion:r.report.metricPolicyVersion || 0,domain:r.report.type}))) return refused('CAPTURE_BINDING_MISMATCH');
        }
      }
      const report = saved ? this.#savedTiming ||= immutable({...parseReportLocally(bytes[a.timing.file].toString('utf8'),a.timing.file),content:''})
        : parseReportLocally(bytes[a.timing.file].toString('utf8'),a.timing.file);
      let path: TimingPath, binding: SavedInvestigationBinding | undefined;
      if (saved) {
        const stored=saved.records.find(r=>r.report.id===saved.selection.reportId)!;
        if(stored.report.fileName!==a.timing.file || stored.report.parserVersion!==report.parserVersion)return refused('PATH_BINDING_MISMATCH');
        const selected=stored.report.metrics.timing_paths!.filter(p=>p.id===saved.selection.timingPathId);
        if(selected.length!==1)return refused('PATH_UNAVAILABLE');
        // FileReportRepository's JSON transport omits undefined optional keys.
        // Compare that same exact representation, without coercing quantities,
        // dropping source fields or accepting NaN/Infinity as JSON null.
        const evidenceKey=({id:_id,...evidence}:TimingPath)=>canonical(JSON.parse(JSON.stringify(evidence,(_key,value)=>{
          if(typeof value==='number' && !Number.isFinite(value))throw new Error('Nonfinite saved path evidence.');return value;
        })));
        const matches=(report.metrics.timing_paths || []).filter(p=>evidenceKey(p)===evidenceKey(selected[0]));
        if(matches.length!==1 || !matches[0].id || !matches[0].provenance)return refused('PATH_BINDING_MISMATCH');
        path=matches[0];binding={...saved.selection,timingArtifactSha256:a.timing.sha256,historicalReportId:report.id,historicalTimingPathId:path.id,
          sourceLineStart:path.provenance!.sourceLineStart,sourceLineEnd:path.provenance!.sourceLineEnd};
      } else {
        const oracle = JSON.parse(bytes[a.oracle.file].toString('utf8'));
        path = selectPhase4Path(report.metrics.timing_paths || [],oracle.expected.pathIndex);
      }
      // readVerifiedCapture has validated every required context axis.
      const engineeringContext = {...manifest.context,design:manifest.context.design!,stage:manifest.context.stage!,corner:manifest.context.corner!,mode:manifest.context.mode!};
      const run = createRun([report],engineeringContext,entityId(HYPOTHESIS_POLICY,capture.manifestSha256),'Registered captured evidence',new Date().toISOString());
      const units = includeDiagnostics ? parseOpenstaDiagnosticUnits(bytes[a.log.file].toString('utf8'),a.log.file,a.log.sha256) : undefined;
      if (units?.time && units.time.unit.toLowerCase() !== manifest.units.time) throw new Error('Runtime time unit contradicts capture manifest.');
      let diagnostics = includeDiagnostics ? parseOpenstaPathDiagnostics({text:bytes[a.timing.file].toString('utf8'),fileName:a.timing.file,artifactSha256:a.timing.sha256,
        reportId:report.id,path,context:engineeringContext,units:units!,freshness:'CAPTURED_SNAPSHOT'}) : undefined;
      const captureBundle = includeCapture ? assessHistoricalDiagnosticCapture(capture,report.id,path,ownerId,
        readFileSync(join(this.#registration.directory,'openroad-phase2.provenance.json'))) : undefined;
      if (captureBundle) diagnostics = capturedDiagnosticsForHypotheses(captureBundle,engineeringContext,{reportId:report.id,timingPathId:path.id!}) || undefined;
      // Container creation time has no role in findings, IDs or EDA freshness.
      const hypothesisInput: HypothesisInput = {run,selection:{reportId:report.id,timingPathId:path.id!},freshness:'CAPTURED_SNAPSHOT',
        placement:parseDefPlacementEvidence(bytes[a.placement.file].toString('utf8'),a.placement.file,manifest.context),
        congestion:parseCongestionHotspotEvidence(bytes[a.congestion.file].toString('utf8'),a.congestion.file,manifest.context,manifest.congestionFormat),
        ...(diagnostics ? {diagnostics} : {})};
      const assessment = derivePathHypotheses(hypothesisInput);
      if (includeDiagnostics && !assessment.diagnostics) return refused('TRUSTED_DIAGNOSTICS_UNAVAILABLE_OR_INVALID');
      const preview = includePreview ? deriveInvestigationPlan(hypothesisInput) : undefined;
      return immutable({schemaVersion:1,policy:HYPOTHESIS_POLICY,evidenceRef:PHASE5_IBEX_REFERENCE,state:'RESOLVED',reasons:[],assessment,
        ...(includePreview ? {preview} : {}),
        ...(binding ? {binding} : {}),
        ...(captureBundle ? {capture:captureBundle,captureGaps:captureGapAvailability(captureBundle,preview!)} : {}),
        sourceArtifacts:{manifestSha256:capture.manifestSha256,timingSha256:a.timing.sha256,placementSha256:a.placement.sha256,congestionSha256:a.congestion.sha256}});
    } catch { return refused('TRUSTED_CAPTURE_UNAVAILABLE_OR_INVALID'); }
  }
}
