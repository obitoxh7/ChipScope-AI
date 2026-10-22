import type { Express } from 'express';
import type { InvestigationRecord } from '../src/lib/engineering/investigationMemory';
import type { SavedInvestigationSelection } from '../src/lib/engineering/investigation';
import { CAPTURE_GRAPH_POLICY } from '../src/lib/engineering/captureGraph';
import type { ReportIngestionService } from './ingestion';
import type { Phase5HypothesisEvidence } from './phase5Evidence';
import { InvestigationStore, investigationRecordId } from './investigationStore';

/**
 * Archives server-reconstructed investigations under an authenticated caller's
 * owner scope. Saved records bind capture, path source range and algorithm
 * versions; they are historical evidence, not learned or validated ECO outcomes.
 *
 * The injected report/preview services supply trusted reconstruction, the store
 * supplies authenticated persistence and the clock supplies record timestamps.
 * API authentication belongs to route middleware, not this service itself.
 */
export class InvestigationMemoryService {
  constructor(private readonly reports:ReportIngestionService,private readonly previews:Phase5HypothesisEvidence,
    private readonly store:()=>InvestigationStore,private readonly now=()=>new Date().toISOString()){}
  /**
   * Resolves identifier-only selection against the owner's saved reports before
   * persisting a RESOLVED preview. Caller-supplied verdicts are not material for
   * history. Slack is the reported canonical nanosecond value or null, and source
   * lines remain one-based timing-report ranges; no live geometry is backfilled.
   *
   * validatedOutcome stays null. Content-derived identity excludes creation time,
   * allowing the store to return an existing record with its first timestamp.
   * @returns The stored record and duplicate flag, not an execution receipt.
   * @throws If trusted preview reconstruction or authenticated storage fails.
   */
  async save(owner:string,selection:unknown){
    const records=await this.reports.list(owner,100),result=this.previews.previewSaved(owner,selection,records);
    if(result.status!=='RESOLVED'||!result.binding||!result.preview)throw Error('Trusted investigation evidence unavailable.');
    const s=selection as SavedInvestigationSelection,report=records.find(r=>r.report.id===s.reportId)!,path=report.report.metrics.timing_paths!.find(p=>p.id===s.timingPathId)!;
    const material:Omit<InvestigationRecord,'id'|'createdAt'>={schemaVersion:1,ownerId:owner,context:structuredClone(report.context),capture:structuredClone(report.report.captureProvenance!),selection:structuredClone(s),
      path:{startpoint:path.startpoint??null,endpoint:path.endpoint,slackNs:path.provenance?.canonicalSlack?.value??null,timingScope:path.provenance!.timingScope,sourceLineStart:result.binding.sourceLineStart,sourceLineEnd:result.binding.sourceLineEnd},
      algorithms:{parser:report.report.parserVersion||'unknown',investigation:result.preview.policy,hypotheses:result.preview.assessment?.policy||'unknown',graph:CAPTURE_GRAPH_POLICY},result,validatedOutcome:null};
    const record:InvestigationRecord={...material,id:investigationRecordId(material),createdAt:this.now()};return this.store().put(record);
  }
  list(owner:string,captureId?:string,manifestSha256?:string){return this.store().list(owner).filter(r=>(!captureId||r.selection.captureId===captureId)&&(!manifestSha256||r.selection.manifestSha256===manifestSha256));}
}

/** Installed after the same authentication middleware as report APIs. */
export function installInvestigationRoutes(app:Express,service?:InvestigationMemoryService){
  app.post('/api/investigations',async(req,res)=>{
    if(!service)return res.status(409).json({code:'INVESTIGATION_MEMORY_UNAVAILABLE'});
    if(!req.is('application/json'))return res.status(415).json({code:'JSON_REQUIRED'});
    try{const r=await service.save(res.locals.uid,req.body);return res.status(r.duplicate?200:201).json({schemaVersion:1,...r});}
    catch{return res.status(409).json({code:'INVESTIGATION_STORAGE_OR_EVIDENCE_UNAVAILABLE'});}
  });
  app.get('/api/investigations',(_req,res)=>{
    if(!service)return res.status(409).json({code:'INVESTIGATION_MEMORY_UNAVAILABLE'});
    const c=_req.query.captureId,m=_req.query.manifestSha256;
    if((c!==undefined&&(typeof c!=='string'||!c||c.length>512||/[\x00-\x1f]/.test(c)))||(m!==undefined&&(typeof m!=='string'||!/^[a-f0-9]{64}$/.test(m))))return res.status(400).json({code:'INVALID_HISTORY_FILTER'});
    try{return res.json({schemaVersion:1,records:service.list(res.locals.uid,c as string|undefined,m as string|undefined),historical:true});}
    catch{return res.status(409).json({code:'INVESTIGATION_HISTORY_INTEGRITY_UNAVAILABLE'});}
  });
}
