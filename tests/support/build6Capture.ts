import { readFileSync } from 'node:fs';
import { InMemoryReportRepository, ReportIngestionService } from '../../server/ingestion';
import { RegisteredReportCapture } from '../../server/registeredReportCapture';
import { LOCAL_PHASE4_REGISTRATION } from '../../server/phase4Evidence';
import { Phase5HypothesisEvidence } from '../../server/phase5Evidence';

/** Genuine immutable source bytes; temporary in-process records only. */
export async function build6Capture() {
  const service=new ReportIngestionService(new InMemoryReportRepository(),undefined,new RegisteredReportCapture(LOCAL_PHASE4_REGISTRATION));
  for(const name of ['openroad-phase2-timing.rpt','openroad-phase2-placement.def','openroad-phase2-congestion.rpt'])
    await service.ingest('local-developer',name,readFileSync('tests/fixtures/real-eda/'+name,'utf8'));
  const records=await service.list('local-developer',100), reports=records.map(r=>r.report);
  const report=reports.find(r=>r.metrics.timing_paths?.length)!;
  const adapter=new Phase5HypothesisEvidence();
  const investigate=(line:number)=>{
    const path=report.metrics.timing_paths!.find(p=>p.provenance?.sourceLineStart===line)!;
    const selection={captureId:report.captureProvenance!.captureId,manifestSha256:report.captureProvenance!.manifestSha256,reportId:report.id,timingPathId:path.id!};
    return {selection,result:adapter.previewSaved('local-developer',selection,records),report,exportedAt:'2026-10-18T12:00:00.000Z'};
  };
  return {records,reports,report,investigate};
}
